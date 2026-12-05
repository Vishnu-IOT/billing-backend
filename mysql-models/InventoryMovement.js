'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const InventoryMovement = sequelize.define(
  'InventoryMovement',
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
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    movementType: {
      type: DataTypes.ENUM(
        'PURCHASE_RECEIPT',
        'PACKING_CONSUMPTION',
        'PACKING_OUTPUT',
        'SALE',
        'PURCHASE_RETURN',
        'SALES_RETURN',
        'ADJUSTMENT',
        'OPENING_BALANCE',
        'REVERSAL'
      ),
      allowNull: false,
    },
    quantityDelta: {
      type: DataTypes.DECIMAL(15, 6),
      allowNull: false,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
    },
    referenceType: {
      type: DataTypes.STRING(40),
      allowNull: false,
    },
    referenceId: {
      type: DataTypes.STRING(80),
      allowNull: false,
    },
    referenceLineId: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },
    idempotencyKey: {
      type: DataTypes.STRING(120),
      allowNull: false,
      unique: true,
    },
    reversalOfMovementId: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },
    reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    performedBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: 'inventory_movements',
    timestamps: true,
    updatedAt: false,
    indexes: [
      { fields: ['companyId', 'productId', 'createdAt', 'id'] },
      { fields: ['productBatchId', 'createdAt', 'id'] },
      { fields: ['referenceType', 'referenceId'] },
    ],
  }
);

module.exports = InventoryMovement;
