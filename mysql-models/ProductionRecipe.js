const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductionRecipe = sequelize.define(
  'ProductionRecipe',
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
    name: {
      type: DataTypes.STRING(160),
      allowNull: false,
    },
    finishedProductId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    yieldQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    yieldUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },
    version: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },
    status: {
      type: DataTypes.ENUM('DRAFT', 'ACTIVE', 'ARCHIVED'),
      allowNull: false,
      defaultValue: 'DRAFT',
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    tableName: 'production_recipes',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['companyId', 'name', 'version'],
      },
    ],
  }
);

module.exports = ProductionRecipe;
