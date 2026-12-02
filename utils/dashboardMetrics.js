'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getHistoricalCost(item) {
  return (
    numberOrNull(item?.ProductBatch?.inventoryUnitCost) ??
    numberOrNull(item?.ProductBatch?.purchasePrice) ??
    numberOrNull(item?.purchaseCost)
  );
}

function calculateMonthlyProfit({
  sales,
  salesItems,
  quickSaleItems,
  salesReturns,
  quickSaleReturns,
}) {
  const limitations = new Set();
  const salesItemsBySale = new Map();
  const quickSaleItemsBySale = new Map();
  let netSalesExcludingGst = 0;
  let costOfGoodsSold = 0;

  for (const item of salesItems) {
    const items = salesItemsBySale.get(item.saleId) || [];
    items.push(item);
    salesItemsBySale.set(item.saleId, items);
  }
  for (const item of quickSaleItems) {
    const items = quickSaleItemsBySale.get(item.saleId) || [];
    items.push(item);
    quickSaleItemsBySale.set(item.saleId, items);
  }

  for (const sale of sales) {
    const regularItems = salesItemsBySale.get(sale.id) || [];
    const untrackedItems = quickSaleItemsBySale.get(sale.id) || [];
    if (!regularItems.length && !untrackedItems.length && Number(sale.baseRate || 0) !== 0) {
      limitations.add('Some invoices have no saved line-item details.');
    }

    for (const item of regularItems) {
      const baseRate = numberOrNull(item.baseRate);
      const cost = getHistoricalCost(item);
      const quantity = numberOrNull(item.quantity);
      if (baseRate === null || cost === null || quantity === null) {
        limitations.add('Some sale items are missing saved taxable values or historical cost.');
        continue;
      }
      netSalesExcludingGst += baseRate;
      costOfGoodsSold += cost * quantity;
    }

    if (untrackedItems.length) {
      limitations.add('Quick Sale items do not store historical cost, so profit is incomplete.');
    }
  }

  for (const returned of salesReturns) {
    const item = returned.saleItem;
    const amount = numberOrNull(returned.returnedAmount);
    const baseRate = numberOrNull(item?.baseRate);
    const netRate = numberOrNull(item?.netRate);
    const quantity = numberOrNull(returned.quantity);
    if (
      amount === null ||
      baseRate === null ||
      netRate === null ||
      quantity === null ||
      netRate < 0 ||
      (netRate === 0 && (amount !== 0 || baseRate !== 0))
    ) {
      limitations.add('Some returned items are missing saved taxable values.');
      continue;
    }
    if (netRate > 0) netSalesExcludingGst -= amount * (baseRate / netRate);

    if (returned.returnCondition === 'GOOD') {
      const cost = getHistoricalCost(item);
      if (cost === null) {
        limitations.add('Some returned items are missing saved historical cost.');
      } else {
        costOfGoodsSold -= cost * quantity;
      }
    }
  }

  if (quickSaleReturns.length) {
    limitations.add('Quick Sale returns do not store historical cost, so profit is incomplete.');
  }

  for (const returned of quickSaleReturns) {
    const item = returned.saleItem;
    const amount = numberOrNull(returned.returnedAmount);
    const taxableAmount = numberOrNull(item?.taxableAmount);
    const netAmount = numberOrNull(item?.netAmount);
    if (amount === null || taxableAmount === null || netAmount === null || netAmount <= 0) {
      limitations.add('Some Quick Sale returns are missing saved taxable values.');
      continue;
    }
    netSalesExcludingGst -= amount * (taxableAmount / netAmount);
  }

  return {
    amount: limitations.size
      ? null
      : Number((netSalesExcludingGst - costOfGoodsSold).toFixed(2)),
    complete: limitations.size === 0,
    limitations: [...limitations],
  };
}

function calculateTodaySales(sales, salesReturns, quickSaleReturns) {
  const invoicesTotal = sales.reduce(
    (total, sale) => total + (numberOrNull(sale.totalAmount) || 0),
    0,
  );
  const returnedTotal = [...salesReturns, ...quickSaleReturns].reduce(
    (total, returned) => total + (numberOrNull(returned.returnedAmount) || 0),
    0,
  );
  return Number((invoicesTotal - returnedTotal).toFixed(2));
}

module.exports = { calculateMonthlyProfit, calculateTodaySales };
