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

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await tableNames(queryInterface);
    for (const table of ['promotional_offers', 'campaign_products']) {
      if (tables.has(table)) {
        await addColumnIfMissing(queryInterface, table, 'batchIds', {
          type: Sequelize.JSON,
          allowNull: true,
        });
      }
    }
  },

  async down(queryInterface) {
    const tables = await tableNames(queryInterface);
    for (const table of ['promotional_offers', 'campaign_products']) {
      if (tables.has(table)) {
        await removeColumnIfPresent(queryInterface, table, 'batchIds');
      }
    }
  },
};
