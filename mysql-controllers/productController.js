const Product = require('../mysql-models/Product');
const sequelize = require('../config/sqldb');
const StockMovement = require('../mysql-models/StockMovement');
const SalesItem = require('../mysql-models/Sales-Items');
const PurchaseItem = require('../mysql-models/Purchase-Items');
const Purchase = require('../mysql-models/PurchaseBill');
const ProductBatch = require('../mysql-models/ProductBatch');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');
const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');
const Warehouse = require('../mysql-models/Warehouse');
const ProductVariant = require('../mysql-models/ProductVariant');
const { validationResult } = require('express-validator');
const { Op } = require('sequelize');
const {
  productWithMargin,
  resolveProductPricing,
} = require('../utils/productMargin');
const {
  resolveProductUnitConfig,
  normalizeStockQuantity,
  normalizeProductQuantity,
} = require('../utils/productQuantity');
const { receivePurchaseBatch } = require('../utils/inventoryBatches');
const { adjustWarehouseBatchStock } = require('../utils/warehouseInventory');
const { getLatestBatchPriceHistory } = require('../utils/batchPriceHistory');
const {
  findAvailableProductBarcode,
  getProductBarcodeFields,
} = require('../utils/productBarcode');

const isStaffRequest = (req) => req.authRole?.systemKey === 'STAFF';
const productErrorStatus = (error, fallback) =>
  error.status ||
  (error.name === 'SequelizeUniqueConstraintError' ? 409 : fallback);

const resolveInventoryCompanyId = (req) => {
  const authenticatedCompanyId = Number(
    req.user?.companyId ?? req.loyaltyUser?.companyId
  );
  const submittedCompanyId = Number(req.body?.companyId);
  if (
    Number.isInteger(authenticatedCompanyId) &&
    authenticatedCompanyId > 0 &&
    Number.isInteger(submittedCompanyId) &&
    submittedCompanyId > 0 &&
    authenticatedCompanyId !== submittedCompanyId &&
    !req.isSystemAdministrator
  ) {
    throw Object.assign(new Error('Cannot change stock for another company'), { status: 403 });
  }
  const companyId =
    Number.isInteger(authenticatedCompanyId) && authenticatedCompanyId > 0
      ? authenticatedCompanyId
      : submittedCompanyId;
  return Number.isInteger(companyId) && companyId > 0 ? companyId : null;
};

const isWarehouseStockEnabled = async (companyId, transaction) => {
  if (!companyId) return false;
  const settings = await CompanyInventorySettings.findOne({
    where: { companyId },
    transaction,
  });
  return Boolean(settings?.warehouseStockEnabled);
};

const resolveActiveWarehouse = async (req, companyId, transaction) => {
  const requestedWarehouseId = Number(req.body?.warehouseId);
  const warehouse = await Warehouse.findOne({
    where: {
      ...(Number.isInteger(requestedWarehouseId) && requestedWarehouseId > 0
        ? { id: requestedWarehouseId }
        : {}),
      companyId,
      isActive: true,
    },
    order: [['isDefault', 'DESC'], ['id', 'ASC']],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!warehouse) {
    throw Object.assign(
      new Error('Select an active warehouse belonging to this company'),
      { status: 400 }
    );
  }
  return warehouse;
};

const productForRequest = (req, product) => {
  const data = productWithMargin(product);
  delete data.barcodeUniqueValue;
  if (isStaffRequest(req)) {
    for (const field of [
      'purchasePrice',
      'purchasePriceType',
      'unbatchedAverageCost',
      'profitMargin',
      'purchaseBasePrice',
      'purchaseGSTAmount',
      'profitAmount',
      'calculatedProfit',
    ]) {
      delete data[field];
    }
  }
  return data;
};

const batchForRequest = (req, batch) => {
  const data = typeof batch.toJSON === 'function' ? batch.toJSON() : { ...batch };
  if (isStaffRequest(req)) {
    delete data.purchasePrice;
    delete data.inventoryUnitCost;
  }
  return data;
};

const assertUnitTypeCanChange = async (product, unitConfig) => {
  if (unitConfig.unitType === product.unitType) {
    return;
  }

  const historyCounts = await Promise.all([
    SalesItem.count({ where: { productId: product.id } }),
    PurchaseItem.count({ where: { productId: product.id } }),
  ]);
  if (
    Number(product.stockQuantity || 0) !== 0 ||
    historyCounts.some((count) => count > 0)
  ) {
    throw new Error(
      'Product unit type cannot change after stock or sales/purchase history exists; create a new product for the other unit type'
    );
  }
};

// @desc    Get all products
// @route   GET /api/products
// @access  Public
const getProducts = async (req, res) => {
  try {
    const products = await Product.findAll();
    const companyId = Number(req.user?.companyId ?? req.loyaltyUser?.companyId);
    const inventorySettings = Number.isInteger(companyId) && companyId > 0
      ? await CompanyProductInventory.findAll({ where: { companyId } })
      : [];
    const batchTotals = new Map();
    if (Number.isInteger(companyId) && companyId > 0 && products.length > 0) {
      const batches = await ProductBatch.findAll({
        where: {
          companyId,
          productId: { [Op.in]: products.map((product) => Number(product.id)) },
          reconciliationStatus: { [Op.ne]: 'ARCHIVED' },
          availableQuantity: { [Op.gt]: 0 },
        },
        attributes: ['productId', 'availableQuantity'],
      });
      batches.forEach((batch) => {
        const productId = Number(batch.productId);
        batchTotals.set(
          productId,
          Number(batchTotals.get(productId) || 0) + Number(batch.availableQuantity || 0),
        );
      });
    }
    const settingByProductId = new Map(
      inventorySettings.map((setting) => [Number(setting.productId), setting])
    );

    return res.status(200).json(products.map((product) => {
      const setting = settingByProductId.get(Number(product.id));
      const stockQuantity = Math.max(
        Number(product.stockQuantity || 0),
        Number(batchTotals.get(Number(product.id)) || 0),
      );
      return {
        ...productForRequest(req, product),
        stockQuantity,
        inventoryType: setting?.inventoryType || 'MERCHANDISE',
        inventoryActive: setting ? Boolean(setting.isActive) : true,
        allowDirectSale: setting ? Boolean(setting.allowDirectSale) : true,
      };
    }));
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// @desc    Get single product
// @route   GET /api/products/:id
// @access  Public
const getProductById = async (req, res) => {
  try {
    const product = await Product.findByPk(req.params.id);

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    return res.status(200).json(productForRequest(req, product));
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

const lookupProductByBarcode = async (req, res) => {
  try {
    const barcode = String(req.query.barcode || '').trim();
    const companyId = Number(req.loyaltyUser?.companyId);
    if (!barcode || barcode.length > 255) {
      return res.status(400).json({
        success: false,
        message: 'A valid barcode is required',
      });
    }
    if (!Number.isInteger(companyId) || companyId <= 0) {
      return res.status(400).json({
        success: false,
        message: 'A company context is required for barcode lookup',
      });
    }

    const [products, variants] = await Promise.all([
      Product.findAll({ where: { barcode } }),
      ProductVariant.findAll({ where: { barcode } }),
    ]);
    const productIds = [
      ...new Set([
        ...products.map((product) => Number(product.id)),
        ...variants.map((variant) => Number(variant.productId)),
      ]),
    ];
    if (productIds.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No product was found for this barcode',
      });
    }

    const matches = [
      ...products
        .map((product) => ({ productId: Number(product.id), variant: null })),
      ...variants
        .map((variant) => ({
          productId: Number(variant.productId),
          variant,
        })),
    ];

    if (matches.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No product was found for this barcode',
      });
    }
    if (matches.length > 1) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_BARCODE',
        message: 'This barcode is assigned to multiple product records',
      });
    }

    const match = matches[0];
    const product = await Product.findByPk(match.productId);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'The product assigned to this barcode is unavailable',
      });
    }
    const batches = await ProductBatch.findAll({
      where: { productId: product.id, companyId },
      attributes: [
        'id',
        'batchNumber',
        'mfgDate',
        'expiryDate',
        'availableQuantity',
        'mrp',
        'salePrice',
        'purchasePrice',
      ],
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
    });

    return res.status(200).json({
      success: true,
      data: {
        product: productForRequest(req, product),
        matchedBarcode: barcode,
        variant: match.variant
          ? {
              id: match.variant.id,
              sku: match.variant.sku,
              variantName: match.variant.variantName,
              attributes: match.variant.attributes,
              price: match.variant.price,
              barcode: match.variant.barcode,
            }
          : null,
        batches: batches.map((batch) => batchForRequest(req, batch)),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// @desc    Create new product
// @route   POST /api/products
// @access  Public
const createProduct = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const {
      name,
      HSNCode,
      MRP,
      stockQuantity,
      discount,
      unit,
      barcode,
      categoryId,
      sku,
      batchNo,
      serialNo,
      expiryDate,
      minStockLevel,
      reorderLevel,
      minOrderQuantity,
      brandId,
    } = req.body;

    const unitConfig = resolveProductUnitConfig(req.body);
    const normalizedStock = normalizeStockQuantity(
      stockQuantity ?? 0,
      req.body.stockUnit,
      unitConfig
    );
    const companyId = resolveInventoryCompanyId(req);
    const warehouseStockEnabled = await isWarehouseStockEnabled(companyId, transaction);
    const warehouse = warehouseStockEnabled
      ? await resolveActiveWarehouse(req, companyId, transaction)
      : null;
    const pricing = resolveProductPricing(req.body);
    const barcodeFields = await getProductBarcodeFields(Product, barcode, {
      ProductVariant,
      transaction,
    });
    const product = await Product.create({
      name,
      HSNCode: HSNCode?.trim() || null,
      MRP,
      taxRate: pricing.taxRate,
      salesPrice: pricing.sellingPrice,
      purchasePrice: pricing.purchasePrice,
      purchasePriceType: pricing.purchasePriceType,
      sellingPriceType: pricing.sellingPriceType,
      profitMargin: pricing.profitMargin,
      stockQuantity: normalizedStock,
      ...unitConfig,
      discount,
      unit,
      ...barcodeFields,
      categoryId: categoryId === '' || categoryId === undefined ? null : categoryId,
      sku,
      batchNo,
      serialNo,
      expiryDate: expiryDate || null,
      minStockLevel: minStockLevel || 5,
      reorderLevel: reorderLevel || 10,
      minOrderQuantity: minOrderQuantity || 1,
      brandId: brandId || null,
    }, { transaction });

    if (warehouseStockEnabled) {
      await CompanyProductInventory.create({
        companyId,
        productId: product.id,
        inventoryType: 'MERCHANDISE',
        allowDirectSale: true,
      }, { transaction });
    }

    if (normalizedStock > 0) {
      const batch = await receivePurchaseBatch({
        product,
        batchNumber: String(req.body.batchNumber || req.body.batchNo || `OPENING-${product.id}`),
        mfgDate: req.body.mfgDate,
        expiryDate: req.body.expiryDate,
        paidQuantity: normalizedStock,
        freeQuantity: 0,
        purchasePrice: pricing.purchasePrice,
        mrp: MRP,
        salePrice: pricing.sellingPrice,
        gstPercentage: pricing.taxRate,
        companyId,
        transaction,
      });
      if (warehouseStockEnabled) {
        await adjustWarehouseBatchStock({
          companyId,
          warehouseId: Number(warehouse.id),
          productId: product.id,
          productBatchId: batch.id,
          quantityDelta: normalizedStock,
          movementType: 'ADJUSTMENT',
          referenceType: 'ProductOpeningStock',
          referenceId: String(product.id),
          notes: `Opening stock batch ${batch.batchNumber}`,
          performedBy: req.user?.id,
          transaction,
        });
      } else {
        await StockMovement.create({
          companyId,
          warehouseId: req.body.warehouseId || 1,
          productId: product.id,
          batchId: batch.id,
          movementType: 'ADJUSTMENT',
          quantity: normalizedStock,
          quantityUnit: unitConfig.baseUnit,
          referenceType: 'ProductOpeningStock',
          referenceId: String(product.id),
          notes: `Opening stock batch ${batch.batchNumber}`,
          performedBy: req.body.userId || req.user?.id || null,
        }, { transaction });
      }
    }

    await transaction.commit();
    return res.status(201).json(productForRequest(req, product));
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(productErrorStatus(error, 400)).json({ message: error.message });
  }
};

// @desc    Update product
// @route   PUT /api/products/:id
// @access  Public
const updateProduct = async (req, res) => {
  if (req.body?.stockQuantity !== undefined) {
    return res.status(409).json({
      message: 'Stock is batch-managed; receive, adjust, or reconcile a product batch instead',
    });
  }
  const transaction = await sequelize.transaction();
  try {
    const product = await Product.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Product not found' });
    }

    const updates = { ...req.body };
    delete updates.barcodeUniqueValue;
    if (updates.categoryId === '') {
      updates.categoryId = null;
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'barcode')) {
      const requestedBarcode = String(req.body.barcode ?? '').trim() || null;
      const currentBarcode = String(product.barcode ?? '').trim() || null;
      if (requestedBarcode === currentBarcode) {
        delete updates.barcode;
      } else {
        Object.assign(
          updates,
          await getProductBarcodeFields(Product, req.body.barcode, {
            ProductVariant,
            transaction,
            excludeProductId: product.id,
          }),
        );
      }
    }
    delete updates.unbatchedAcquisitionCost;
    delete updates.unbatchedAverageCost;
    delete updates.stockUnit;
    delete updates.stockQuantity;
    [
      'sellingPrice',
      'profitMargin',
      'calculatedProfit',
      'profit',
      'profitAmount',
      'gstRate',
      'purchaseBasePrice',
      'purchaseGSTAmount',
      'sellingBasePrice',
      'sellingGSTAmount',
    ].forEach((field) => delete updates[field]);

    const unitConfig = resolveProductUnitConfig(req.body, product);
    await assertUnitTypeCanChange(product, unitConfig);
    Object.assign(updates, unitConfig);
    const pricing = resolveProductPricing(req.body, product, { required: false });
    if (pricing) {
      Object.assign(updates, {
        purchasePrice: pricing.purchasePrice,
        salesPrice: pricing.sellingPrice,
        purchasePriceType: pricing.purchasePriceType,
        sellingPriceType: pricing.sellingPriceType,
        taxRate: pricing.taxRate,
        profitMargin: pricing.profitMargin,
      });
    }

    updates.expiryDate = req.body.expiryDate || null;

    await product.update(updates, { transaction });
    await transaction.commit();

    const updatedProduct = await Product.findByPk(req.params.id);

    return res.status(200).json(productForRequest(req, updatedProduct));
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(productErrorStatus(error, 400)).json({ message: error.message });
  }
};

const ensureProductBarcode = async (req, res) => {
  const companyId = Number(req.loyaltyUser?.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    return res.status(403).json({
      success: false,
      message: 'A valid authenticated company is required to generate a barcode',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    const product = await Product.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!product) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Product not found',
      });
    }

    const savedBarcode = String(product.barcode ?? '').trim();
    if (savedBarcode) {
      await transaction.commit();
      return res.status(200).json(productForRequest(req, product));
    }

    const barcode = await findAvailableProductBarcode({
      Product,
      ProductVariant,
      transaction,
    });
    await product.update(
      { barcode, barcodeUniqueValue: barcode },
      { transaction },
    );
    await transaction.commit();

    return res.status(200).json(productForRequest(req, product));
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(productErrorStatus(error, 500)).json({
      success: false,
      message: error.message || 'Failed to generate a product barcode',
    });
  }
};

const generateProductBarcodeCandidate = async (req, res) => {
  const companyId = Number(req.loyaltyUser?.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    return res.status(403).json({
      success: false,
      message: 'A valid authenticated company is required to generate a barcode',
    });
  }

  try {
    const barcode = await findAvailableProductBarcode({
      Product,
      ProductVariant,
    });
    return res.status(200).json({
      success: true,
      data: { barcode },
    });
  } catch (error) {
    return res.status(productErrorStatus(error, 500)).json({
      success: false,
      message: error.message || 'Failed to generate a product barcode',
    });
  }
};

// @desc    Bulk update product details and pricing
// @route   PUT /api/products/:id
// @access  Public
const updateStockBulk = async (req, res) => {
  const items = req.body;
  if (!Array.isArray(items)) {
    return res.status(400).json({ message: 'Invalid data format' });
  }
  if (items.some((item) => !item || typeof item !== 'object')) {
    return res.status(400).json({ message: 'Invalid product update item' });
  }
  if (items.some((item) => item.stockQuantity !== undefined)) {
    return res.status(409).json({
      message: 'Stock is batch-managed; receive, adjust, or reconcile a product batch instead',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    for (const item of items) {
      if (!item.id) {
        throw new Error('Missing item Id');
      }

      const product = await Product.findByPk(item.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!product) throw new Error(`Product not found: ${item.id}`);
      const unitConfig = resolveProductUnitConfig(item, product);
      await assertUnitTypeCanChange(product, unitConfig);
      const updates = { ...unitConfig };
      if (item.discount !== undefined) {
        const discount = Number(item.discount);
        if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
          throw new Error('Discount must be between 0 and 100');
        }
        updates.discount = discount;
      }
      if (
        item.salesPrice !== undefined ||
        item.sellingPrice !== undefined ||
        item.purchasePrice !== undefined ||
        item.purchasePriceType !== undefined ||
        item.sellingPriceType !== undefined ||
        item.taxRate !== undefined
      ) {
        const pricing = resolveProductPricing(
          item,
          product,
          { required: false }
        );
        Object.assign(updates, {
          purchasePrice: pricing.purchasePrice,
          salesPrice: pricing.sellingPrice,
          purchasePriceType: pricing.purchasePriceType,
          sellingPriceType: pricing.sellingPriceType,
          taxRate: pricing.taxRate,
          profitMargin: pricing.profitMargin,
        });
      }
      await product.update(updates, { transaction });
    }

    await transaction.commit();

    // ✅ Fetch updated products (optional)
    const ids = items.map((i) => i.id);

    const updatedProducts = await Product.findAll({
      where: { id: ids },
    });

    return res.status(200).json({
      message: 'Products updated successfully',
      data: updatedProducts.map((product) => productForRequest(req, product)),
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(productErrorStatus(error, 400)).json({ message: error.message });
  }
};

// @desc    Delete product
// @route   DELETE /api/products/:id
// @access  Public
const deleteProduct = async (req, res) => {
  try {
    if (await isWarehouseStockEnabled(resolveInventoryCompanyId(req))) {
      return res.status(409).json({
        message: 'Products cannot be deleted while warehouse stock is enabled; retain the product and its inventory history',
      });
    }
    const product = await Product.findByPk(req.params.id);

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    await Product.destroy({
      where: { id: req.params.id },
    });

    return res.status(200).json({
      id: req.params.id,
      message: 'Product deleted',
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// @desc    Get product batches
const getProductBatches = async (req, res) => {
  try {
    const { productId } = req.params;
    const companyId = Number(req.loyaltyUser?.companyId);
    if (!Number.isInteger(companyId) || companyId <= 0) {
      return res.status(403).json({
        message: 'A valid authenticated company is required to view product batches',
      });
    }
    const where = { productId, companyId };
    if (String(req.query.historyOnly).toLowerCase() === 'true') {
      const batches = await ProductBatch.findAll({
        where,
        attributes: [
          'id',
          'batchNumber',
          'createdAt',
          'mrp',
          'salePrice',
          'purchasePrice',
        ],
        include: [
          {
            model: PurchaseItem,
            attributes: ['id', 'purchaseId'],
            required: false,
            include: [
              {
                model: Purchase,
                attributes: ['purchaseDate'],
                where: { companyId },
                required: false,
              },
            ],
          },
        ],
      });
      const history = getLatestBatchPriceHistory(batches);
      if (isStaffRequest(req)) {
        history.forEach((batch) => {
          delete batch.purchasePrice;
        });
      }
      return res.status(200).json(history);
    }
    if (String(req.query.availableOnly).toLowerCase() === 'true') {
      where.reconciliationStatus = { [Op.ne]: 'ARCHIVED' };
      const includeBatchId = Number(req.query.includeBatchId);
      where[Op.or] = [
        { availableQuantity: { [Op.gt]: 0 } },
        ...(Number.isInteger(includeBatchId) && includeBatchId > 0
          ? [{ id: includeBatchId }]
          : []),
      ];
    }
    const batches = await ProductBatch.findAll({
      where,
      order: [['createdAt', 'DESC']],
    });
    return res.status(200).json(batches.map((batch) => batchForRequest(req, batch)));
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// @desc    Add product batch
const addProductBatch = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { productId } = req.params;
    const {
      batchNumber,
      mfgDate,
      expiryDate,
      mrp,
      MRP,
      salePrice,
      purchasePrice,
      gstPercentage,
      userId,
      quantityUnit,
    } = req.body;
    const product = await Product.findByPk(productId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Product not found' });
    }
    const companyId = resolveInventoryCompanyId(req);
    const warehouseStockEnabled = await isWarehouseStockEnabled(companyId, transaction);
    const warehouse = warehouseStockEnabled
      ? await resolveActiveWarehouse(req, companyId, transaction)
      : null;
    if (warehouseStockEnabled) {
      const companyProduct = await CompanyProductInventory.findOne({
        where: { companyId, productId: product.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!companyProduct) {
        throw Object.assign(
          new Error('Reconcile this product for the company before receiving more stock'),
          { status: 409 }
        );
      }
    }
    if (!String(batchNumber || '').trim()) {
      await transaction.rollback();
      return res.status(400).json({ message: 'batchNumber is required' });
    }

    const unit = quantityUnit || product.baseUnit;
    const paid = normalizeProductQuantity({
      quantity: req.body.paidQuantity ?? req.body.quantity,
      quantityUnit: unit,
    }, product);
    const freeQuantity = normalizeProductQuantity({
      quantity: req.body.freeQuantity ?? 0,
      quantityUnit: unit,
    }, product, { allowZero: true }).quantity;
    const batch = await receivePurchaseBatch({
      product,
      batchNumber: String(batchNumber).trim(),
      mfgDate,
      expiryDate,
      paidQuantity: paid.quantity,
      freeQuantity,
      purchasePrice: purchasePrice ?? product.purchasePrice,
      mrp: mrp ?? MRP ?? product.MRP,
      salePrice: salePrice ?? product.salesPrice,
      gstPercentage: gstPercentage ?? product.taxRate,
      companyId: companyId ?? null,
      transaction,
    });
    const receivedQuantity = paid.quantity + freeQuantity;
    if (warehouseStockEnabled) {
      await adjustWarehouseBatchStock({
        companyId,
        warehouseId: Number(warehouse.id),
        productId: product.id,
        productBatchId: batch.id,
        quantityDelta: receivedQuantity,
        movementType: 'PURCHASE',
        referenceType: 'ProductBatch',
        referenceId: String(batch.id),
        notes: `Batch receipt ${batch.batchNumber}`,
        performedBy: req.user?.id,
        transaction,
      });
    } else {
      await product.increment('stockQuantity', {
        by: receivedQuantity,
        transaction,
      });
      await StockMovement.create({
        companyId,
        warehouseId: req.body.warehouseId || 1,
        productId: product.id,
        batchId: batch.id,
        movementType: 'PURCHASE',
        quantity: receivedQuantity,
        quantityUnit: paid.quantityUnit,
        referenceType: 'ProductBatch',
        referenceId: String(batch.id),
        notes: `Batch receipt ${batch.batchNumber}`,
        performedBy: userId || req.user?.id || null,
      }, { transaction });
    }

    await transaction.commit();
    return res.status(201).json(batch);
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(productErrorStatus(
      error,
      error.code === 'INVALID_PRODUCT_QUANTITY' ? 400 : 500
    ))
      .json({ message: error.message });
  }
};

// @desc    Update product batch
const updateProductBatch = async (req, res) => {
  try {
    const { productId, batchId } = req.params;
    const companyId = resolveInventoryCompanyId(req);
    const warehouseStockEnabled = await isWarehouseStockEnabled(companyId);
    const batch = await ProductBatch.findOne({
      where: {
        id: batchId,
        productId,
        ...(warehouseStockEnabled ? { companyId } : {}),
      },
    });

    if (!batch) {
      return res.status(404).json({ message: 'Batch not found' });
    }
    if (
      [
        'quantity',
        'availableQuantity',
        'totalReceivedQuantity',
        'freeQuantity',
      ].some((field) => Object.prototype.hasOwnProperty.call(req.body, field))
    ) {
      return res.status(409).json({
        message: 'Use a warehouse stock adjustment to change batch quantities',
      });
    }

    const updates = warehouseStockEnabled
      ? Object.fromEntries(
          Object.entries(req.body).filter(([field]) =>
            [
              'batchNumber',
              'mfgDate',
              'expiryDate',
              'mrp',
              'salePrice',
              'purchasePrice',
              'gstPercentage',
              'discount',
            ].includes(field)
          )
        )
      : req.body;
    await batch.update(updates);
    return res.status(200).json(batch);
  } catch (error) {
    return res.status(productErrorStatus(error, 500)).json({ message: error.message });
  }
};

// @desc    Delete product batch
const deleteProductBatch = async (req, res) => {
  try {
    const { productId, batchId } = req.params;
    const companyId = resolveInventoryCompanyId(req);
    if (await isWarehouseStockEnabled(companyId)) {
      return res.status(409).json({
        message: 'Batches cannot be deleted while warehouse stock is enabled; preserve the batch for inventory and movement history',
      });
    }
    const batch = await ProductBatch.findOne({
      where: {
        id: batchId,
        productId,
        ...(companyId ? { companyId } : {}),
      },
    });

    if (!batch) {
      return res.status(404).json({ message: 'Batch not found' });
    }

    await batch.destroy();
    return res.status(200).json({ message: 'Batch deleted successfully' });
  } catch (error) {
    return res.status(productErrorStatus(error, 500)).json({ message: error.message });
  }
};

module.exports = {
  getProducts,
  getProductById,
  lookupProductByBarcode,
  ensureProductBarcode,
  generateProductBarcodeCandidate,
  createProduct,
  updateProduct,
  deleteProduct,
  updateStockBulk,
  getProductBatches,
  addProductBatch,
  updateProductBatch,
  deleteProductBatch,
};
