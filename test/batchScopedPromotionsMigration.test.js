'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const migration = require('../migrations/20261201090000-add-batch-scoped-promotions');

const makeQueryInterface = () => {
  const tables = new Map([
    ['promotional_offers', {}],
    ['campaign_products', {}],
    ['sales_items', {}],
    ['product_batches', {}],
  ]);
  const constraints = new Map();
  const queryInterface = {
    async showAllTables() {
      return [...tables.keys()];
    },
    async describeTable(table) {
      return tables.get(table);
    },
    async addColumn(table, column, definition) {
      tables.get(table)[column] = definition;
    },
    async removeColumn(table, column) {
      delete tables.get(table)[column];
    },
    async getForeignKeyReferencesForTable(table) {
      return constraints.get(table) || [];
    },
    async addConstraint(table, options) {
      const current = constraints.get(table) || [];
      current.push({ constraintName: options.name, columnNames: options.fields });
      constraints.set(table, current);
    },
    async removeConstraint(table, name) {
      constraints.set(
        table,
        (constraints.get(table) || []).filter((entry) => entry.constraintName !== name),
      );
    },
  };
  return { queryInterface, tables, constraints };
};

test('batch promotion migration adds scoped targets and reversible sales snapshots', async () => {
  const { queryInterface, tables, constraints } = makeQueryInterface();

  await migration.up(queryInterface, Sequelize);

  for (const table of ['promotional_offers', 'campaign_products']) {
    assert.ok(tables.get(table).batchId);
    assert.equal(constraints.get(table)[0].columnNames[0], 'batchId');
  }
  assert.ok(tables.get('sales_items').promotionBatchId);
  assert.ok(tables.get('sales_items').promotionBatchNo);

  await migration.down(queryInterface);

  assert.equal(tables.get('promotional_offers').batchId, undefined);
  assert.equal(tables.get('campaign_products').batchId, undefined);
  assert.equal(tables.get('sales_items').promotionBatchId, undefined);
  assert.equal(tables.get('sales_items').promotionBatchNo, undefined);
  assert.deepEqual(constraints.get('promotional_offers'), []);
  assert.deepEqual(constraints.get('campaign_products'), []);
});
