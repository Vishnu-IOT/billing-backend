'use strict';

const getTables = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

const addColumnsIfMissing = async (queryInterface, Sequelize, table) => {
  const columns = await queryInterface.describeTable(table);
  const definitions = {
    grossReturnedAmount: {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true,
    },
    returnCreditRestoredAmount: {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true,
    },
    loyaltyRedemptionRestoredAmount: {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true,
    },
    loyaltyPointsRestored: {
      type: Sequelize.INTEGER,
      allowNull: true,
    },
  };
  for (const [column, definition] of Object.entries(definitions)) {
    if (!Object.keys(columns).some((name) => name.toLowerCase() === column.toLowerCase())) {
      await queryInterface.addColumn(table, column, definition);
    }
  }
};

const removeColumnsIfPresent = async (queryInterface, table) => {
  const columns = await queryInterface.describeTable(table);
  for (const column of [
    'loyaltyPointsRestored',
    'loyaltyRedemptionRestoredAmount',
    'returnCreditRestoredAmount',
    'grossReturnedAmount',
  ]) {
    if (Object.keys(columns).some((name) => name.toLowerCase() === column.toLowerCase())) {
      await queryInterface.removeColumn(table, column);
    }
  }
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await getTables(queryInterface);
    for (const table of ['sales_returns', 'quick_sale_returns']) {
      if (tables.has(table)) {
        await addColumnsIfMissing(queryInterface, Sequelize, table);
      }
    }
  },

  async down(queryInterface) {
    const tables = await getTables(queryInterface);
    for (const table of ['quick_sale_returns', 'sales_returns']) {
      if (tables.has(table)) {
        await removeColumnsIfPresent(queryInterface, table);
      }
    }
  },
};
