'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  normalizeInventoryCondition,
  conditionStockField,
  nextConditionQuantity,
} = require('../utils/batchConditionStock');

test('condition stock maps supported conditions and preserves GOOD as the default', () => {
  assert.equal(normalizeInventoryCondition(undefined), 'GOOD');
  assert.equal(normalizeInventoryCondition(' damaged '), 'DAMAGED');
  assert.equal(conditionStockField('EXPIRED'), 'expiredQuantity');
  assert.equal(conditionStockField('GOOD'), 'availableQuantity');
});

test('condition stock rejects unsupported conditions and deductions below zero', () => {
  assert.throws(
    () => normalizeInventoryCondition('UNKNOWN'),
    (error) => error.status === 400
  );
  assert.throws(
    () => nextConditionQuantity(0.5, -0.501),
    (error) => error.status === 409
  );
});

test('condition stock adjustments retain the supported three-decimal quantity precision', () => {
  assert.equal(nextConditionQuantity('1.125', -0.125), 1);
  assert.equal(nextConditionQuantity(0, 0.375), 0.375);
});
