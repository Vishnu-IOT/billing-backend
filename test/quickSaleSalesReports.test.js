'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const queries = [];
const quickSaleRow = {
  productId: null,
  quickSaleAliasId: 17,
  itemType: 'QUICK_SALE',
  productName: 'Loose Item',
  sku: 'QSALE-17',
  totalQuantity: 2,
  totalSales: 150,
  taxableValue: 150,
  taxAmount: 0,
  discountAmount: 0,
  invoiceCount: 1,
};
const saleReportRow = {
  id: 1,
  paymentDetails: null,
  paymentModes: null,
  amountPaid: 200,
  quickSaleTotal: 44.25,
};

const originalLoad = Module._load;
Module._load = function loadWithDatabaseStub(request, parent, isMain) {
  const filename = String(parent?.filename || '').replace(/\\/g, '/');
  if (request === '../config/sqldb' && filename.includes('/billing-backend/')) {
    return {
      query: async (sql, options) => {
        queries.push({ sql, replacements: options.replacements });
        if (sql.startsWith('SELECT COUNT(*) AS total')) return [{ total: 1 }];
        if (sql.includes('AS quickSaleTotal') && sql.includes('COUNT(*) AS invoiceCount')) {
          return [{
            invoiceCount: 1,
            totalAmount: 200,
            totalTax: 0,
            totalGlobalDiscount: 0,
            totalPaid: 200,
            totalBalanceDue: 0,
            totalQuantity: 2,
            quickSaleTotal: 44.25,
          }];
        }
        if (sql.includes('quickSaleTotal')) return [saleReportRow];
        if (sql.includes('AS productCount')) {
          return [{
            productCount: 1,
            totalQuantity: 2,
            totalSales: 150,
            taxableValue: 150,
            taxAmount: 0,
            discountAmount: 0,
            invoiceCount: 1,
            userCount: 1,
            partyCount: 1,
          }];
        }
        return [quickSaleRow];
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let reports;
try {
  reports = require('../mysql-controllers/reportsController');
} finally {
  Module._load = originalLoad;
}

const response = () => ({
  statusCode: null,
  payload: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return payload;
  },
});

test('all item-level sales reports include Quick Sale line values and keep line filters', async () => {
  const reportHandlers = [
    reports.salesByItem,
    reports.itemSalesByUser,
    reports.itemSalesByParty,
  ];

  for (const handler of reportHandlers) {
    queries.length = 0;
    const res = response();
    await handler({
      query: {
        fromDate: '2026-04-01',
        toDate: '2026-04-30',
        search: 'Loose Item',
      },
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.data[0].quickSaleAliasId, 17);
    assert.equal(res.payload.data[0].itemType, 'QUICK_SALE');

    const reportQueries = queries.map(({ sql }) => sql).join('\n');
    assert.match(reportQueries, /FROM quick_sale_sale_items/);
    assert.match(reportQueries, /netAmount AS netRate/);
    assert.match(reportQueries, /COALESCE\(taxAmount, 0\) AS taxAmount/);
    assert.match(reportQueries, /si\.quickSaleAliasId/);

    queries.length = 0;
    await handler({
      query: {
        productId: '23',
        categoryId: '5',
        brandId: '6',
      },
    }, response());
    const filteredQueries = queries.map(({ sql }) => sql).join('\n');
    assert.match(filteredQueries, /si\.productId = :p\d+/);
    assert.match(filteredQueries, /pr\.categoryId = :p\d+/);
    assert.match(filteredQueries, /pr\.brandId = :p\d+/);
    assert.ok(queries.every(({ replacements }) =>
      Object.values(replacements).includes(23)
      && Object.values(replacements).includes(5)
      && Object.values(replacements).includes(6)
    ));
  }
});

test('invoice Sales Report exposes each sale and summary Quick Sale amount separately', async () => {
  queries.length = 0;
  const res = response();
  await reports.salesReport({ query: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.data[0].quickSaleTotal, 44.25);
  assert.equal(res.payload.summary.quickSaleTotal, 44.25);
  const reportQueries = queries.map(({ sql }) => sql).join('\n');
  assert.match(reportQueries, /SUM\(netAmount\) AS totalAmount/);
  assert.match(reportQueries, /COALESCE\(qiq\.totalAmount, 0\) AS quickSaleTotal/);
  assert.match(reportQueries, /SUM\(COALESCE\(qiq\.totalAmount, 0\)\) AS quickSaleTotal/);
});
