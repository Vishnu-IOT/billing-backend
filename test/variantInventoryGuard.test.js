'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/variantController.js'
);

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

test('variant creation cannot add untracked stock in warehouse mode', async () => {
  let created = false;
  const dependencies = {
    '../mysql-models/ProductVariant': {
      create: async () => {
        created = true;
        throw new Error('Variant must not be created');
      },
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async ({ where }) => {
        assert.equal(where.companyId, 7);
        return { warehouseStockEnabled: true };
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadVariantDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) {
        return dependencies[request];
      }
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { createVariant } = require(controllerPath);
    const res = response();

    await createVariant({
      user: { companyId: 7 },
      body: {
        productId: 31,
        sku: 'SKU-31-A',
        variantName: 'Size A',
        price: 10,
        stockQuantity: 2,
      },
    }, res);

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /not integrated with warehouse inventory/);
    assert.equal(created, false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});

test('variant creation rejects negative stock quantities', async () => {
  let settingsRead = false;
  const dependencies = {
    '../mysql-models/ProductVariant': { create: async () => assert.fail('Must not create variant') },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async () => {
        settingsRead = true;
        return { warehouseStockEnabled: false };
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadVariantDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) {
        return dependencies[request];
      }
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[controllerPath];
    const { createVariant } = require(controllerPath);
    const res = response();

    await createVariant({
      user: { companyId: 7 },
      body: {
        productId: 31,
        sku: 'SKU-31-A',
        variantName: 'Size A',
        price: 10,
        stockQuantity: -1,
      },
    }, res);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /non-negative number/);
    assert.equal(settingsRead, false);
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
