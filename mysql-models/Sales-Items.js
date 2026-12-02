const { DataTypes } = require('sequelize');
const sequelize = require('../config/sqldb');

const SalesItem = sequelize.define(
  'SalesItem',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    saleId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'sales',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },

    cartOrder: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'products',
        key: 'id',
      },
    },

    productName: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },

    quantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      get() {
        const value = this.getDataValue('quantity');
        return value === null || value === undefined ? value : Number(value);
      },
    },

    paidQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: true,
      defaultValue: null,
      get() {
        const value = this.getDataValue('paidQuantity');
        return value === null || value === undefined ? this.quantity : Number(value);
      },
    },

    freeQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
      get() {
        const value = this.getDataValue('freeQuantity');
        return value === null || value === undefined ? 0 : Number(value);
      },
    },

    totalQuantity: {
      type: DataTypes.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
      get() {
        const value = this.getDataValue('totalQuantity');
        return value === null || value === undefined ? (Number(this.quantity || 0) + Number(this.freeQuantity || 0)) : Number(value);
      },
    },

    offerId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: {
        model: 'promotional_offers',
        key: 'id',
      },
    },

    offerName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    productBatchId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: {
        model: 'product_batches',
        key: 'id',
      },
    },

    promotionBatchId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    promotionBatchNo: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    purchaseCost: {
      type: DataTypes.DECIMAL(12, 4),
      allowNull: true,
    },

    promotionSource: {
      type: DataTypes.ENUM('REGULAR', 'CAMPAIGN'),
      allowNull: true,
    },

    promotionId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    promoApplicationId: {
      type: DataTypes.STRING(36),
      allowNull: true,
    },

    itemRole: {
      type: DataTypes.ENUM('QUALIFYING', 'GIFT'),
      allowNull: false,
      defaultValue: 'QUALIFYING',
    },

    quantityUnit: {
      type: DataTypes.ENUM('PCS', 'KG'),
      allowNull: false,
      defaultValue: 'PCS',
    },

    price: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
    },

    mrp: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
    },

    priceType: {
      type: DataTypes.ENUM('WITH_GST', 'WITHOUT_GST'),
      allowNull: true,
    },

    discountPercentage: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0,
    },

    discountAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    },

    baseRate: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
    },

    taxPercentage: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },

    taxAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    },

    cgstAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },

    sgstAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },

    igstAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },

    cessAmount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
    },

    netRate: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    },

    sku: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    batchNo: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    serialNo: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    expiryDate: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },

    hsncode: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
  },
  {
    tableName: 'sales_items',
    timestamps: true,
  }
);

module.exports = SalesItem;