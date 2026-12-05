'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/purchaseController.js'
);

test('purchase receipt creates a verified-batch inventory movement in the transaction', async () => {
  const movements = [];
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const batch = {
    id: 21,
    batchNumber: 'PUR-11-1',
    async update(values) { Object.assign(this, values); },
  };
  const product = {
    id: 7,
    name: 'Tea',
    stockQuantity: 0,
    baseUnit: 'PCS',
    unitType: 'PIECE',
    taxRate: 0,
    MRP: 20,
    purchasePriceType: 'WITHOUT_GST',
    async increment(field, { by }) { this[field] += by; },
  };
  const invoice = {
    id: 11,
    invoiceNumber: 'PUR-11',
    async update(values) { Object.assign(this, values); },
    toJSON() { return { id: this.id, invoiceNumber: this.invoiceNumber }; },
  };
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../mysql-models/Purchase-Items': {
      bulkCreate: async () => [],
    },
    '../mysql-models/Sales-Items': {},
    '../mysql-models/SalesReturn': {},
    '../mysql-models/PurchaseBill': {
      create: async () => invoice,
    },
    '../mysql-models/Product': {
      findByPk: async () => product,
    },
    '../mysql-models/Party': {
      findOne: async () => ({ id: 2, GST: null }),
    },
    '../mysql-models/Company': {
      findByPk: async () => ({ id: 1, state_code: '33' }),
    },
    '../mysql-models/Company_Financials': {},
    '../mysql-models/StockMovement': {
      create: async () => {},
    },
    '../mysql-models/InventoryMovement': {
      create: async (movement, options) => {
        movements.push({ movement, options });
      },
    },
    '../mysql-models/ProductBatch': {},
    '../mysql-models/Warehouse': {},
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => null,
    },
    '../utils/warehouseInventory': {},
    sequelize: { Op: {} },
    '../utils/inclusiveDateRange': {},
    '../utils/productMargin': {
      calculateInvoiceItem: () => ({
        price: 10,
        baseRate: 20,
        taxAmount: 0,
        taxPercentage: 0,
        netRate: 20,
        discountAmount: 0,
        discountPercentage: 0,
      }),
      calculateInvoiceTotals: (items) => ({
        items,
        baseRate: 20,
        tax: 0,
        totalAmount: 20,
        globalDiscountAmount: 0,
      }),
    },
    '../utils/productQuantity': {
      normalizeProductQuantity: ({ quantity }) => ({
        quantity: Number(quantity),
        quantityUnit: 'PCS',
      }),
    },
    '../utils/inventoryBatches': {
      receivePurchaseBatch: async () => batch,
    },
    '../utils/inventoryValuation': {
      calculateBatchUnitCost: () => null,
    },
    '../utils/gstInvoiceTax': {
      resolvePurchaseTaxType: () => null,
      splitTax: () => ({}),
      stateCodeFromGstin: () => null,
      validatePurchaseInvoiceType: () => {},
    },
    '../utils/gstReportSnapshots': {
      STATE_NAMES: { '33': 'Tamil Nadu' },
      capturePurchaseGstSnapshot: () => ({}),
      stateCode: (value) => value || null,
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadPurchaseControllerDependencies(request, parent, isMain) {
    if (
      parent?.filename === controllerPath &&
      Object.prototype.hasOwnProperty.call(dependencies, request)
    ) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { createPurchase } = require(controllerPath);
    const response = {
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
    };

    await createPurchase({
      body: {
        invoiceNumber: 'PUR-11',
        partyId: 2,
        companyId: 1,
        invoiceType: 'NON_GST',
        items: [{ productId: 7, quantity: 2 }],
      },
      user: { id: 9 },
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(transaction.finished, 'commit');
    assert.equal(movements.length, 1);
    assert.deepEqual(movements[0].movement, {
      companyId: 1,
      productId: 7,
      productBatchId: 21,
      movementType: 'PURCHASE_RECEIPT',
      quantityDelta: 2,
      quantityUnit: 'PCS',
      referenceType: 'PurchaseBill',
      referenceId: '11',
      idempotencyKey: 'purchase:11:receipt:21',
      reason: 'Purchase Bill #PUR-11',
      performedBy: 9,
    });
    assert.equal(movements[0].options.transaction, transaction);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('purchase edits append the batch quantity delta to the inventory ledger', async () => {
  const movements = [];
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const batch = {
    id: 21,
    productId: 7,
    companyId: 1,
    batchNumber: 'LOT-21',
    availableQuantity: 2,
    totalReceivedQuantity: 2,
    freeQuantity: 0,
    mrp: 20,
    purchasePrice: 10,
    salePrice: 18,
    async update(values) { Object.assign(this, values); },
  };
  const product = {
    id: 7,
    name: 'Tea',
    stockQuantity: 2,
    baseUnit: 'PCS',
    unitType: 'PIECE',
    taxRate: 0,
    MRP: 20,
    purchasePriceType: 'WITHOUT_GST',
    async update(values) { Object.assign(this, values); },
  };
  const invoice = {
    id: 11,
    companyId: 1,
    partyId: 2,
    invoiceNumber: 'PUR-11',
    invoiceType: 'NON_GST',
    paymentStatus: 'Unpaid',
    amountPaid: 0,
    updatedAt: new Date('2026-12-03T10:00:00Z'),
    async update(values) { Object.assign(this, values); },
  };
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../mysql-models/Purchase-Items': {
      findAll: async () => [{
        productId: 7,
        productBatchId: 21,
        quantity: 2,
        totalQuantity: 2,
        freeQuantity: 0,
        quantityUnit: 'PCS',
      }],
      destroy: async () => {},
      bulkCreate: async () => [],
    },
    '../mysql-models/Sales-Items': {},
    '../mysql-models/SalesReturn': {},
    '../mysql-models/PurchaseBill': {
      findOne: async () => invoice,
    },
    '../mysql-models/Product': {
      findByPk: async () => product,
    },
    '../mysql-models/Party': {
      findOne: async () => ({ id: 2, GST: null }),
    },
    '../mysql-models/Company': {
      findByPk: async () => ({ id: 1, state_code: '33' }),
    },
    '../mysql-models/Company_Financials': {},
    '../mysql-models/StockMovement': {
      create: async () => {},
    },
    '../mysql-models/InventoryMovement': {
      create: async (movement, options) => movements.push({ movement, options }),
    },
    '../mysql-models/ProductBatch': {
      findOne: async () => batch,
    },
    '../mysql-models/Warehouse': {},
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => null,
    },
    '../utils/warehouseInventory': {},
    '../mysql-models/PurchaseReturn': {
      count: async () => 0,
    },
    sequelize: { Op: { ne: Symbol('ne') } },
    '../utils/inclusiveDateRange': {},
    '../utils/productMargin': {
      calculateInvoiceItem: () => ({
        price: 10,
        baseRate: 30,
        taxAmount: 0,
        taxPercentage: 0,
        netRate: 30,
        discountAmount: 0,
        discountPercentage: 0,
      }),
      calculateInvoiceTotals: (items) => ({
        items,
        baseRate: 30,
        tax: 0,
        totalAmount: 30,
        globalDiscountAmount: 0,
      }),
    },
    '../utils/productQuantity': {
      normalizeProductQuantity: ({ quantity }) => ({
        quantity: Number(quantity),
        quantityUnit: 'PCS',
      }),
    },
    '../utils/inventoryBatches': {
      receivePurchaseBatch: async () => batch,
    },
    '../utils/inventoryValuation': {
      calculateBatchUnitCost: () => null,
    },
    '../utils/gstInvoiceTax': {
      resolvePurchaseTaxType: () => null,
      splitTax: () => ({}),
      stateCodeFromGstin: () => null,
      validatePurchaseInvoiceType: () => {},
    },
    '../utils/gstReportSnapshots': {
      STATE_NAMES: { '33': 'Tamil Nadu' },
      capturePurchaseGstSnapshot: () => ({}),
      stateCode: (value) => value || null,
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadPurchaseControllerDependencies(request, parent, isMain) {
    if (
      parent?.filename === controllerPath &&
      Object.prototype.hasOwnProperty.call(dependencies, request)
    ) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { updatePurchaseById } = require(controllerPath);
    const response = {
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
    };

    await updatePurchaseById({
      params: { id: 11 },
      user: { id: 9, companyId: 1 },
      body: {
        invoiceNumber: 'PUR-11',
        partyId: 2,
        companyId: 1,
        invoiceType: 'NON_GST',
        items: [{ productId: 7, productBatchId: 21, quantity: 3 }],
      },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(transaction.finished, 'commit');
    assert.equal(batch.availableQuantity, 3);
    assert.equal(product.stockQuantity, 3);
    assert.equal(movements.length, 1);
    assert.equal(movements[0].movement.movementType, 'PURCHASE_RECEIPT');
    assert.equal(movements[0].movement.quantityDelta, 1);
    assert.equal(movements[0].movement.productBatchId, 21);
    assert.equal(movements[0].options.transaction, transaction);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
