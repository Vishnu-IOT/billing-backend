const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductionOrder = sequelize.define(
  'ProductionOrder',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    orderNumber: {
      type: DataTypes.STRING(60),
      allowNull: false,
      unique: true,
    },
    companyId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    warehouseId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    recipeId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM('DRAFT', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'),
      allowNull: false,
      defaultValue: 'DRAFT',
    },
    plannedQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    actualQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: true,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },
    productionDate: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    createdBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    completedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: 'production_orders',
    timestamps: true,
    indexes: [
      { fields: ['companyId', 'status'] },
      { fields: ['companyId', 'warehouseId'] },
    ],
  }
);

module.exports = ProductionOrder;
