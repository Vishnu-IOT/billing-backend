'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const migration = require('../migrations/20261126100000-add-product-barcode-uniqueness');

function createQueryInterface() {
  const columns = new Set();
  const indexes = new Set();
  const calls = [];
  const sequelize = {
    async query(sql, { replacements }) {
      if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
        return [[{ TABLE_NAME: replacements.table }], []];
      }
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
        return [columns.has(replacements.column) ? [{ COLUMN_NAME: replacements.column }] : [], []];
      }
      if (sql.includes('INFORMATION_SCHEMA.STATISTICS')) {
        return [indexes.has(replacements.indexName) ? [{ INDEX_NAME: replacements.indexName }] : [], []];
      }
      throw new Error(`Unexpected migration query: ${sql}`);
    },
  };

  return {
    columns,
    indexes,
    calls,
    sequelize,
    async addColumn(table, column) {
      calls.push(['addColumn', table, column]);
      columns.add(column);
    },
    async addIndex(table, fields, options) {
      calls.push(['addIndex', table, fields, options]);
      indexes.add(options.name);
    },
    async removeIndex(table, indexName) {
      calls.push(['removeIndex', table, indexName]);
      indexes.delete(indexName);
    },
    async removeColumn(table, column) {
      calls.push(['removeColumn', table, column]);
      columns.delete(column);
    },
  };
}

test('migration adds a nullable unique reservation column idempotently', async () => {
  const queryInterface = createQueryInterface();

  await migration.up(queryInterface);
  await migration.up(queryInterface);

  assert.equal(queryInterface.columns.has('barcodeUniqueValue'), true);
  assert.equal(queryInterface.indexes.has('products_barcode_unique_value_unique'), true);
  assert.equal(queryInterface.calls.filter(([name]) => name === 'addColumn').length, 1);
  assert.equal(queryInterface.calls.filter(([name]) => name === 'addIndex').length, 1);
});
