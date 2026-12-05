const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductionOrderOutput = sequelize.define(
  'ProductionOrderOutput',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    productionOrderId: {
      type: DataTypes.BIGINT,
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
    quantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },
  },
  {
    tableName: 'production_order_outputs',
    timestamps: true,
  }
);

module.exports = ProductionOrderOutput;
