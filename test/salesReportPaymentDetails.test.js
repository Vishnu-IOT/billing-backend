'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function loadWithDatabaseStub(request, parent, isMain) {
  const filename = String(parent?.filename || '').replace(/\\/g, '/');
  if (request === '../config/sqldb' && filename.includes('/billing-backend/')) {
    return { query: async () => [] };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let parseSalesPaymentAllocations;
try {
  ({ parseSalesPaymentAllocations } = require('../utils/reportHelpers'));
} finally {
  Module._load = originalLoad;
}

test('sales report extracts positive split payment allocations from paymentDetails', () => {
  const result = parseSalesPaymentAllocations({
    paymentDetails: '{"cash":1400,"card":0,"upi":132}',
    legacyPaymentModes: null,
    amountPaid: 1532,
  });

  assert.deepEqual(result.paymentModeAmounts, {
    Cash: 1400,
    UPI: 132,
  });
  assert.equal(result.paymentModes, 'Cash, UPI');
  assert.equal(
    result.paymentAmounts,
    'Cash: ₹1400.00, UPI: ₹132.00',
  );
});

test('sales report extracts a single cash allocation and ignores zero methods', () => {
  const result = parseSalesPaymentAllocations({
    paymentDetails: '{"cash":1400}',
    legacyPaymentModes: 'UPI',
    amountPaid: 1400,
  });

  assert.deepEqual(result.paymentModeAmounts, { Cash: 1400 });
  assert.equal(result.paymentModes, 'Cash');
});

test('sales report falls back to legacy payment mode rows', () => {
  const result = parseSalesPaymentAllocations({
    paymentDetails: null,
    legacyPaymentModes: 'Card, UPI',
    amountPaid: 500,
  });

  assert.deepEqual(result.paymentModeAmounts, {
    Card: null,
    UPI: null,
  });
  assert.equal(result.paymentModes, 'Card, UPI');
});
