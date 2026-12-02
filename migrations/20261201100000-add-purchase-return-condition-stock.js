'use strict';

const getTables = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

const hasColumn = (columns, name) =>
  Object.keys(columns).some((column) => column.toLowerCase() === name.toLowerCase());

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await getTables(queryInterface);
    if (!tables.has('product_batches') || !tables.has('purchase_return_items')) return;

    const batchColumns = await queryInterface.describeTable('product_batches');
    const batchFields = ['damagedQuantity', 'expiredQuantity'];
    for (const column of batchFields) {
      if (hasColumn(batchColumns, column)) continue;
      await queryInterface.addColumn('product_batches', column, {
        type: Sequelize.DECIMAL(15, 3),
        allowNull: true,
        defaultValue: null,
      });
    }

    const returnItemColumns = await queryInterface.describeTable('purchase_return_items');
    if (!hasColumn(returnItemColumns, 'returnCondition')) {
      await queryInterface.addColumn('purchase_return_items', 'returnCondition', {
        type: Sequelize.ENUM('GOOD', 'DAMAGED', 'EXPIRED'),
        allowNull: false,
        defaultValue: 'GOOD',
      });
    }

    let salesReturnColumns = {};
    if (tables.has('sales_returns')) {
      salesReturnColumns = await queryInterface.describeTable('sales_returns');
    }
    const canBackfill = hasColumn(salesReturnColumns, 'returnCondition') &&
      hasColumn(salesReturnColumns, 'productBatchId');
    // Historical non-GOOD sales returns were never added to saleable batch stock.
    for (const [condition, column] of [
      ['DAMAGED', 'damagedQuantity'],
      ['EXPIRED', 'expiredQuantity'],
    ]) {
      if (canBackfill) {
        await queryInterface.sequelize.query(`
          UPDATE product_batches AS batch
          LEFT JOIN (
            SELECT productBatchId, productId, SUM(quantity) AS returnedQuantity
            FROM sales_returns
            WHERE productBatchId IS NOT NULL AND returnCondition = :condition
            GROUP BY productBatchId, productId
          ) AS returned ON returned.productBatchId = batch.id
            AND returned.productId = batch.productId
          SET batch.\`${column}\` = COALESCE(returned.returnedQuantity, 0)
          WHERE batch.\`${column}\` IS NULL
        `, { replacements: { condition } });
      } else {
        await queryInterface.sequelize.query(
          `UPDATE product_batches SET \`${column}\` = 0 WHERE \`${column}\` IS NULL`
        );
      }
      await queryInterface.changeColumn('product_batches', column, {
        type: Sequelize.DECIMAL(15, 3),
        allowNull: false,
        defaultValue: 0,
      });
    }
  },

  async down(queryInterface) {
    const tables = await getTables(queryInterface);
    if (tables.has('purchase_return_items')) {
      const columns = await queryInterface.describeTable('purchase_return_items');
      if (hasColumn(columns, 'returnCondition')) {
        await queryInterface.removeColumn('purchase_return_items', 'returnCondition');
      }
    }
    if (tables.has('product_batches')) {
      const columns = await queryInterface.describeTable('product_batches');
      for (const column of ['expiredQuantity', 'damagedQuantity']) {
        if (hasColumn(columns, column)) {
          await queryInterface.removeColumn('product_batches', column);
        }
      }
    }
  },
};
