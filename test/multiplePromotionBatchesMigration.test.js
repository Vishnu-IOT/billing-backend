'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const migration = require('../migrations/20261201110000-add-multiple-promotion-batches');

const makeQueryInterface = () => {
  const tables = new Map([
    ['promotional_offers', {}],
    ['campaign_products', {}],
  ]);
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
  };
  return { queryInterface, tables };
};

test('multiple promotion batch migration adds nullable JSON scopes idempotently and rolls back', async () => {
  const { queryInterface, tables } = makeQueryInterface();

  await migration.up(queryInterface, Sequelize);
  await migration.up(queryInterface, Sequelize);

  for (const table of ['promotional_offers', 'campaign_products']) {
    assert.equal(tables.get(table).batchIds.type, Sequelize.JSON);
    assert.equal(tables.get(table).batchIds.allowNull, true);
  }

  await migration.down(queryInterface);

  assert.equal(tables.get('promotional_offers').batchIds, undefined);
  assert.equal(tables.get('campaign_products').batchIds, undefined);
});
