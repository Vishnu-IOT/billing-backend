'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calculateMonthlyProfit,
  calculateTodaySales,
} = require('../utils/dashboardMetrics');
const {
  indiaDateOnly,
  indiaDateTime,
  indiaMonthRange,
} = require('../utils/inclusiveDateRange');

test('calculates monthly profit from saved taxable sales and reverses good-return cost', () => {
  const result = calculateMonthlyProfit({
    sales: [{ id: 1, baseRate: 1000 }],
    salesItems: [{
      saleId: 1,
      baseRate: 1000,
      netRate: 1180,
      quantity: 4,
      purchaseCost: 125,
      ProductBatch: { inventoryUnitCost: 100, purchasePrice: 110 },
    }],
    quickSaleItems: [],
    salesReturns: [{
      returnedAmount: 118,
      quantity: 2,
      returnCondition: 'GOOD',
      saleItem: {
        baseRate: 1000,
        netRate: 1180,
        purchaseCost: 125,
        ProductBatch: { inventoryUnitCost: 100, purchasePrice: 110 },
      },
    }],
    quickSaleReturns: [],
  });

  assert.deepEqual(result, { amount: 700, complete: true, limitations: [] });
});

test('does not reverse cost for damaged returns and marks missing historical data incomplete', () => {
  const damagedReturn = calculateMonthlyProfit({
    sales: [{ id: 1, baseRate: 1000 }],
    salesItems: [{
      saleId: 1,
      baseRate: 1000,
      netRate: 1180,
      quantity: 4,
      purchaseCost: 125,
    }],
    quickSaleItems: [],
    salesReturns: [{
      returnedAmount: 118,
      quantity: 2,
      returnCondition: 'DAMAGED',
      saleItem: { baseRate: 1000, netRate: 1180, purchaseCost: 125 },
    }],
    quickSaleReturns: [],
  });
  assert.equal(damagedReturn.amount, 400);

  const incomplete = calculateMonthlyProfit({
    sales: [{ id: 2, baseRate: 50 }],
    salesItems: [{
      saleId: 2,
      baseRate: 50,
      netRate: 59,
      quantity: 1,
      purchaseCost: null,
    }],
    quickSaleItems: [],
    salesReturns: [],
    quickSaleReturns: [],
  });
  assert.equal(incomplete.amount, null);
  assert.equal(incomplete.complete, false);
  assert.match(incomplete.limitations[0], /historical cost/i);

  const quickSale = calculateMonthlyProfit({
    sales: [{ id: 3, baseRate: 0 }],
    salesItems: [],
    quickSaleItems: [{
      saleId: 3,
      netAmount: 100,
      taxableAmount: null,
      gstVerificationStatus: 'GST_PENDING',
    }],
    salesReturns: [],
    quickSaleReturns: [],
  });
  assert.equal(quickSale.amount, null);
  assert.equal(quickSale.complete, false);
  assert.match(quickSale.limitations[0], /Quick Sale/i);
});

test('today sales subtract finalized return credits and use the IST calendar boundary', () => {
  assert.equal(
    calculateTodaySales(
      [{ totalAmount: 1180 }, { totalAmount: 590 }],
      [{ returnedAmount: 118 }],
      [{ returnedAmount: 59 }],
    ),
    1593,
  );
  const midnightInIndia = new Date('2026-10-31T18:30:00.000Z');
  assert.equal(indiaDateOnly(midnightInIndia), '2026-11-01');
  assert.equal(indiaDateTime(midnightInIndia), '2026-11-01 00:00:00.000');
  assert.deepEqual(indiaMonthRange(midnightInIndia), {
    start: '2026-11-01',
    endExclusive: '2026-12-01',
  });
});
