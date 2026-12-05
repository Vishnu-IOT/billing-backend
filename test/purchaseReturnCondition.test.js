'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/purchaseReturnController.js'
);

const loadController = ({
  conditionStock = 2,
  cancelling = false,
  replay = null,
  warehouseStockEnabled = false,
  warehouseAdjustmentError = null,
  returnCondition = 'DAMAGED',
  inventoryMovement = null,
} = {}) => {
  const updates = {
    batch: [],
    product: [],
    purchase: [],
    items: [],
    movements: [],
    inventoryMovements: [],
    warehouseAdjustments: [],
  };
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const product = {
    id: 3,
    name: 'Tea',
    sku: 'TEA',
    barcode: '123',
    stockQuantity: 8,
    unitType: 'PIECE',
    baseUnit: 'PCS',
    allowDecimalQuantity: false,
    async update(values) {
      updates.product.push(values);
      Object.assign(this, values);
    },
  };
  const batch = {
    id: 8,
    productId: 3,
    companyId: 1,
    batchNumber: 'LOT-8',
    availableQuantity: 5,
    quantity: 5,
    damagedQuantity: conditionStock,
    expiredQuantity: conditionStock,
    mrp: 120,
    purchasePrice: 100,
    salePrice: 118,
    async update(values, options) {
      updates.batch.push({ values, options });
      Object.assign(this, values);
    },
  };
  const purchase = {
    id: 1,
    companyId: 1,
    partyId: 6,
    warehouseId: 1,
    totalAmount: 590,
    amountPaid: 0,
    paymentStatus: 'Unpaid',
    taxType: 'CGST_SGST',
    invoiceNumber: 'INV-1',
    async update(values) {
      updates.purchase.push(values);
      Object.assign(this, values);
    },
  };
  const purchaseItem = {
    id: 2,
    purchaseId: 1,
    productId: 3,
    productBatchId: 8,
    productName: 'Tea',
    quantity: 5,
    paidQuantity: 5,
    freeQuantity: 0,
    totalQuantity: 5,
    quantityUnit: 'PCS',
    price: 118,
    priceType: 'WITH_GST',
    baseRate: 500,
    discountAmount: 0,
    taxAmount: 90,
    netRate: 590,
    taxPercentage: 18,
    cgstAmount: 45,
    sgstAmount: 45,
    igstAmount: 0,
    sku: 'TEA',
    expiryDate: null,
  };
  const record = {
    id: 17,
    companyId: 1,
    supplierId: 6,
    purchaseId: 1,
    returnNumber: 'PR-00000017',
    status: 'ACTIVE',
    appliedToPayable: 0,
    async update(values) { Object.assign(this, values); },
  };

  const dependencies = {
    '../config/sqldb': {
      transaction: async () => transaction,
    },
    '../mysql-models/PurchaseBill': {
      findOne: async () => purchase,
    },
    '../mysql-models/Purchase-Items': {
      findAll: async () => [purchaseItem],
    },
    '../mysql-models/Product': {
      findByPk: async () => product,
    },
    '../mysql-models/ProductBatch': {
      findOne: async (options) => {
        updates.batchLock = options.lock;
        return batch;
      },
    },
    '../mysql-models/Party': {
      findOne: async () => ({ id: 6 }),
    },
    '../mysql-models/PurchaseReturn': {
      findOne: async () => cancelling ? record : replay,
      findAll: async () => [],
      sum: async () => 0,
      count: async () => 0,
      create: async () => record,
      findByPk: async () => record,
    },
    '../mysql-models/PurchaseReturnItem': {
      findAll: async () => cancelling
        ? [{
          productId: 3,
          productBatchId: 8,
          purchaseItemId: 2,
          batchNumber: 'LOT-8',
          quantity: 1,
          quantityUnit: 'PCS',
          returnCondition,
        }]
        : [],
      bulkCreate: async (items) => updates.items.push(...items),
    },
    '../mysql-models/PurchaseReturnCreditApplication': {
      sum: async () => 0,
      findAll: async () => [],
    },
    '../mysql-models/StockMovement': {
      create: async (movement) => updates.movements.push(movement),
    },
    '../mysql-models/InventoryMovement': {
      create: async (movement, options) => updates.inventoryMovements.push({ movement, options }),
      findOne: async () => inventoryMovement,
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => warehouseStockEnabled
        ? { warehouseStockEnabled: true }
        : null,
    },
    '../utils/warehouseInventory': {
      adjustWarehouseBatchStock: async (adjustment) => {
        updates.warehouseAdjustments.push(adjustment);
        if (warehouseAdjustmentError) throw warehouseAdjustmentError;
      },
    },
    '../mysql-models/Users': {},
  };

  const originalLoad = Module._load;
  Module._load = function loadPurchaseReturnStubs(request, parent, isMain) {
    if (parent?.filename === controllerPath && dependencies[request]) {
      return dependencies[request];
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

const makeRequest = (returnCondition = 'DAMAGED') => ({
  user: { id: 9, companyId: 1 },
  get: () => 'return-test-key',
  body: {
    purchaseId: 1,
    returnDate: '2026-12-01',
    idempotencyKey: 'return-test-key',
    items: [{
      purchaseItemId: 2,
      productBatchId: 8,
      quantity: 1,
      quantityUnit: 'PCS',
      returnCondition,
    }],
  },
});

test('damaged supplier return locks and deducts damaged stock without changing saleable stock', async () => {
  const { controller, updates, batch, product, transaction } = loadController();
  const res = response();

  await controller.createPurchaseReturn(makeRequest('DAMAGED'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(transaction.finished, 'commit');
  assert.equal(updates.batchLock, 'UPDATE');
  assert.deepEqual(updates.batch[0].values, { damagedQuantity: 1 });
  assert.equal(batch.availableQuantity, 5);
  assert.equal(batch.quantity, 5);
  assert.equal(batch.expiredQuantity, 2);
  assert.equal(product.stockQuantity, 8);
  assert.equal(updates.product.length, 0);
  assert.equal(updates.items[0].returnCondition, 'DAMAGED');
  assert.match(updates.movements[0].notes, /DAMAGED purchase return/);
});

test('normal supplier returns still deduct saleable batch and product stock', async () => {
  const { controller, updates, batch, product } = loadController();
  const res = response();

  await controller.createPurchaseReturn(makeRequest('GOOD'), res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(updates.batch[0].values, { availableQuantity: 4, quantity: 4 });
  assert.equal(batch.damagedQuantity, 2);
  assert.equal(batch.expiredQuantity, 2);
  assert.equal(product.stockQuantity, 7);
  assert.equal(updates.items[0].returnCondition, 'GOOD');
  assert.equal(updates.inventoryMovements.length, 1);
  assert.equal(updates.inventoryMovements[0].movement.movementType, 'PURCHASE_RETURN');
  assert.equal(updates.inventoryMovements[0].movement.quantityDelta, -1);
});

test('warehouse supplier returns update the original warehouse batch and condition balance', async () => {
  const { controller, updates, batch, product, transaction } = loadController({
    warehouseStockEnabled: true,
  });
  const res = response();

  await controller.createPurchaseReturn(makeRequest('DAMAGED'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(transaction.finished, 'commit');
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.product.length, 0);
  assert.equal(updates.movements.length, 0);
  assert.equal(batch.damagedQuantity, 2);
  assert.equal(product.stockQuantity, 8);
  assert.equal(updates.warehouseAdjustments.length, 1);
  assert.equal(updates.warehouseAdjustments[0].warehouseId, 1);
  assert.equal(updates.warehouseAdjustments[0].productBatchId, 8);
  assert.equal(updates.warehouseAdjustments[0].inventoryCondition, 'DAMAGED');
  assert.equal(updates.warehouseAdjustments[0].quantityDelta, -1);
  assert.equal(updates.warehouseAdjustments[0].referenceType, 'PurchaseReturn');
});

test('warehouse GOOD supplier returns deduct saleable stock from the invoice warehouse', async () => {
  const { controller, updates, batch, product } = loadController({
    warehouseStockEnabled: true,
  });
  const res = response();

  await controller.createPurchaseReturn(makeRequest('GOOD'), res);

  assert.equal(res.statusCode, 201);
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.product.length, 0);
  assert.equal(batch.availableQuantity, 5);
  assert.equal(product.stockQuantity, 8);
  assert.equal(updates.warehouseAdjustments[0].warehouseId, 1);
  assert.equal(updates.warehouseAdjustments[0].quantityDelta, -1);
  assert.equal(updates.warehouseAdjustments[0].movementType, 'PURCHASE_RETURN');
  assert.equal(updates.warehouseAdjustments[0].inventoryCondition, undefined);
});

test('supplier return rejects condition stock shortfalls without creating a debit note', async () => {
  const { controller, updates, transaction } = loadController({ conditionStock: 0 });
  const res = response();

  await controller.createPurchaseReturn(makeRequest('EXPIRED'), res);

  assert.equal(res.statusCode, 409);
  assert.equal(transaction.finished, 'rollback');
  assert.match(res.body.message, /current expired stock/);
  assert.equal(updates.items.length, 0);
  assert.equal(updates.movements.length, 0);
  assert.equal(updates.inventoryMovements.length, 0);
});

test('cancelling a damaged supplier return restores only its condition balance', async () => {
  const { controller, updates, batch, product, transaction } = loadController({
    conditionStock: 0,
    cancelling: true,
  });
  const res = response();

  await controller.cancelPurchaseReturn({
    params: { id: 17 },
    user: { id: 9, companyId: 1 },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(transaction.finished, 'commit');
  assert.equal(batch.damagedQuantity, 1);
  assert.equal(batch.availableQuantity, 5);
  assert.equal(batch.quantity, 5);
  assert.equal(product.stockQuantity, 8);
  assert.equal(updates.product.length, 0);
  assert.match(updates.movements[0].notes, /DAMAGED stock restored/);
  assert.equal(updates.inventoryMovements.length, 0);
});

test('cancelling a good supplier return appends a reversal of its ledger movement', async () => {
  const { controller, updates, batch, product } = loadController({
    conditionStock: 0,
    cancelling: true,
    returnCondition: 'GOOD',
    inventoryMovement: { id: 45 },
  });
  const res = response();

  await controller.cancelPurchaseReturn({
    params: { id: 17 },
    user: { id: 9, companyId: 1 },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(batch.availableQuantity, 6);
  assert.equal(product.stockQuantity, 9);
  assert.equal(updates.inventoryMovements.length, 1);
  assert.equal(updates.inventoryMovements[0].movement.movementType, 'REVERSAL');
  assert.equal(updates.inventoryMovements[0].movement.quantityDelta, 1);
  assert.equal(updates.inventoryMovements[0].movement.reversalOfMovementId, 45);
});

test('warehouse cancellation restores damaged stock to the original warehouse condition balance', async () => {
  const { controller, updates, batch, product, transaction } = loadController({
    conditionStock: 0,
    cancelling: true,
    warehouseStockEnabled: true,
  });
  const res = response();

  await controller.cancelPurchaseReturn({
    params: { id: 17 },
    user: { id: 9, companyId: 1 },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(transaction.finished, 'commit');
  assert.equal(batch.damagedQuantity, 0);
  assert.equal(batch.availableQuantity, 5);
  assert.equal(product.stockQuantity, 8);
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.product.length, 0);
  assert.equal(updates.movements.length, 0);
  assert.equal(updates.warehouseAdjustments.length, 1);
  assert.equal(updates.warehouseAdjustments[0].warehouseId, 1);
  assert.equal(updates.warehouseAdjustments[0].quantityDelta, 1);
  assert.equal(updates.warehouseAdjustments[0].movementType, 'RETURN');
  assert.equal(updates.warehouseAdjustments[0].inventoryCondition, 'DAMAGED');
});

test('warehouse purchase return rolls back if its stock adjustment fails', async () => {
  const { controller, updates, transaction } = loadController({
    warehouseStockEnabled: true,
    warehouseAdjustmentError: Object.assign(new Error('Insufficient warehouse stock'), {
      status: 409,
    }),
  });
  const res = response();

  await controller.createPurchaseReturn(makeRequest('GOOD'), res);

  assert.equal(res.statusCode, 409);
  assert.equal(transaction.finished, 'rollback');
  assert.equal(updates.warehouseAdjustments.length, 1);
  assert.equal(updates.movements.length, 0);
});

test('idempotency rejects replaying a purchase return with a different condition', async () => {
  const { controller, updates, transaction } = loadController({
    replay: { companyId: 1, requestHash: 'different-request' },
  });
  const res = response();

  await controller.createPurchaseReturn(makeRequest('EXPIRED'), res);

  assert.equal(res.statusCode, 409);
  assert.equal(transaction.finished, 'rollback');
  assert.match(res.body.message, /Idempotency-Key was already used/);
  assert.equal(updates.batch.length, 0);
  assert.equal(updates.items.length, 0);
});
