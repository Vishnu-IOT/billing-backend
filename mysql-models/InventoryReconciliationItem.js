const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const InventoryReconciliationItem = sequelize.define(
  'InventoryReconciliationItem',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    reconciliationCaseId: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    legacyCompanyId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    legacyAvailableQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    legacyQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
  },
  {
    tableName: 'inventory_reconciliation_items',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['reconciliationCaseId', 'productBatchId'],
      },
    ],
  }
);

module.exports = InventoryReconciliationItem;
