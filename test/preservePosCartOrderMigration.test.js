'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const migration = require('../migrations/20261124120000-preserve-pos-cart-order');

const makeQueryInterface = () => {
  const tables = new Set([
    'sales_items',
    'quick_sale_sale_items',
    'hold_bills',
    'users',
  ]);
  const columns = new Map([
    ['sales_items', new Set(['id'])],
    ['quick_sale_sale_items', new Set(['id'])],
    ['hold_bills', new Set(['id', 'userId'])],
  ]);
  const calls = [];
  const sequelize = {
    async query(sql, { replacements } = {}) {
      if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
        return [tables.has(replacements.table) ? [{ TABLE_NAME: replacements.table }] : []];
      }
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
        return [
          columns.get(replacements.table)?.has(replacements.column)
            ? [{ COLUMN_NAME: replacements.column }]
            : [],
        ];
      }
      calls.push(['query', sql]);
      return [[]];
    },
  };
  return {
    calls,
    columns,
    sequelize,
    async addColumn(table, column, definition) {
      calls.push(['add', table, column, definition]);
      columns.get(table).add(column);
    },
    async removeColumn(table, column) {
      calls.push(['remove', table, column]);
      columns.get(table).delete(column);
    },
  };
};

test('POS order and hold company migration is idempotent and backfills owner companies', async () => {
  const queryInterface = makeQueryInterface();

  await migration.up(queryInterface);
  await migration.up(queryInterface);

  assert.deepEqual(
    queryInterface.calls
      .filter(([kind]) => kind === 'add')
      .map(([, table, column]) => [table, column]),
    [
      ['sales_items', 'cartOrder'],
      ['quick_sale_sale_items', 'cartOrder'],
      ['hold_bills', 'companyId'],
    ],
  );
  assert.equal(
    queryInterface.calls.filter(
      ([kind, sql]) => kind === 'query' && sql.includes('UPDATE `hold_bills`'),
    ).length,
    2,
  );
});

test('POS order and hold company migration removes only its added columns', async () => {
  const queryInterface = makeQueryInterface();
  await migration.up(queryInterface);

  await migration.down(queryInterface);
  await migration.down(queryInterface);

  assert.deepEqual(
    queryInterface.calls
      .filter(([kind]) => kind === 'remove')
      .map(([, table, column]) => [table, column]),
    [
      ['hold_bills', 'companyId'],
      ['quick_sale_sale_items', 'cartOrder'],
      ['sales_items', 'cartOrder'],
    ],
  );
});
