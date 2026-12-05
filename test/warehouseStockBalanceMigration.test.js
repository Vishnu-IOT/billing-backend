'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const migration = require('../migrations/20261202180000-normalize-warehouse-stock-balances');

test('warehouse balance normalization renames the legacy table and adds stockKey', async () => {
  const tables = new Map([
    ['warehouse_batch_balances', {
      id: {},
      companyId: {},
      warehouseId: {},
      productId: {},
      productBatchId: {},
      availableQuantity: {},
    }],
  ]);
  let renamed = null;
  let addedColumn = null;
  let changedColumn = null;
  let addedIndex = null;
  let updateSql = null;
  const queryInterface = {
    async showAllTables() {
      return [...tables.keys()];
    },
    async renameTable(from, to) {
      renamed = [from, to];
      tables.set(to, tables.get(from));
      tables.delete(from);
    },
    async createTable() {
      throw new Error('Expected legacy balance table to be renamed');
    },
    async describeTable(table) {
      return tables.get(table);
    },
    async addColumn(table, column, definition) {
      addedColumn = { table, column, definition };
      tables.get(table)[column] = definition;
    },
    async changeColumn(table, column, definition) {
      changedColumn = { table, column, definition };
      tables.get(table)[column] = definition;
    },
    async showIndex() {
      return [];
    },
    async addIndex(table, fields, options) {
      addedIndex = { table, fields, options };
    },
    sequelize: {
      async query(sql) {
        updateSql = sql;
        return [[], []];
      },
    },
  };

  await migration.up(queryInterface, Sequelize);

  assert.deepEqual(renamed, [
    'warehouse_batch_balances',
    'warehouse_stock_balances',
  ]);
  assert.deepEqual(addedColumn, {
    table: 'warehouse_stock_balances',
    column: 'stockKey',
    definition: {
      type: Sequelize.STRING(80),
      allowNull: true,
    },
  });
  assert.match(updateSql, /CONCAT\('BATCH:', productBatchId\)/);
  assert.equal(changedColumn.table, 'warehouse_stock_balances');
  assert.equal(changedColumn.definition.allowNull, false);
  assert.deepEqual(addedIndex.fields, [
    'companyId',
    'warehouseId',
    'productId',
    'stockKey',
  ]);
});
