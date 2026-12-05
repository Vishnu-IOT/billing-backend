'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const { Op } = require('sequelize');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/productController.js'
);

const makeResponse = () => ({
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

test('product updates cannot write aggregate stock directly', async () => {
  let transactionStarted = false;
  const dependencies = {
    '../mysql-models/Product': {},
    '../config/sqldb': {
      transaction: async () => {
        transactionStarted = true;
        throw new Error('Rejected stock writes must not start a transaction');
      },
    },
    '../mysql-models/StockMovement': {},
    '../mysql-models/Sales-Items': {},
    '../mysql-models/Purchase-Items': {},
    '../mysql-models/PurchaseBill': {},
    '../mysql-models/ProductBatch': {},
    '../mysql-models/CompanyInventorySettings': {},
    '../mysql-models/CompanyProductInventory': {},
    '../mysql-models/Warehouse': {},
    '../mysql-models/ProductVariant': {},
    '../utils/productMargin': {},
    '../utils/productQuantity': {},
    '../utils/inventoryBatches': {},
    '../utils/warehouseInventory': {},
    '../utils/batchPriceHistory': {},
    '../utils/productBarcode': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductControllerDependencies(request, parent, isMain) {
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
    const { updateProduct, updateStockBulk } = require(controllerPath);
    for (const [handler, request] of [
      [updateProduct, { params: { id: 12 }, body: { stockQuantity: 4 } }],
      [updateStockBulk, { body: [{ id: 12, stockQuantity: 4 }] }],
    ]) {
      const response = makeResponse();
      await handler(request, response);
      assert.equal(response.statusCode, 409);
      assert.match(response.body.message, /Stock is batch-managed/);
    }
    assert.equal(transactionStarted, false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('bulk product updates reject malformed entries before opening a transaction', async () => {
  const dependencies = {
    '../mysql-models/Product': {},
    '../config/sqldb': {
      transaction: async () => assert.fail('Malformed requests must not start a transaction'),
    },
    '../mysql-models/StockMovement': {},
    '../mysql-models/Sales-Items': {},
    '../mysql-models/Purchase-Items': {},
    '../mysql-models/PurchaseBill': {},
    '../mysql-models/ProductBatch': {},
    '../mysql-models/CompanyInventorySettings': {},
    '../mysql-models/CompanyProductInventory': {},
    '../mysql-models/Warehouse': {},
    '../mysql-models/ProductVariant': {},
    '../utils/productMargin': {},
    '../utils/productQuantity': {},
    '../utils/inventoryBatches': {},
    '../utils/warehouseInventory': {},
    '../utils/batchPriceHistory': {},
    '../utils/productBarcode': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductControllerDependencies(request, parent, isMain) {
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
    const { updateStockBulk } = require(controllerPath);
    const response = makeResponse();
    await updateStockBulk({ body: [null] }, response);
    assert.equal(response.statusCode, 400);
    assert.match(response.body.message, /Invalid product update item/);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('available product batches include pending stock but exclude archived stock', async () => {
  let batchQuery;
  const dependencies = {
    '../mysql-models/Product': {},
    '../config/sqldb': {},
    '../mysql-models/StockMovement': {},
    '../mysql-models/Sales-Items': {},
    '../mysql-models/Purchase-Items': {},
    '../mysql-models/PurchaseBill': {},
    '../mysql-models/ProductBatch': {
      findAll: async (options) => {
        batchQuery = options;
        return [];
      },
    },
    '../mysql-models/CompanyInventorySettings': {},
    '../mysql-models/CompanyProductInventory': {},
    '../mysql-models/Warehouse': {},
    '../mysql-models/ProductVariant': {},
    '../utils/productMargin': {},
    '../utils/productQuantity': {},
    '../utils/inventoryBatches': {},
    '../utils/warehouseInventory': {},
    '../utils/batchPriceHistory': {},
    '../utils/productBarcode': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductControllerDependencies(request, parent, isMain) {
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
    const { getProductBatches } = require(controllerPath);
    const response = makeResponse();
    await getProductBatches({
      params: { productId: '12' },
      loyaltyUser: { companyId: 7 },
      query: { availableOnly: 'true' },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(batchQuery.where.productId, '12');
    assert.equal(batchQuery.where.companyId, 7);
    assert.equal(batchQuery.where.reconciliationStatus[Op.ne], 'ARCHIVED');
    assert.equal(batchQuery.where[Op.or][0].availableQuantity[Op.gt], 0);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('product stock responses show total available non-archived batches', async () => {
  const product = {
    id: 12,
    stockQuantity: 20,
    toJSON() {
      return { id: this.id, stockQuantity: this.stockQuantity };
    },
  };
  let batchQuery;
  const dependencies = {
    '../mysql-models/Product': { findAll: async () => [product] },
    '../config/sqldb': {},
    '../mysql-models/StockMovement': {},
    '../mysql-models/Sales-Items': {},
    '../mysql-models/Purchase-Items': {},
    '../mysql-models/PurchaseBill': {},
    '../mysql-models/ProductBatch': {
      findAll: async (options) => {
        batchQuery = options;
        return [
          { productId: 12, availableQuantity: 50 },
          { productId: 12, availableQuantity: 20 },
        ];
      },
    },
    '../mysql-models/CompanyInventorySettings': {},
    '../mysql-models/CompanyProductInventory': { findAll: async () => [] },
    '../mysql-models/Warehouse': {},
    '../mysql-models/ProductVariant': {},
    '../utils/productMargin': {
      productWithMargin: (value) => value.toJSON(),
    },
    '../utils/productQuantity': {},
    '../utils/inventoryBatches': {},
    '../utils/warehouseInventory': {},
    '../utils/batchPriceHistory': {},
    '../utils/productBarcode': {},
  };
  const originalLoad = Module._load;
  Module._load = function loadProductControllerDependencies(request, parent, isMain) {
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
    const { getProducts } = require(controllerPath);
    const response = makeResponse();
    await getProducts({ user: { companyId: 7 } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body[0].stockQuantity, 70);
    assert.equal(batchQuery.where.companyId, 7);
    assert.equal(batchQuery.where.reconciliationStatus[Op.ne], 'ARCHIVED');
    assert.equal(batchQuery.where.availableQuantity[Op.gt], 0);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
