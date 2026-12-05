const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const WarehouseStockBalance = sequelize.define(
  'WarehouseStockBalance',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    companyId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    warehouseId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    stockKey: {
      type: DataTypes.STRING(80),
      allowNull: false,
    },
    availableQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
    },
    reservedQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
    },
    damagedQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
    },
    expiredQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },
  },
  {
    tableName: 'warehouse_stock_balances',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['companyId', 'warehouseId', 'productId', 'stockKey'],
      },
    ],
  }
);

module.exports = WarehouseStockBalance;
