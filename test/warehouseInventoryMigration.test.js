'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sequelize = require('sequelize');
const migration = require('../migrations/20261202090000-add-warehouse-inventory-foundation');

const makeQueryInterface = (includeQuickSaleAliases = false) => {
  const tables = new Map([
    ['companies', { id: {} }],
    ['products', { id: {}, stockQuantity: {} }],
    ['product_batches', { id: {}, productId: {}, companyId: {}, quantity: {}, availableQuantity: {} }],
    ['warehouses', { id: {} }],
    ['stock_movements', { id: {}, movementType: { type: 'ENUM' } }],
    ['stock_adjustments', { id: {}, quantity: { type: 'DECIMAL(10,2)' } }],
    ['stock_transfers', { id: {} }],
    ['stock_transfer_items', { id: {} }],
  ]);
  if (includeQuickSaleAliases) {
    tables.set('quick_sale_aliases', { id: {}, companyId: {} });
  }
  const indexes = new Map();
  const constraints = new Map();
  const inserted = new Map();
  const createdTables = [];

  const queryInterface = {
    tables,
    createdTables,
    inserted,
    constraints,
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
    async changeColumn(table, column, definition) {
      tables.get(table.toLowerCase())[column] = definition;
    },
    async createTable(table, columns) {
      const key = table.toLowerCase();
      assert.equal(tables.has(key), false, `duplicate table create for ${table}`);
      tables.set(key, columns);
      createdTables.push(key);
    },
    async showIndex(table) {
      return indexes.get(table.toLowerCase()) || [];
    },
    async addIndex(table, fields, options) {
      const tableIndexes = indexes.get(table.toLowerCase()) || [];
      tableIndexes.push({
        name: options.name,
        unique: options.unique,
        fields: fields.map((name) => ({ attribute: name })),
      });
      indexes.set(table.toLowerCase(), tableIndexes);
    },
    async getForeignKeyReferencesForTable(table) {
      return constraints.get(table.toLowerCase()) || [];
    },
    async addConstraint(table, options) {
      const tableConstraints = constraints.get(table.toLowerCase()) || [];
      tableConstraints.push({
        constraintName: options.name,
        columnName: options.fields[0],
        referencedTableName: options.references.table,
      });
      constraints.set(table.toLowerCase(), tableConstraints);
    },
    async bulkInsert(table, rows) {
      const values = inserted.get(table) || [];
      rows.forEach((row) => {
        values.push({ id: values.length + 1, ...row });
      });
      inserted.set(table, values);
    },
    sequelize: {
      async query(sql) {
        if (sql.includes('SELECT snapshotKey')) {
          return [inserted.get('inventory_reconciliation_cases') || [], []];
        }
        if (sql.includes('FROM products p')) {
          return [[{
            productId: 12,
            legacyAggregateQuantity: '8.000',
            legacyBatchQuantity: '10.000',
            legacyUnbatchedQuantity: '0.000',
            legacyBatchExcessQuantity: '2.000',
          }], []];
        }
        if (sql.includes('FROM product_batches b')) {
          return [[{
            reconciliationCaseId: 1,
            productBatchId: 44,
            legacyCompanyId: 7,
            legacyAvailableQuantity: '10.000',
            legacyQuantity: '10.000',
          }], []];
        }
        throw new Error(`Unexpected migration query: ${sql}`);
      },
    },
  };

  return queryInterface;
};

test('migration preserves legacy quantity snapshots without assigning warehouses', async () => {
  const queryInterface = makeQueryInterface();

  await migration.up(queryInterface, Sequelize);

  assert.equal(queryInterface.createdTables.includes('warehouses'), false);
  assert.equal(queryInterface.createdTables.includes('stock_movements'), false);
  assert.equal(
    String(queryInterface.tables.get('stock_adjustments').quantity.type),
    'DECIMAL(15,3)'
  );
  assert.deepEqual(
    queryInterface.tables.get('stock_movements').movementType.type.values,
    [
      'SALE',
      'PURCHASE',
      'TRANSFER_IN',
      'TRANSFER_OUT',
      'ADJUSTMENT',
      'RETURN',
      'PURCHASE_RETURN',
      'PRODUCTION_CONSUME',
      'PRODUCTION_OUTPUT',
    ]
  );
  const cases = queryInterface.inserted.get('inventory_reconciliation_cases');
  assert.equal(cases.length, 1);
  assert.equal(cases[0].companyId, null);
  assert.equal(cases[0].legacyAggregateQuantity, '8.000');
  assert.equal(cases[0].legacyBatchQuantity, '10.000');
  assert.equal(cases[0].legacyBatchExcessQuantity, '2.000');
  assert.equal(cases[0].status, 'PENDING');
  const items = queryInterface.inserted.get('inventory_reconciliation_items');
  assert.equal(items.length, 1);
  assert.equal(items[0].productBatchId, 44);
  assert.equal(items[0].legacyCompanyId, 7);
  assert.equal(Object.prototype.hasOwnProperty.call(items[0], 'warehouseId'), false);
});

test('migration adds a warehouse reference for Quick Sale stock reconciliation when aliases exist', async () => {
  const queryInterface = makeQueryInterface(true);

  await migration.up(queryInterface, Sequelize);

  assert.equal(
    queryInterface.tables.get('quick_sale_aliases').linkedWarehouseId.allowNull,
    true
  );
  assert.ok(
    queryInterface.constraints.get('quick_sale_aliases').some(
      (constraint) =>
        constraint.columnName === 'linkedWarehouseId' &&
        constraint.referencedTableName === 'warehouses'
    )
  );
});
