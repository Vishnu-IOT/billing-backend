const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const ProductionRecipeItem = sequelize.define(
  'ProductionRecipeItem',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    recipeId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    quantityPerYield: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
    },
    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },
    itemOrder: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
  },
  {
    tableName: 'production_recipe_items',
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['recipeId', 'productId'],
      },
    ],
  }
);

module.exports = ProductionRecipeItem;
