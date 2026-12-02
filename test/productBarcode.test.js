'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { Op } = require('sequelize');
const { accessForRequest } = require('../middleware/authorizeApiRequest');
const {
  createProductBarcode,
  findAvailableProductBarcode,
  getProductBarcodeFields,
} = require('../utils/productBarcode');

test('generated barcode values are 14-digit strings suitable for Code 128', () => {
  const barcode = createProductBarcode();
  assert.match(barcode, /^\d{14}$/);
});

test('barcode candidate generation retries values already present in the catalog', async () => {
  const candidates = ['00000000000001', '00000000000002'];
  const reserved = new Set([candidates[0]]);
  let candidateIndex = 0;
  const Product = {
    findOne: async ({ where }) => {
      const requested = where[Op.or];
      assert.equal(requested[0].barcode, requested[1].barcodeUniqueValue);
      return reserved.has(requested[0].barcode) ? { id: 1 } : null;
    },
  };

  const barcode = await findAvailableProductBarcode({
    Product,
    transaction: {},
    createCandidate: () => candidates[candidateIndex++],
  });
  assert.equal(barcode, '00000000000002');
});

test('barcode assignment checks existing values and prepares the unique database key', async () => {
  const queries = [];
  const Product = {
    findOne: async (query) => {
      queries.push(query);
      return null;
    },
  };

  assert.deepEqual(
    await getProductBarcodeFields(Product, ' 8901234567890 ', { transaction: {} }),
    {
      barcode: '8901234567890',
      barcodeUniqueValue: '8901234567890',
    },
  );
  assert.equal(queries.length, 1);
});

test('barcode assignment rejects an already assigned value', async () => {
  const Product = {
    findOne: async () => ({ id: 9 }),
  };

  await assert.rejects(
    getProductBarcodeFields(Product, '8901234567890', { transaction: {} }),
    { status: 409 },
  );
});

test('barcode persistence endpoint requires product catalog edit permission', () => {
  const permission = accessForRequest({
    originalUrl: '/api/products/barcode/42',
    method: 'PUT',
    body: {},
  });
  assert.equal(permission, 'products.catalog.edit');
});

test('barcode candidate generation requires product create or edit permission', () => {
  const permission = accessForRequest({
    originalUrl: '/api/products/barcode/generate',
    method: 'POST',
    body: {},
  });
  assert.deepEqual(permission, {
    anyOf: ['products.catalog.create', 'products.catalog.edit'],
  });
});

