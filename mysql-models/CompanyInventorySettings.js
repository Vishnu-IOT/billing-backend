const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const CompanyInventorySettings = sequelize.define(
  'CompanyInventorySettings',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    companyId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    warehouseStockEnabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    reconciledAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    reconciledBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: 'company_inventory_settings',
    timestamps: true,
  }
);

module.exports = CompanyInventorySettings;
