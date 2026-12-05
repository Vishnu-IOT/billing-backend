const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const CompanyProductInventory = sequelize.define(
  'CompanyProductInventory',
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
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    inventoryType: {
      type: DataTypes.ENUM('MERCHANDISE', 'RAW_MATERIAL', 'FINISHED_GOOD'),
      allowNull: false,
      defaultValue: 'MERCHANDISE',
    },
    allowDirectSale: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: 'company_product_inventory',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['companyId', 'productId'],
      },
    ],
  }
);

module.exports = CompanyProductInventory;
