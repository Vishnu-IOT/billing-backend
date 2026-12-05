'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const PackingOrder = sequelize.define(
  'PackingOrder',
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
    packingNumber: {
      type: DataTypes.STRING(60),
      allowNull: false,
    },
    idempotencyKey: {
      type: DataTypes.STRING(120),
      allowNull: false,
      unique: true,
    },
    sourceProductBatchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM('COMPLETED', 'CANCELLED'),
      allowNull: false,
      defaultValue: 'COMPLETED',
    },
    productionDate: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    wastageQuantity: {
      type: DataTypes.DECIMAL(15, 6),
      allowNull: false,
      defaultValue: 0,
    },
    consumedQuantity: {
      type: DataTypes.DECIMAL(15, 6),
      allowNull: false,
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
      allowNull: false,
    },
  },
  {
    tableName: 'packing_orders',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['companyId', 'packingNumber'],
      },
      {
        fields: ['companyId', 'productionDate'],
      },
    ],
  }
);

module.exports = PackingOrder;
