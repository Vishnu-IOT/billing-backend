'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/salesController.js'
);

const loadController = ({ warehouseStockEnabled = false } = {}) => {
  const updates = { batch: [], product: [], movements: [], warehouseAdjustments: [] };
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const sale = {
    id: 5,
    companyId: 1,
    paymentStatus: 'Paid',
    customerId: null,
    bill_type: 'B2C',
    invoiceNumber: 'POS-5',
    warehouseId: 4,
  };
  const saleItem = {
    id: 7,
    saleId: 5,
    productId: 3,
    productBatchId: 8,
    quantity: 2,
    netRate: 20,
  };
  const product = {
    id: 3,
    name: 'Tea',
    stockQuantity: 10,
    unitType: 'PIECE',
    baseUnit: 'PCS',
    allowDecimalQuantity: false,
    purchasePrice: 4,
    async update(values) {
      updates.product.push(values);
      Object.assign(this, values);
    },
  };
  const batch = {
    id: 8,
    productId: 3,
    companyId: 1,
    availableQuantity: 10,
    quantity: 10,
    damagedQuantity: 0,
    expiredQuantity: 0,
    async update(values) {
      updates.batch.push(values);
      Object.assign(this, values);
    },
  };
  const returnRecord = {
    id: 22,
    toJSON() {
      return { id: this.id, ...this.values };
    },
  };
  const dependencies = {
    '../config/sqldb': {
      transaction: async () => transaction,
    },
    '../mysql-models/Sales-Items': {
      findByPk: async () => saleItem,
    },
    '../mysql-models/SalesBill': {
      findOne: async () => sale,
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => warehouseStockEnabled
        ? { warehouseStockEnabled: true }
        : null,
    },
    '../mysql-models/Product': {
      findByPk: async () => product,
    },
    '../mysql-models/ProductBatch': {
      findByPk: async () => batch,
      sum: async () => 0,
    },
    '../mysql-models/SalesReturn': {
      findOne: async () => null,
      findAll: async () => [],
      create: async (values) => {
        returnRecord.values = values;
        return returnRecord;
      },
    },
    '../mysql-models/StockMovement': {
      create: async (values) => updates.movements.push(values),
    },
    '../utils/inventoryBatches': {
      allocateBatchStock: async () => [],
      restoreBatchStock: async ({ quantity, transaction: _transaction }) => {
        await batch.update({
          availableQuantity: batch.availableQuantity + quantity,
          quantity: batch.quantity + quantity,
        });
        return batch;
      },
    },
    '../utils/warehouseInventory': {
      adjustWarehouseBatchStock: async (adjustment) => {
        updates.warehouseAdjustments.push(adjustment);
      },
    },
    '../utils/salesReturnCredits': {
      calculateAppliedReturnCredit: () => 0,
      calculateReturnCreditAmount: () => 10,
    },
    '../utils/posShiftAggregation': {
      recalculatePosShiftTotals: async () => {},
      buildStoredPaymentDetails: () => ({}),
    },
    '../utils/productQuantity': require('../utils/productQuantity'),
    '../utils/salesReturnCondition': require('../utils/salesReturnCondition'),
    '../utils/batchConditionStock': require('../utils/batchConditionStock'),
    './accountingController': { recordAutomatedJournalEntry: async () => {} },
  };
  const originalLoad = Module._load;
  Module._load = function loadSalesReturnStubs(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (dependencies[request]) return dependencies[request];
      if (request.startsWith('../mysql-models/')) return {};
      if (request.startsWith('../utils/')) return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[controllerPath];
    return {
      controller: require(controllerPath),
      updates,
      batch,
      product,
      transaction,
    };
  } finally {
    Module._load = originalLoad;
  }
};

const response = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const makeRequest = (returnCondition) => ({
  params: { saleId: 5 },
  user: { id: 9, companyId: 1 },
  get: () => 'sales-return-key',
  body: {
    saleItemId: 7,
    quantity: 1,
    quantityUnit: 'PCS',
    returnCondition,
    idempotencyKey: 'sales-return-key',
  },
});

test('damaged B2C return adds only to the damaged batch balance', async () => {
  const { controller, updates, batch, product, transaction } = loadController();
  const res = response();

  await controller.createSalesReturn(makeRequest('DAMAGED'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(transaction.finished, 'commit');
  assert.equal(batch.damagedQuantity, 1);
  assert.equal(batch.expiredQuantity, 0);
  assert.equal(batch.availableQuantity, 10);
  assert.equal(batch.quantity, 10);
  assert.equal(product.stockQuantity, 10);
  assert.equal(updates.product.length, 0);
  assert.equal(res.body.data.stockQuantity, 10);
});

test('good B2C returns keep using the existing saleable stock path', async () => {
  const { controller, updates, batch, product } = loadController();
  const res = response();

  await controller.createSalesReturn(makeRequest('GOOD'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(batch.availableQuantity, 11);
  assert.equal(batch.damagedQuantity, 0);
  assert.equal(product.stockQuantity, 11);
  assert.equal(updates.product.length, 1);
});

test('warehouse B2C returns restore the original warehouse batch and condition balance', async () => {
  const { controller, updates, batch, product, transaction } = loadController({
    warehouseStockEnabled: true,
  });
  const res = response();

  await controller.createSalesReturn(makeRequest('DAMAGED'), res);

  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(transaction.finished, 'commit');
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.product.length, 0);
  assert.equal(updates.movements.length, 0);
  assert.equal(batch.damagedQuantity, 0);
  assert.equal(product.stockQuantity, 10);
  assert.equal(updates.warehouseAdjustments.length, 1);
  assert.equal(updates.warehouseAdjustments[0].warehouseId, 4);
  assert.equal(updates.warehouseAdjustments[0].productBatchId, 8);
  assert.equal(updates.warehouseAdjustments[0].inventoryCondition, 'DAMAGED');
  assert.equal(updates.warehouseAdjustments[0].quantityDelta, 1);
  assert.equal(updates.warehouseAdjustments[0].referenceType, 'SalesReturn');
});

test('warehouse GOOD B2C returns restore saleable stock to the original batch and warehouse', async () => {
  const { controller, updates, batch, product, transaction } = loadController({
    warehouseStockEnabled: true,
  });
  const res = response();

  await controller.createSalesReturn(makeRequest('GOOD'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(transaction.finished, 'commit');
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.product.length, 0);
  assert.equal(updates.movements.length, 0);
  assert.equal(batch.availableQuantity, 10);
  assert.equal(product.stockQuantity, 10);
  assert.equal(updates.warehouseAdjustments[0].warehouseId, 4);
  assert.equal(updates.warehouseAdjustments[0].productBatchId, 8);
  assert.equal(updates.warehouseAdjustments[0].quantityDelta, 1);
  assert.equal(updates.warehouseAdjustments[0].movementType, 'RETURN');
  assert.equal(updates.warehouseAdjustments[0].inventoryCondition, undefined);
  assert.equal(res.body.data.stockQuantity, 11);
});
