'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const migration = require('../migrations/20261127120000-link-quick-sale-alias-stock-to-batches');

test('Quick Sale batch-link migration adds the chosen batch and reconciled quantity to aliases', async () => {
  const calls = [];
  const queryInterface = {
    async addColumn(...args) { calls.push(['addColumn', ...args]); },
    async addIndex(...args) { calls.push(['addIndex', ...args]); },
    async removeIndex(...args) { calls.push(['removeIndex', ...args]); },
    async removeColumn(...args) { calls.push(['removeColumn', ...args]); },
  };

  await migration.up(queryInterface, Sequelize);
  assert.equal(calls[0][1], 'quick_sale_aliases');
  assert.equal(calls[0][2], 'linkedProductBatchId');
  assert.equal(calls[0][3].references.model, 'product_batches');
  assert.equal(calls[1][2], 'linkedQuantity');
  assert.equal(calls[2][2][0], 'linkedProductBatchId');

  calls.length = 0;
  await migration.down(queryInterface);
  assert.deepEqual(
    calls.map(([method, table, columnOrIndex]) => [method, table, columnOrIndex]),
    [
      ['removeIndex', 'quick_sale_aliases', 'quick_sale_aliases_batch_idx'],
      ['removeColumn', 'quick_sale_aliases', 'linkedQuantity'],
      ['removeColumn', 'quick_sale_aliases', 'linkedProductBatchId'],
    ],
  );
});
