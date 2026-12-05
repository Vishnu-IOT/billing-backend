'use strict';

const tableNames = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

const hasColumn = (columns, name) =>
  Object.keys(columns).some((column) => column.toLowerCase() === name.toLowerCase());

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await tableNames(queryInterface);
    if (tables.has('warehouse_stock_balances')) {
      return;
    }
    if (!tables.has('warehouse_batch_balances')) {
      await queryInterface.createTable('warehouse_stock_balances', {
        id: {
          type: Sequelize.BIGINT,
          primaryKey: true,
          autoIncrement: true,
        },
        companyId: { type: Sequelize.INTEGER, allowNull: false },
        warehouseId: { type: Sequelize.INTEGER, allowNull: false },
        productId: { type: Sequelize.INTEGER, allowNull: false },
        productBatchId: { type: Sequelize.INTEGER, allowNull: true },
        stockKey: { type: Sequelize.STRING(80), allowNull: false },
        availableQuantity: {
          type: Sequelize.DECIMAL(15, 3),
          allowNull: false,
          defaultValue: 0,
        },
        reservedQuantity: {
          type: Sequelize.DECIMAL(15, 3),
          allowNull: false,
          defaultValue: 0,
        },
        damagedQuantity: {
          type: Sequelize.DECIMAL(15, 3),
          allowNull: false,
          defaultValue: 0,
        },
        expiredQuantity: {
          type: Sequelize.DECIMAL(15, 3),
          allowNull: false,
          defaultValue: 0,
        },
        quantityUnit: {
          type: Sequelize.ENUM('PCS', 'KG'),
          allowNull: false,
          defaultValue: 'PCS',
        },
        createdAt: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.NOW,
        },
        updatedAt: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.NOW,
        },
      });
    } else {
      await queryInterface.renameTable(
        'warehouse_batch_balances',
        'warehouse_stock_balances'
      );
    }

    const columns = await queryInterface.describeTable('warehouse_stock_balances');
    if (!hasColumn(columns, 'stockKey')) {
      await queryInterface.addColumn(
        'warehouse_stock_balances',
        'stockKey',
        {
          type: Sequelize.STRING(80),
          allowNull: true,
        }
      );
    }

    await queryInterface.sequelize.query(
      `UPDATE warehouse_stock_balances
       SET stockKey = CASE
         WHEN productBatchId IS NULL THEN 'UNBATCHED'
         ELSE CONCAT('BATCH:', productBatchId)
       END
       WHERE stockKey IS NULL OR stockKey = ''`
    );
    await queryInterface.changeColumn(
      'warehouse_stock_balances',
      'stockKey',
      {
        type: Sequelize.STRING(80),
        allowNull: false,
      }
    );

    const indexes = await queryInterface.showIndex('warehouse_stock_balances');
    const exists = indexes.some((index) =>
      index.fields &&
      index.fields.length === 4 &&
      index.fields.map((field) => String(field.attribute || field.name).toLowerCase())
        .join(',') === 'companyid,warehouseid,productid,stockkey'
    );
    if (!exists) {
      await queryInterface.addIndex(
        'warehouse_stock_balances',
        ['companyId', 'warehouseId', 'productId', 'stockKey'],
        {
          name: 'warehouse_stock_balances_scope_key_uq',
          unique: true,
        }
      );
    }
  },

  async down(queryInterface) {
    const tables = await tableNames(queryInterface);
    if (!tables.has('warehouse_stock_balances')) {
      return;
    }
    const columns = await queryInterface.describeTable('warehouse_stock_balances');
    if (hasColumn(columns, 'stockKey')) {
      await queryInterface.removeColumn('warehouse_stock_balances', 'stockKey');
    }
    if (tables.has('warehouse_batch_balances')) {
      await queryInterface.dropTable('warehouse_stock_balances');
    } else {
      await queryInterface.renameTable(
        'warehouse_stock_balances',
        'warehouse_batch_balances'
      );
    }
  },
};
