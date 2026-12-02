'use strict';

const { DataTypes } = require('sequelize');

const tableExists = async (sequelize, table) => {
  const [rows] = await sequelize.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table`,
    { replacements: { table } },
  );
  return rows.length > 0;
};

const columnExists = async (sequelize, table, column) => {
  const [rows] = await sequelize.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table AND COLUMN_NAME = :column`,
    { replacements: { table, column } },
  );
  return rows.length > 0;
};

const indexExists = async (sequelize, table, indexName) => {
  const [rows] = await sequelize.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table AND INDEX_NAME = :indexName`,
    { replacements: { table, indexName } },
  );
  return rows.length > 0;
};

const tableName = 'products';
const columnName = 'barcodeUniqueValue';
const indexName = 'products_barcode_unique_value_unique';

module.exports = {
  async up(queryInterface) {
    const sequelize = queryInterface.sequelize;
    if (!(await tableExists(sequelize, tableName))) return;

    if (!(await columnExists(sequelize, tableName, columnName))) {
      await queryInterface.addColumn(tableName, columnName, {
        type: DataTypes.STRING(255),
        allowNull: true,
      });
    }

    if (!(await indexExists(sequelize, tableName, indexName))) {
      await queryInterface.addIndex(tableName, [columnName], {
        name: indexName,
        unique: true,
      });
    }
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    if (!(await tableExists(sequelize, tableName))) return;

    if (await indexExists(sequelize, tableName, indexName)) {
      await queryInterface.removeIndex(tableName, indexName);
    }
    if (await columnExists(sequelize, tableName, columnName)) {
      await queryInterface.removeColumn(tableName, columnName);
    }
  },
};
