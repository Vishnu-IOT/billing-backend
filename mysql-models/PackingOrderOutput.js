'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const PackingOrderOutput = sequelize.define(
  'PackingOrderOutput',
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    packingOrderId: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      unique: true,
    },
    quantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
    },
  },
  {
    tableName: 'packing_order_outputs',
    timestamps: true,
    indexes: [{ fields: ['packingOrderId', 'productId'] }],
  }
);

module.exports = PackingOrderOutput;
