'use strict';

const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const test = require('node:test');
const migration = require('../migrations/20261203100000-add-product-based-packing-inventory');

const makeQueryInterface = () => {
  const tables = new Map([
    ['companies', { id: {} }],
    ['products', { id: {} }],
    ['product_batches', { id: {}, availableQuantity: {}, quantity: {} }],
    ['company_product_inventory', { id: {}, companyId: {}, productId: {} }],
    ['stock_movements', {
      id: {},
      companyId: {},
      warehouseId: {},
      productId: {},
      batchId: {},
      movementType: {},
      quantity: {},
      quantityUnit: {},
      referenceType: {},
      referenceId: {},
      notes: {},
      performedBy: {},
      createdAt: {},
      updatedAt: {},
    }],
    ['inventory_reconciliation_cases', { id: {}, status: {} }],
    ['inventory_reconciliation_items', { id: {}, productBatchId: {} }],
  ]);
  const indexes = new Map();
  const queryStatements = [];
  const queryInterface = {
    tables,
    indexes,
    queryStatements,
    async showAllTables() {
      return [...tables.keys()];
    },
    async describeTable(table) {
      const columns = tables.get(table.toLowerCase());
      assert.ok(columns, `expected table ${table} to exist`);
      return columns;
    },
    async addColumn(table, column, definition) {
      tables.get(table.toLowerCase())[column] = definition;
    },
    async createTable(table, columns) {
      const key = table.toLowerCase();
      assert.equal(tables.has(key), false);
      tables.set(key, columns);
    },
    async showIndex(table) {
      return indexes.get(table.toLowerCase()) || [];
    },
    async addIndex(table, fields, options) {
      const entries = indexes.get(table.toLowerCase()) || [];
      entries.push({
        name: options.name,
        unique: options.unique,
        fields: fields.map((attribute) => ({ attribute })),
      });
      indexes.set(table.toLowerCase(), entries);
    },
    sequelize: {
      async query(sql) {
        queryStatements.push(sql);
        return [[], []];
      },
    },
  };
  return queryInterface;
};

test('product packing migration creates batch-based tables and archives legacy movements without warehouse foreign keys', async () => {
  const queryInterface = makeQueryInterface();

  await migration.up(queryInterface, Sequelize);

  for (const table of [
    'product_pack_configurations',
    'packing_orders',
    'packing_order_outputs',
    'inventory_movements',
    'legacy_stock_movements_archive',
  ]) {
    assert.ok(queryInterface.tables.has(table), `expected ${table} to be created`);
  }
  assert.equal(
    queryInterface.tables.get('company_product_inventory').isActive.defaultValue,
    true
  );
  assert.equal(
    queryInterface.tables.get('product_batches').reconciliationStatus.defaultValue,
    'PENDING'
  );
  assert.equal(
    Object.hasOwn(queryInterface.tables.get('inventory_movements'), 'warehouseId'),
    false
  );
  assert.equal(
    Object.hasOwn(queryInterface.tables.get('legacy_stock_movements_archive'), 'warehouseId'),
    false
  );
  assert.equal(queryInterface.queryStatements.length, 1);
  assert.match(queryInterface.queryStatements[0], /INSERT IGNORE INTO legacy_stock_movements_archive/i);
  assert.match(queryInterface.queryStatements[0], /FROM stock_movements/i);
});

test('migration rollback refuses to drop historical inventory tables', async () => {
  const queryInterface = makeQueryInterface();
  await migration.up(queryInterface, Sequelize);

  await assert.rejects(
    migration.down(queryInterface),
    /rollback is disabled to prevent data loss/
  );
});
