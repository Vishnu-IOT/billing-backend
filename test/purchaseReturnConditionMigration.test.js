'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const migration = require('../migrations/20261201100000-add-purchase-return-condition-stock');

const Sequelize = {
  DECIMAL: (...args) => ({ type: 'DECIMAL', args }),
  ENUM: (...values) => ({ type: 'ENUM', values }),
};

test('purchase-return condition migration adds balances, records condition, and backfills historic returns', async () => {
  const added = [];
  const queries = [];
  const changed = [];
  const queryInterface = {
    showAllTables: async () => ['product_batches', 'purchase_return_items', 'sales_returns'],
    describeTable: async (table) => table === 'sales_returns'
      ? { productBatchId: {}, returnCondition: {}, quantity: {} }
      : { id: {} },
    addColumn: async (...args) => added.push(args),
    changeColumn: async (...args) => changed.push(args),
    sequelize: { query: async (...args) => queries.push(args) },
  };

  await migration.up(queryInterface, Sequelize);

  assert.deepEqual(added.map(([, column]) => column), [
    'damagedQuantity',
    'expiredQuantity',
    'returnCondition',
  ]);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries.map(([, options]) => options.replacements.condition), [
    'DAMAGED',
    'EXPIRED',
  ]);
  assert.deepEqual(changed.map(([, column]) => column), [
    'damagedQuantity',
    'expiredQuantity',
  ]);
  assert.ok(queries.every(([sql]) => /IS NULL/.test(sql)));
});

test('purchase-return condition migration is safe to rerun without resetting current balances', async () => {
  let additions = 0;
  const backfillQueries = [];
  const queryInterface = {
    showAllTables: async () => ['product_batches', 'purchase_return_items', 'sales_returns'],
    describeTable: async (table) => table === 'sales_returns'
      ? { productBatchId: {}, returnCondition: {}, quantity: {} }
      : ({
      id: {},
      damagedQuantity: {},
      expiredQuantity: {},
      returnCondition: {},
      productBatchId: {},
      }),
    addColumn: async () => { additions += 1; },
    changeColumn: async () => {},
    sequelize: { query: async (sql) => backfillQueries.push(sql) },
  };

  await migration.up(queryInterface, Sequelize);

  assert.equal(additions, 0);
  assert.equal(backfillQueries.length, 2);
  assert.ok(backfillQueries.every((sql) => /IS NULL/.test(sql)));
});

test('purchase-return condition migration removes only its own fields on rollback', async () => {
  const removed = [];
  const queryInterface = {
    showAllTables: async () => ['product_batches', 'purchase_return_items'],
    describeTable: async (table) => table === 'product_batches'
      ? { damagedQuantity: {}, expiredQuantity: {}, availableQuantity: {} }
      : { returnCondition: {}, quantity: {} },
    removeColumn: async (...args) => removed.push(args),
  };

  await migration.down(queryInterface);

  assert.deepEqual(removed, [
    ['purchase_return_items', 'returnCondition'],
    ['product_batches', 'expiredQuantity'],
    ['product_batches', 'damagedQuantity'],
  ]);
});
