'use strict';

const { fromCents, toCents } = require('./salePaymentBreakdown');
const { parsePaymentDetails } = require('./posShiftAggregation');

const allocateCents = (totalCents, weights, capacities = null) => {
  const amounts = weights.map(() => 0);
  let remaining = Math.max(0, Math.round(totalCents));

  while (remaining > 0) {
    const active = weights
      .map((weight, index) => ({
        index,
        weight: Math.max(0, Number(weight) || 0),
        capacity: capacities
          ? Math.max(0, capacities[index] - amounts[index])
          : Number.POSITIVE_INFINITY,
      }))
      .filter((entry) => entry.weight > 0 && entry.capacity > 0);
    if (active.length === 0) break;

    const weightTotal = active.reduce((sum, entry) => sum + entry.weight, 0);
    let allocated = 0;
    const fractions = [];
    for (const entry of active) {
      const exact = (remaining * entry.weight) / weightTotal;
      const whole = Math.min(
        entry.capacity,
        Math.floor(exact),
      );
      if (whole > 0) {
        amounts[entry.index] += whole;
        allocated += whole;
      }
      fractions.push({
        index: entry.index,
        fraction: exact - Math.floor(exact),
        capacity: entry.capacity - whole,
      });
    }
    remaining -= allocated;

    if (remaining > 0) {
      fractions
        .filter((entry) => entry.capacity > 0)
        .sort((left, right) =>
          right.fraction - left.fraction || left.index - right.index
        )
        .slice(0, remaining)
        .forEach((entry) => {
          amounts[entry.index] += 1;
          remaining -= 1;
        });
      if (allocated === 0 && remaining > 0 && fractions.every((entry) => entry.capacity <= 0)) {
        break;
      }
    }
  }

  return amounts;
};

const capReturnLineAmounts = (returnLines, maximumCents) => {
  const requestedCents = returnLines.reduce(
    (total, line) => total + line.returnAllocation.returnedAmountCents,
    0,
  );
  const cappedCents = Math.min(
    Math.max(0, Math.round(maximumCents)),
    requestedCents,
  );
  const allocated = allocateCents(
    cappedCents,
    returnLines.map((line) => line.returnAllocation.returnedAmountCents),
    returnLines.map((line) => line.returnAllocation.returnedAmountCents),
  );
  returnLines.forEach((line, index) => {
    line.returnAllocation.returnedAmountCents = allocated[index];
    line.returnAllocation.returnedAmount = fromCents(allocated[index]);
    line.returnedAmount = line.returnAllocation.returnedAmount;
  });
  return returnLines;
};

const buildSaleReturnAllocations = ({
  sale,
  saleItems = [],
  quickSaleItems = [],
  loyaltyRedemption = null,
}) => {
  const items = [
    ...saleItems.map((item) => ({
      itemType: 'PRODUCT',
      id: Number(item.id),
      quantity: Number(item.quantity || 0),
      amount: Number(item.netRate || 0),
      key: `product:${Number(item.id)}`,
    })),
    ...quickSaleItems.map((item) => ({
      itemType: 'QUICK_SALE',
      id: Number(item.id),
      quantity: Number(item.quantity || 0),
      amount: Number(item.netAmount || 0),
      key: `quick:${Number(item.id)}`,
    })),
  ];
  const totalCents = Math.max(0, toCents(sale.totalAmount));
  const weights = items.map((item) => Math.max(0, toCents(item.amount)));
  const grossCents = allocateCents(totalCents, weights);
  const returnCreditCents = Math.min(
    totalCents,
    Math.max(0, toCents(sale.returnCreditAmount)),
  );
  const details = parsePaymentDetails(sale.paymentDetails);
  const loyaltyCents = Math.min(
    Math.max(0, totalCents - returnCreditCents),
    Math.max(
      0,
      toCents(
        loyaltyRedemption?.rewardValue ??
          details?.loyaltyRedemptionAmount ??
          0,
      ),
    ),
  );
  const creditByItem = allocateCents(
    returnCreditCents,
    grossCents,
    grossCents,
  );
  const loyaltyCaps = grossCents.map(
    (amount, index) => amount - creditByItem[index],
  );
  const loyaltyByItem = allocateCents(
    loyaltyCents,
    grossCents,
    loyaltyCaps,
  );

  return new Map(
    items.map((item, index) => [
      item.key,
      {
        itemType: item.itemType,
        itemId: item.id,
        soldQuantity: item.quantity,
        grossCents: grossCents[index],
        returnCreditCents: creditByItem[index],
        loyaltyCents: loyaltyByItem[index],
        grossAmount: fromCents(grossCents[index]),
        returnCreditAmount: fromCents(creditByItem[index]),
        loyaltyRedemptionAmount: fromCents(loyaltyByItem[index]),
      },
    ]),
  );
};

const cumulativeCents = (lineCents, quantity, soldQuantity) => {
  if (soldQuantity <= 0 || quantity <= 0) return 0;
  if (quantity >= soldQuantity - 0.000001) return lineCents;
  return Math.round((lineCents * quantity) / soldQuantity);
};

const calculateReturnAllocation = ({
  lineAllocation,
  quantity,
  previousReturns = [],
}) => {
  const soldQuantity = Number(lineAllocation?.soldQuantity || 0);
  const previousQuantity = previousReturns.reduce(
    (total, row) => total + Math.max(0, Number(row.quantity || 0)),
    0,
  );
  const currentQuantity = Math.max(0, Number(quantity || 0));
  const cumulativeQuantity = previousQuantity + currentQuantity;
  const getCurrent = (field, centsField, fallbackToReturnedAmount = false) => {
    const fullCents = Number(lineAllocation?.[centsField] || 0);
    const priorRecorded = previousReturns.reduce((total, row) => {
      if (row[field] != null) return total + Math.max(0, toCents(row[field]));
      if (fallbackToReturnedAmount) {
        return total + Math.max(0, toCents(row.returnedAmount));
      }
      return total;
    }, 0);
    const legacyQuantity = fallbackToReturnedAmount ? 0 : previousReturns.reduce(
      (total, row) =>
        row[field] == null
          ? total + Math.max(0, Number(row.quantity || 0))
          : total,
      0,
    );
    const legacyAllocated = cumulativeCents(
      fullCents,
      Math.min(legacyQuantity, soldQuantity),
      soldQuantity,
    );
    const target = cumulativeCents(
      fullCents,
      Math.min(cumulativeQuantity, soldQuantity),
      soldQuantity,
    );
    return Math.max(0, target - priorRecorded - legacyAllocated);
  };
  const grossCents = getCurrent(
    'grossReturnedAmount',
    'grossCents',
    true,
  );
  const returnCreditCents = getCurrent(
    'returnCreditRestoredAmount',
    'returnCreditCents',
  );
  const loyaltyCents = getCurrent(
    'loyaltyRedemptionRestoredAmount',
    'loyaltyCents',
  );
  const returnedAmountCents = Math.max(
    0,
    grossCents - returnCreditCents - loyaltyCents,
  );

  return {
    grossReturnedAmount: fromCents(grossCents),
    returnCreditRestoredAmount: fromCents(returnCreditCents),
    loyaltyRedemptionRestoredAmount: fromCents(loyaltyCents),
    returnedAmount: fromCents(returnedAmountCents),
    grossCents,
    returnCreditCents,
    loyaltyCents,
    returnedAmountCents,
    previousQuantity,
    remainingQuantity: Math.max(0, soldQuantity - cumulativeQuantity),
  };
};

module.exports = {
  buildSaleReturnAllocations,
  capReturnLineAmounts,
  calculateReturnAllocation,
};
