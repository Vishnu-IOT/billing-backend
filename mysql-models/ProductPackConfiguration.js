'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductPackConfiguration = sequelize.define(
  'ProductPackConfiguration',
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
    rawMaterialProductId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    finishedProductId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    rawQuantityPerPack: {
      type: DataTypes.DECIMAL(15, 6),
      allowNull: false,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: 'product_pack_configurations',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['companyId', 'finishedProductId'],
      },
      {
        fields: ['companyId', 'rawMaterialProductId', 'isActive'],
      },
    ],
  }
);

module.exports = ProductPackConfiguration;
