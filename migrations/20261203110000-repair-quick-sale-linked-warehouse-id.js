'use strict';

const tableName = 'quick_sale_aliases';
const columnName = 'linkedWarehouseId';
const constraintName = 'quick_sale_aliases_warehouse_fk';

const hasColumn = (columns, name) =>
  Object.keys(columns).some((column) => column.toLowerCase() === name.toLowerCase());

const tableNames = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await tableNames(queryInterface);
    if (!tables.has(tableName)) {
      throw new Error(`Required table ${tableName} does not exist`);
    }

    const columns = await queryInterface.describeTable(tableName);
    if (!hasColumn(columns, columnName)) {
      await queryInterface.addColumn(tableName, columnName, {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'warehouses', key: 'id' },
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE',
      });
    }

    const constraints = await queryInterface.getForeignKeyReferencesForTable(tableName);
    const warehouseForeignKey = constraints.find(
      (constraint) =>
        String(constraint.columnName || '').toLowerCase() === columnName.toLowerCase()
    );

    if (
      warehouseForeignKey &&
      String(
        warehouseForeignKey.referencedTableName || warehouseForeignKey.referencedTable || ''
      ).toLowerCase() !== 'warehouses'
    ) {
      throw new Error(`${tableName}.${columnName} references an unexpected table`);
    }

    if (!warehouseForeignKey) {
      if (!tables.has('warehouses')) {
        throw new Error('Required table warehouses does not exist');
      }
      await queryInterface.addConstraint(tableName, {
        fields: [columnName],
        type: 'foreign key',
        name: constraintName,
        references: { table: 'warehouses', field: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      });
    }
  },

  async down() {
    throw new Error('This schema repair migration cannot be rolled back safely');
  },
};
