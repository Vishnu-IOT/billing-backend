'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function loadWithDatabaseStub(request, parent, isMain) {
  if (request === './posShiftAggregation') {
    const parsePaymentDetails = (paymentDetails) => {
      if (typeof paymentDetails !== 'string') return paymentDetails || null;
      try {
        return JSON.parse(paymentDetails);
      } catch {
        return null;
      }
    };
    return {
      parsePaymentDetails,
      normalizePaymentAllocations: ({
        paymentDetails,
        totalAmount,
        returnCreditAmount = 0,
        loyaltyRedemptionAmount = 0,
      }) => {
        const details = parsePaymentDetails(paymentDetails) || {};
        const due = Math.max(
          0,
          Number(totalAmount) -
            Number(returnCreditAmount) -
            Number(loyaltyRedemptionAmount),
        );
        const hasTender = ['cash', 'upi', 'card', 'other'].some(
          (key) => Number(details[key]) > 0,
        );
        return {
          cash: Number(details.cash || (hasTender ? 0 : due)),
          upi: Number(details.upi || 0),
          card: Number(details.card || 0),
          other: Number(details.other || 0),
        };
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let buildSaleReturnAllocations;
let calculateReturnAllocation;
let buildSalePaymentBreakdown;
let calculatePaymentRoundOff;
let capReturnLineAmounts;
try {
  ({ buildSaleReturnAllocations, calculateReturnAllocation, capReturnLineAmounts } =
    require('../utils/saleReturnAllocation'));
  ({ buildSalePaymentBreakdown, calculatePaymentRoundOff } =
    require('../utils/salePaymentBreakdown'));
} finally {
  Module._load = originalLoad;
}

const sale = {
  id: 21,
  totalAmount: 1000,
  returnCreditAmount: 100,
  paymentDetails: JSON.stringify({
    cash: 850,
    returnCredit: { code: 'RC-1', amount: 100 },
    loyaltyRedemptionAmount: 50,
    loyaltyPointsRedeemed: 5,
  }),
};

const lineAllocations = () =>
  buildSaleReturnAllocations({
    sale,
    saleItems: [
      { id: 1, quantity: 6, netRate: 600 },
      { id: 2, quantity: 4, netRate: 400 },
    ],
    loyaltyRedemption: { rewardValue: 50, pointsRedeemed: 5 },
  });

test('sale payment breakdown reconciles saved return-credit and loyalty deductions', () => {
  const result = buildSalePaymentBreakdown(
    sale,
    { rewardValue: 50, pointsRedeemed: 5 },
  );

  assert.equal(result.originalTotalAmount, 1000);
  assert.equal(result.returnCreditAmount, 100);
  assert.equal(result.loyaltyRedemptionAmount, 50);
  assert.equal(result.loyaltyPointsRedeemed, 5);
  assert.equal(result.finalPayableAmount, 850);
  assert.equal(result.tenderPaidAmount, 850);
});

test('return-credit remainder is rounded for final payment and remains cent-accurate', () => {
  const paymentRoundOff = calculatePaymentRoundOff(1000, 332.97);
  const result = buildSalePaymentBreakdown(
    {
      totalAmount: 1000,
      returnCreditAmount: 332.97,
      paymentDetails: JSON.stringify({
        cash: 667,
        paymentRoundOff,
      }),
    },
  );

  assert.equal(paymentRoundOff, -0.03);
  assert.equal(result.paymentRoundOff, -0.03);
  assert.equal(result.finalPayableAmount, 667);
  assert.equal(result.tenderPaidAmount, 667);
  assert.equal(calculatePaymentRoundOff(1000, 332.97, 0, false), 0);
});

test('partial returns allocate each saved redemption and reconcile on final return', () => {
  const allocations = lineAllocations();
  const firstLine = allocations.get('product:1');
  const firstReturn = calculateReturnAllocation({
    lineAllocation: firstLine,
    quantity: 1,
  });

  assert.equal(firstReturn.grossReturnedAmount, 100);
  assert.equal(firstReturn.returnCreditRestoredAmount, 10);
  assert.equal(firstReturn.loyaltyRedemptionRestoredAmount, 5);
  assert.equal(firstReturn.returnedAmount, 85);

  const finalReturn = calculateReturnAllocation({
    lineAllocation: firstLine,
    quantity: 5,
    previousReturns: [{
      quantity: 1,
      returnedAmount: firstReturn.returnedAmount,
      grossReturnedAmount: firstReturn.grossReturnedAmount,
      returnCreditRestoredAmount: firstReturn.returnCreditRestoredAmount,
      loyaltyRedemptionRestoredAmount:
        firstReturn.loyaltyRedemptionRestoredAmount,
    }],
  });

  assert.equal(
    firstReturn.returnedAmount + finalReturn.returnedAmount,
    510,
  );
  assert.equal(
    firstReturn.returnCreditRestoredAmount +
      finalReturn.returnCreditRestoredAmount,
    60,
  );
  assert.equal(
    firstReturn.loyaltyRedemptionRestoredAmount +
      finalReturn.loyaltyRedemptionRestoredAmount,
    30,
  );
});

test('fractional item returns round to cents and reconcile when fully returned', () => {
  const allocations = buildSaleReturnAllocations({
    sale: { totalAmount: 10.01, returnCreditAmount: 0 },
    saleItems: [{ id: 3, quantity: 3, netRate: 10.01 }],
  });
  const lineAllocation = allocations.get('product:3');
  const firstReturn = calculateReturnAllocation({
    lineAllocation,
    quantity: 1,
  });
  const finalReturn = calculateReturnAllocation({
    lineAllocation,
    quantity: 2,
    previousReturns: [{
      quantity: 1,
      returnedAmount: firstReturn.returnedAmount,
      grossReturnedAmount: firstReturn.grossReturnedAmount,
      returnCreditRestoredAmount:
        firstReturn.returnCreditRestoredAmount,
      loyaltyRedemptionRestoredAmount:
        firstReturn.loyaltyRedemptionRestoredAmount,
    }],
  });

  assert.equal(firstReturn.returnedAmount, 3.34);
  assert.equal(finalReturn.returnedAmount, 6.67);
  assert.equal(firstReturn.returnedAmount + finalReturn.returnedAmount, 10.01);
});

test('full return reconciles store credit, loyalty value, and original tender paid', () => {
  const allocations = lineAllocations();
  const allReturns = [
    ['product:1', 6],
    ['product:2', 4],
  ].map(([key, quantity]) =>
    calculateReturnAllocation({
      lineAllocation: allocations.get(key),
      quantity,
    }),
  );

  assert.equal(
    allReturns.reduce((total, result) => total + result.grossReturnedAmount, 0),
    1000,
  );
  assert.equal(
    allReturns.reduce((total, result) => total + result.returnCreditRestoredAmount, 0),
    100,
  );
  assert.equal(
    allReturns.reduce((total, result) => total + result.loyaltyRedemptionRestoredAmount, 0),
    50,
  );
  assert.equal(
    allReturns.reduce((total, result) => total + result.returnedAmount, 0),
    850,
  );
});

test('legacy return rows consume prior quantity without duplicating restored redemptions', () => {
  const allocation = lineAllocations().get('product:1');
  const result = calculateReturnAllocation({
    lineAllocation: allocation,
    quantity: 1,
    previousReturns: [{ quantity: 2, returnedAmount: 200 }],
  });

  assert.equal(result.grossReturnedAmount, 100);
  assert.equal(result.returnCreditRestoredAmount, 10);
  assert.equal(result.loyaltyRedemptionRestoredAmount, 5);
  assert.equal(result.returnedAmount, 85);
});

test('new credits are capped by the remaining original tender paid', () => {
  const firstLine = lineAllocations().get('product:1');
  const allocation = calculateReturnAllocation({
    lineAllocation: firstLine,
    quantity: 1,
  });
  const returnLines = [{
    returnedAmount: allocation.returnedAmount,
    returnAllocation: allocation,
  }];

  capReturnLineAmounts(returnLines, 4000);

  assert.equal(returnLines[0].returnedAmount, 40);
  assert.equal(returnLines[0].returnAllocation.returnedAmountCents, 4000);
});
