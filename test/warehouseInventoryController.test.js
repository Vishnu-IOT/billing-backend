'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/warehouseInventoryController.js'
);

test('reconciliation list supports product search and server-side pagination', async () => {
  let queryOptions;
  const dependencies = {
    '../mysql-models/InventoryReconciliationCase': {
      findAndCountAll: async (options) => {
        queryOptions = options;
        return { rows: [{ id: 21 }], count: 51 };
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadControllerDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) {
        return dependencies[request];
      }
      if (request.startsWith('../mysql-models/')) return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { getPendingInventoryReconciliation } = require(controllerPath);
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

    await getPendingInventoryReconciliation({
      user: { companyId: 7 },
      query: { page: '3', pageSize: '25', search: 'soap' },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.data, [{ id: 21 }]);
    assert.deepEqual(response.body.pagination, { page: 3, pageSize: 25, total: 51 });
    assert.equal(queryOptions.limit, 25);
    assert.equal(queryOptions.offset, 50);
    assert.equal(queryOptions.distinct, true);
    assert.ok(queryOptions.include[0].where);
    assert.equal(queryOptions.include[0].required, true);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('warehouse stock cannot be enabled before all inventory flows are ready', async () => {
  let transactionCalls = 0;
  const originalLoad = Module._load;
  Module._load = function loadControllerDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath && request === '../utils/warehouseInventory') {
      return { adjustWarehouseBatchStock: async () => {} };
    }
    if (parent?.filename === controllerPath && request === '../config/sqldb') {
      return {
        transaction: async () => {
          transactionCalls += 1;
          throw new Error('Enable request should be rejected before opening a transaction');
        },
      };
    }
    if (
      parent?.filename === controllerPath &&
      request.startsWith('../mysql-models/')
    ) {
      return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { setWarehouseStockEnabled } = require(controllerPath);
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

    await setWarehouseStockEnabled(
      { user: { companyId: 7 }, body: { enabled: true } },
      response
    );

    assert.equal(response.statusCode, 409);
    assert.match(response.body.message, /all inventory-affecting transaction paths/);
    assert.equal(transactionCalls, 0);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('warehouse stock cannot be disabled while warehouse movements or balances exist', async () => {
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  let settingsUpdated = false;
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../utils/warehouseInventory': { adjustWarehouseBatchStock: async () => {} },
    '../mysql-models/CompanyInventorySettings': {
      findOrCreate: async () => [{
        warehouseStockEnabled: true,
        update: async () => { settingsUpdated = true; },
      }],
    },
    '../mysql-models/StockMovement': { count: async () => 1 },
    '../mysql-models/WarehouseStockBalance': { count: async () => 0 },
    '../mysql-models/StockTransfer': { count: async () => 0 },
    '../mysql-models/QuickSaleAlias': { count: async () => 0 },
  };
  const originalLoad = Module._load;
  Module._load = function loadControllerDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) {
        return dependencies[request];
      }
      if (request.startsWith('../mysql-models/')) return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { setWarehouseStockEnabled } = require(controllerPath);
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

    await setWarehouseStockEnabled(
      { user: { companyId: 7 }, body: { enabled: false } },
      response
    );

    assert.equal(response.statusCode, 409);
    assert.match(response.body.message, /cannot be disabled while warehouse movements/);
    assert.equal(settingsUpdated, false);
    assert.equal(transaction.finished, 'rollback');
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('stock adjustment records and movements commit atomically with a signed delta', async () => {
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const created = [];
  const stockChanges = [];
  const product = {
    id: 12,
    baseUnit: 'PCS',
    unitType: 'PIECE',
    allowDecimalQuantity: false,
  };
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../utils/warehouseInventory': {
      adjustWarehouseBatchStock: async (change) => stockChanges.push(change),
    },
    '../mysql-models/Product': { findByPk: async () => product },
    '../mysql-models/StockAdjustment': {
      create: async (values) => {
        created.push(values);
        return { id: 91, ...values };
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadAdjustmentDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) {
        return dependencies[request];
      }
      if (request.startsWith('../mysql-models/')) return {};
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { createStockAdjustment } = require(controllerPath);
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

    await createStockAdjustment({
      user: { id: 5, companyId: 7 },
      body: {
        warehouseId: 3,
        productId: 12,
        productBatchId: null,
        adjustmentType: 'REMOVE',
        quantityDelta: -2,
        reason: 'Count correction',
      },
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(transaction.finished, 'commit');
    assert.equal(created[0].quantity, 2);
    assert.equal(created[0].companyId, 7);
    assert.equal(stockChanges[0].quantityDelta, -2);
    assert.equal(stockChanges[0].referenceId, '91');
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
