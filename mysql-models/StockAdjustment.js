const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const StockAdjustment = sequelize.define(
  'StockAdjustment',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    warehouseId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    adjustmentType: {
      type: DataTypes.ENUM('ADD', 'REMOVE', 'CORRECTION'),
      allowNull: false,
      defaultValue: 'CORRECTION',
    },
    quantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    reason: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    date: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    companyId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: 'stock_adjustments',
    timestamps: true,
  }
);

module.exports = StockAdjustment;
