'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const migration = require('../migrations/20261201120000-add-sale-return-payment-allocations');

const Sequelize = {
  DECIMAL: (...args) => ({ type: 'DECIMAL', args }),
  INTEGER: 'INTEGER',
};

test('return allocation migration adds nullable snapshots to both return tables idempotently', async () => {
  const added = [];
  const queryInterface = {
    showAllTables: async () => ['sales_returns', 'quick_sale_returns'],
    describeTable: async (table) => table === 'sales_returns'
      ? { id: {}, grossReturnedAmount: {} }
      : { id: {} },
    addColumn: async (...args) => added.push(args),
  };

  await migration.up(queryInterface, Sequelize);

  assert.deepEqual(
    added.map(([table, column]) => [table, column]),
    [
      ['sales_returns', 'returnCreditRestoredAmount'],
      ['sales_returns', 'loyaltyRedemptionRestoredAmount'],
      ['sales_returns', 'loyaltyPointsRestored'],
      ['quick_sale_returns', 'grossReturnedAmount'],
      ['quick_sale_returns', 'returnCreditRestoredAmount'],
      ['quick_sale_returns', 'loyaltyRedemptionRestoredAmount'],
      ['quick_sale_returns', 'loyaltyPointsRestored'],
    ],
  );
  assert.ok(added.every(([, , definition]) => definition.allowNull === true));
});

test('return allocation migration rolls back only its own columns', async () => {
  const removed = [];
  const queryInterface = {
    showAllTables: async () => ['sales_returns', 'quick_sale_returns'],
    describeTable: async () => ({
      id: {},
      grossReturnedAmount: {},
      returnCreditRestoredAmount: {},
      loyaltyRedemptionRestoredAmount: {},
      loyaltyPointsRestored: {},
    }),
    removeColumn: async (...args) => removed.push(args),
  };

  await migration.down(queryInterface);

  assert.equal(removed.length, 8);
  assert.ok(removed.every(([table, column]) =>
    ['sales_returns', 'quick_sale_returns'].includes(table) &&
    [
      'loyaltyPointsRestored',
      'loyaltyRedemptionRestoredAmount',
      'returnCreditRestoredAmount',
      'grossReturnedAmount',
    ].includes(column),
  ));
});
