'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/documentController.js'
);

test('document conversion cannot mutate stock while warehouse accounting is enabled', async () => {
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  let invoiceCreated = false;
  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../mysql-models/Document': {
      findOne: async ({ where }) => {
        assert.deepEqual(where, { id: '8', companyId: 7 });
        return {
          id: 8,
          companyId: 7,
          documentType: 'PURCHASE_ORDER',
          items: [{ productId: 31, quantity: 2 }],
          update: async () => {},
        };
      },
    },
    '../mysql-models/CompanyInventorySettings': {
      findOne: async ({ where }) => {
        assert.equal(where.companyId, 7);
        return { warehouseStockEnabled: true };
      },
    },
    '../mysql-models/PurchaseBill': {
      create: async () => {
        invoiceCreated = true;
        throw new Error('Conversion must be rejected before creating a purchase');
      },
    },
    '../mysql-models/SalesBill': {
      create: async () => {
        invoiceCreated = true;
        throw new Error('Conversion must be rejected before creating a sale');
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function loadDocumentDependencies(request, parent, isMain) {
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
    const { convertDocumentToInvoice } = require(controllerPath);
    const res = {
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

    await convertDocumentToInvoice({
      params: { id: '8' },
      user: { companyId: 7 },
    }, res);

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /not yet integrated with warehouse inventory/);
    assert.equal(invoiceCreated, false);
    assert.equal(transaction.finished, 'rollback');
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
});
