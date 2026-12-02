'use strict';

const CONDITION_STOCK_FIELDS = Object.freeze({
  GOOD: 'availableQuantity',
  DAMAGED: 'damagedQuantity',
  EXPIRED: 'expiredQuantity',
});

const normalizeInventoryCondition = (value) => {
  const condition = String(value ?? 'GOOD').trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(CONDITION_STOCK_FIELDS, condition)) {
    throw Object.assign(
      new Error('returnCondition must be GOOD, DAMAGED, or EXPIRED'),
      { status: 400 }
    );
  }
  return condition;
};

const conditionStockField = (condition) => CONDITION_STOCK_FIELDS[
  normalizeInventoryCondition(condition)
];

const nextConditionQuantity = (current, delta) => {
  const currentQuantity = Number(current || 0);
  const change = Number(delta);
  if (!Number.isFinite(currentQuantity) || !Number.isFinite(change)) {
    throw Object.assign(new Error('Condition stock quantity must be numeric'), { status: 400 });
  }
  const next = Math.round((currentQuantity + change + Number.EPSILON) * 1000) / 1000;
  if (next < 0) {
    throw Object.assign(new Error('Return quantity exceeds available condition stock'), {
      status: 409,
    });
  }
  return next;
};

module.exports = {
  normalizeInventoryCondition,
  conditionStockField,
  nextConditionQuantity,
};
