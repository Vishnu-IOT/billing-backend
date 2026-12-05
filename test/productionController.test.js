'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/productionController.js'
);

function response() {
  return {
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
}

test('production completion consumes selected ingredient batches and receives output atomically', async () => {
  const changes = [];
  const createdBatches = [];
  const outputRows = [];
  const inputUpdates = [];
  const orderUpdates = [];
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const input = {
    productId: 31,
    productBatchId: 41,
    plannedQuantity: 2,
    update: async (values) => inputUpdates.push(values),
  };
  const order = {
    id: 15,
    orderNumber: 'PROD-7-15',
    companyId: 7,
    warehouseId: 9,
    productId: 32,
    status: 'IN_PROGRESS',
    plannedQuantity: 4,
    inputs: [input],
    update: async (values) => {
      Object.assign(order, values);
      orderUpdates.push(values);
    },
    toJSON() {
      return { id: this.id, status: this.status, actualQuantity: this.actualQuantity };
    },
  };
  const ingredientProduct = {
    id: 31,
    name: 'Ingredient',
    baseUnit: 'PCS',
    unitType: 'PIECE',
    allowDecimalQuantity: false,
    purchasePrice: 3,
  };
  const finishedProduct = {
    id: 32,
    name: 'Finished item',
    baseUnit: 'PCS',
    unitType: 'PIECE',
    allowDecimalQuantity: false,
    MRP: 20,
    salesPrice: 18,
    taxRate: '5',
  };
  const ingredientBatch = {
    id: 41,
    productId: 31,
    batchNumber: 'IN-41',
    expiryDate: null,
    inventoryUnitCost: 3,
  };
  const outputBatch = { id: 42 };
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../utils/warehouseInventory': {
      adjustWarehouseBatchStock: async (change) => changes.push(change),
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => ({ warehouseStockEnabled: true }),
    },
    '../mysql-models/ProductionOrder': {
      findOne: async () => order,
    },
    '../mysql-models/ProductionOrderInput': {},
    '../mysql-models/ProductionOrderOutput': {
      create: async (values) => {
        outputRows.push(values);
        return { id: 51, ...values };
      },
    },
    '../mysql-models/ProductionRecipe': {},
    '../mysql-models/ProductionRecipeItem': {},
    '../mysql-models/Product': {
      findByPk: async (id) => Number(id) === 31 ? ingredientProduct : finishedProduct,
    },
    '../mysql-models/ProductBatch': {
      findOne: async ({ where }) => where.id === 41 ? ingredientBatch : null,
      create: async (values) => {
        createdBatches.push(values);
        return outputBatch;
      },
    },
    '../mysql-models/Warehouse': {
      findOne: async () => ({ id: 9 }),
    },
    '../mysql-models/WarehouseStockBalance': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductionDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath && Object.prototype.hasOwnProperty.call(dependencies, request)) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { completeProductionOrder } = require(controllerPath);
    const res = response();

    await completeProductionOrder({
      user: { companyId: 7, id: 3 },
      params: { id: '15' },
      body: {
        actualQuantity: 4,
        quantityUnit: 'PCS',
        outputs: [{
          quantity: 4,
          quantityUnit: 'PCS',
          batchNumber: 'OUT-15',
          mfgDate: '2026-12-02',
          expiryDate: '',
        }],
      },
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(transaction.finished, 'commit');
    assert.deepEqual(inputUpdates, [{ consumedQuantity: 2 }]);
    assert.equal(changes.length, 2);
    assert.deepEqual(
      changes.map(({ movementType, productId, quantityDelta }) => ({
        movementType,
        productId,
        quantityDelta,
      })),
      [
        { movementType: 'PRODUCTION_CONSUME', productId: 31, quantityDelta: -2 },
        { movementType: 'PRODUCTION_OUTPUT', productId: 32, quantityDelta: 4 },
      ],
    );
    assert.equal(createdBatches[0].purchasePrice, 1.5);
    assert.equal(createdBatches[0].inventoryUnitCost, 1.5);
    assert.equal(createdBatches[0].companyId, 7);
    assert.equal(outputRows[0].productBatchId, 42);
    assert.equal(orderUpdates[0].status, 'COMPLETED');
    assert.equal(orderUpdates[0].actualQuantity, 4);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('production completion rolls back when selected warehouse stock is insufficient', async () => {
  let orderUpdated = false;
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const order = {
    id: 15,
    orderNumber: 'PROD-7-15',
    warehouseId: 9,
    productId: 32,
    status: 'IN_PROGRESS',
    plannedQuantity: 4,
    inputs: [{
      productId: 31,
      productBatchId: null,
      plannedQuantity: 2,
      update: async () => {},
    }],
    update: async () => { orderUpdated = true; },
  };
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../utils/warehouseInventory': {
      adjustWarehouseBatchStock: async () => {
        throw Object.assign(new Error('Insufficient saleable stock'), { status: 409 });
      },
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => ({ warehouseStockEnabled: true }),
    },
    '../mysql-models/ProductionOrder': { findOne: async () => order },
    '../mysql-models/ProductionOrderInput': {},
    '../mysql-models/ProductionOrderOutput': {},
    '../mysql-models/ProductionRecipe': {},
    '../mysql-models/ProductionRecipeItem': {},
    '../mysql-models/Product': {
      findByPk: async (id) => ({
        id: Number(id),
        name: `Product ${id}`,
        baseUnit: 'PCS',
        unitType: 'PIECE',
        allowDecimalQuantity: false,
        purchasePrice: 1,
        MRP: 10,
        salesPrice: 9,
      }),
    },
    '../mysql-models/ProductBatch': {
      findOne: async () => null,
      create: async () => { throw new Error('Output must not be created before consumption succeeds'); },
    },
    '../mysql-models/Warehouse': { findOne: async () => ({ id: 9 }) },
    '../mysql-models/WarehouseStockBalance': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductionDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath && Object.prototype.hasOwnProperty.call(dependencies, request)) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { completeProductionOrder } = require(controllerPath);
    const res = response();

    await completeProductionOrder({
      user: { companyId: 7, id: 3 },
      params: { id: '15' },
      body: { outputs: [{ quantity: 4, batchNumber: 'OUT-15' }] },
    }, res);

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message, 'Insufficient saleable stock');
    assert.equal(transaction.finished, 'rollback');
    assert.equal(orderUpdated, false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('production draft rejects manual batch allocations that exceed warehouse availability', async () => {
  let orderCreated = false;
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const product = (id) => ({
    id,
    name: `Product ${id}`,
    baseUnit: 'PCS',
    unitType: 'PIECE',
    allowDecimalQuantity: false,
  });
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../utils/warehouseInventory': { adjustWarehouseBatchStock: async () => {} },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => ({ warehouseStockEnabled: true }),
    },
    '../mysql-models/ProductionOrder': {
      create: async () => {
        orderCreated = true;
        return { id: 15 };
      },
    },
    '../mysql-models/ProductionOrderInput': { bulkCreate: async () => {} },
    '../mysql-models/ProductionOrderOutput': {},
    '../mysql-models/ProductionRecipe': {
      findOne: async () => ({
        finishedProductId: 32,
        yieldQuantity: 1,
        items: [{ productId: 31, quantityPerYield: 1 }],
      }),
    },
    '../mysql-models/ProductionRecipeItem': {},
    '../mysql-models/Product': { findByPk: async (id) => product(Number(id)) },
    '../mysql-models/ProductBatch': {
      findOne: async () => ({ id: 41, batchNumber: 'IN-41', expiryDate: null }),
    },
    '../mysql-models/Warehouse': { findOne: async () => ({ id: 9 }) },
    '../mysql-models/WarehouseStockBalance': {
      findOne: async () => ({ availableQuantity: 0.5 }),
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadProductionDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath && Object.prototype.hasOwnProperty.call(dependencies, request)) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { createProductionOrder } = require(controllerPath);
    const res = response();

    await createProductionOrder({
      user: { companyId: 7, id: 3 },
      body: {
        warehouseId: 9,
        recipeId: 5,
        productId: 32,
        plannedQuantity: 1,
        quantityUnit: 'PCS',
        inputs: [{
          productId: 31,
          productBatchId: 41,
          plannedQuantity: 1,
          quantityUnit: 'PCS',
        }],
      },
    }, res);

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Insufficient stock/);
    assert.equal(transaction.finished, 'rollback');
    assert.equal(orderCreated, false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
