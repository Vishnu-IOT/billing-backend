'use strict';

const tableNames = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

const addColumnIfMissing = async (queryInterface, table, column, definition) => {
  const columns = await queryInterface.describeTable(table);
  if (!Object.keys(columns).some((name) => name.toLowerCase() === column.toLowerCase())) {
    await queryInterface.addColumn(table, column, definition);
  }
};

const removeColumnIfPresent = async (queryInterface, table, column) => {
  const columns = await queryInterface.describeTable(table);
  if (Object.keys(columns).some((name) => name.toLowerCase() === column.toLowerCase())) {
    await queryInterface.removeColumn(table, column);
  }
};

const addBatchTarget = async (queryInterface, table, Sequelize) => {
  const columns = await queryInterface.describeTable(table);
  if (!Object.keys(columns).some((name) => name.toLowerCase() === 'batchid')) {
    await queryInterface.addColumn(table, 'batchId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
  }
  const constraintName = `${table}_batch_id_product_batches_fk`;
  const constraints = await queryInterface.getForeignKeyReferencesForTable(table);
  if (!constraints.some((constraint) => constraint.constraintName === constraintName)) {
    await queryInterface.addConstraint(table, {
      fields: ['batchId'],
      type: 'foreign key',
      name: constraintName,
      references: { table: 'product_batches', field: 'id' },
      onUpdate: 'CASCADE',
      onDelete: 'RESTRICT',
    });
  }
};

const removeBatchTarget = async (queryInterface, table) => {
  const constraintName = `${table}_batch_id_product_batches_fk`;
  const constraints = await queryInterface.getForeignKeyReferencesForTable(table);
  if (constraints.some((constraint) => constraint.constraintName === constraintName)) {
    await queryInterface.removeConstraint(table, constraintName);
  }
  await removeColumnIfPresent(queryInterface, table, 'batchId');
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await tableNames(queryInterface);

    if (tables.has('promotional_offers') && tables.has('product_batches')) {
      await addBatchTarget(queryInterface, 'promotional_offers', Sequelize);
    }
    if (tables.has('campaign_products') && tables.has('product_batches')) {
      await addBatchTarget(queryInterface, 'campaign_products', Sequelize);
    }
    if (tables.has('sales_items')) {
      await addColumnIfMissing(queryInterface, 'sales_items', 'promotionBatchId', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
      await addColumnIfMissing(queryInterface, 'sales_items', 'promotionBatchNo', {
        type: Sequelize.STRING(255),
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const tables = await tableNames(queryInterface);
    if (tables.has('sales_items')) {
      await removeColumnIfPresent(queryInterface, 'sales_items', 'promotionBatchNo');
      await removeColumnIfPresent(queryInterface, 'sales_items', 'promotionBatchId');
    }
    if (tables.has('campaign_products')) {
      await removeBatchTarget(queryInterface, 'campaign_products');
    }
    if (tables.has('promotional_offers')) {
      await removeBatchTarget(queryInterface, 'promotional_offers');
    }
  },
};
