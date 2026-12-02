'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { companyForQuickSaleRequest } = require('../utils/quickSaleCompany');

test('uses the authenticated company when a GET request has no body', () => {
  assert.equal(
    companyForQuickSaleRequest({
      query: {},
      user: { companyId: 7 },
    }),
    7,
  );
});

test('allows an explicit company only for the authenticated company', () => {
  assert.equal(
    companyForQuickSaleRequest({
      query: { companyId: '7' },
      user: { companyId: 7 },
    }),
    7,
  );
  assert.throws(
    () => companyForQuickSaleRequest({
      query: { companyId: '8' },
      user: { companyId: 7 },
    }),
    { status: 403 },
  );
});

test('requires a valid company when neither request nor user supplies one', () => {
  assert.throws(
    () => companyForQuickSaleRequest({ query: {}, user: {} }),
    { status: 400 },
  );
});
