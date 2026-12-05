const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const InventoryReconciliationCase = sequelize.define(
  'InventoryReconciliationCase',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    snapshotKey: {
      type: DataTypes.STRING(80),
      allowNull: false,
    },
    companyId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    legacyAggregateQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    legacyBatchQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    legacyUnbatchedQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    legacyBatchExcessQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM('PENDING', 'RESOLVED', 'IGNORED'),
      allowNull: false,
      defaultValue: 'PENDING',
    },
    resolutionNotes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    resolvedBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    resolvedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: 'inventory_reconciliation_cases',
    timestamps: true,
  }
);

module.exports = InventoryReconciliationCase;
