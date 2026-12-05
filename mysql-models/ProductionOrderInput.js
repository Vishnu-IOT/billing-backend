const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductionOrderInput = sequelize.define(
  'ProductionOrderInput',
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
    plannedQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    consumedQuantity: {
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
    tableName: 'production_order_inputs',
    timestamps: true,
  }
);

module.exports = ProductionOrderInput;
