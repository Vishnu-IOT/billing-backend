'use strict';

const { DataTypes } = require('sequelize');

const tableExists = async (sequelize, table) => {
  const [rows] = await sequelize.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table`,
    { replacements: { table } }
  );
  return rows.length > 0;
};

const columnExists = async (sequelize, table, column) => {
  const [rows] = await sequelize.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table AND COLUMN_NAME = :column`,
    { replacements: { table, column } }
  );
  return rows.length > 0;
};

module.exports = {
  async up(queryInterface) {
    const sequelize = queryInterface.sequelize;
    for (const table of ['sales_items', 'quick_sale_sale_items']) {
      if (
        (await tableExists(sequelize, table)) &&
        !(await columnExists(sequelize, table, 'cartOrder'))
      ) {
        await queryInterface.addColumn(table, 'cartOrder', {
          type: DataTypes.INTEGER,
          allowNull: true,
        });
      }
    }

    if (
      (await tableExists(sequelize, 'hold_bills')) &&
      !(await columnExists(sequelize, 'hold_bills', 'companyId'))
    ) {
      await queryInterface.addColumn('hold_bills', 'companyId', {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: {
          model: 'companies',
          key: 'id',
        },
      });
    }

    if (
      (await tableExists(sequelize, 'hold_bills')) &&
      (await tableExists(sequelize, 'users')) &&
      (await columnExists(sequelize, 'hold_bills', 'companyId'))
    ) {
      await sequelize.query(
        `UPDATE \`hold_bills\` AS holds
         INNER JOIN \`users\` AS users ON users.\`id\` = holds.\`userId\`
         SET holds.\`companyId\` = users.\`companyId\`
         WHERE holds.\`companyId\` IS NULL`
      );
    }
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    for (const [table, column] of [
      ['hold_bills', 'companyId'],
      ['quick_sale_sale_items', 'cartOrder'],
      ['sales_items', 'cartOrder'],
    ]) {
      if (
        (await tableExists(sequelize, table)) &&
        (await columnExists(sequelize, table, column))
      ) {
        await queryInterface.removeColumn(table, column);
      }
    }
  },
};
