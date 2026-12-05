'use strict';

const crypto = require('node:crypto');
const { Op } = require('sequelize');
const sequelize = require('../config/sqldb');
const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');
const InventoryMovement = require('../mysql-models/InventoryMovement');
const PackingOrder = require('../mysql-models/PackingOrder');
const PackingOrderOutput = require('../mysql-models/PackingOrderOutput');
const Product = require('../mysql-models/Product');
const ProductBatch = require('../mysql-models/ProductBatch');
const ProductPackConfiguration = require('../mysql-models/ProductPackConfiguration');
const { getUnbatchedStockQuantity } = require('../utils/inventoryStock');
const { normalizeProductQuantity } = require('../utils/productQuantity');

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const positiveId = (value) => Number.isInteger(Number(value)) && Number(value) > 0;
const controllerError = (message, status = 400) => Object.assign(new Error(message), { status });
const getCompanyId = (req) => Number(req.user?.companyId);
const validDate = (value, label, fallback = null) => {
  if (value == null || value === '') {
    return fallback instanceof Date ? fallback.toISOString().slice(0, 10) : fallback;
  }
  const date = String(value).slice(0, 10);
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw controllerError(`${label} must be a valid YYYY-MM-DD date`);
  }
  return date;
};

const sendError = (res, error) => res.status(
  error.status || (error.code === 'INVALID_PRODUCT_QUANTITY' ? 400 : 500)
).json({ message: error.message });

const requireCompany = (req, res) => {
  const companyId = getCompanyId(req);
  if (!positiveId(companyId)) {
    res.status(401).json({ message: 'A valid authenticated company is required' });
    return null;
  }
  return companyId;
};

const ensureCompanyProduct = async ({
  companyId,
  productId,
  inventoryType,
  allowDirectSale,
  transaction,
}) => {
  const [inventory, created] = await CompanyProductInventory.findOrCreate({
    where: { companyId, productId },
    defaults: {
      companyId,
      productId,
      inventoryType,
      allowDirectSale,
      isActive: true,
    },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  if (!created) {
    await inventory.update(
      { inventoryType, allowDirectSale },
      { transaction }
    );
  }
  return inventory;
};

const getProductInventoryBatches = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(Number.parseInt(req.query.pageSize, 10) || 50, 1), 100);
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim().toUpperCase();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const brandId = req.query.brandId ? Number(req.query.brandId) : null;
    const expiryFrom = validDate(req.query.expiryFrom, 'Expiry start date');
    const expiryTo = validDate(req.query.expiryTo, 'Expiry end date');
    const availability = String(req.query.availability || '').trim().toUpperCase();
    if (status && !['PENDING', 'VERIFIED', 'ARCHIVED'].includes(status)) {
      throw controllerError('Batch status filter is invalid');
    }
    if (categoryId !== null && !positiveId(categoryId)) {
      throw controllerError('Product category filter is invalid');
    }
    if (brandId !== null && !positiveId(brandId)) {
      throw controllerError('Product brand filter is invalid');
    }
    if (expiryFrom && expiryTo && expiryFrom > expiryTo) {
      throw controllerError('Expiry start date must be on or before the end date');
    }
    if (availability && !['IN_STOCK', 'OUT_OF_STOCK'].includes(availability)) {
      throw controllerError('Batch availability filter is invalid');
    }
    const productId = req.query.productId ? Number(req.query.productId) : null;
    if (productId !== null && !positiveId(productId)) {
      throw controllerError('Product filter is invalid');
    }
    const productWhere = {};
    if (categoryId) productWhere.categoryId = categoryId;
    if (brandId) productWhere.brandId = brandId;
    const includeProduct = {
      model: Product,
      attributes: ['id', 'name', 'sku', 'baseUnit', 'categoryId', 'brandId'],
      where: productWhere,
      required: Boolean(search || categoryId || brandId),
    };
    const searchLike = `%${search}%`;
    const batchWhere = {
      companyId,
      ...(status ? { reconciliationStatus: status } : {}),
      ...(productId ? { productId } : {}),
      ...(expiryFrom || expiryTo
        ? {
          expiryDate: {
            ...(expiryFrom ? { [Op.gte]: expiryFrom } : {}),
            ...(expiryTo ? { [Op.lte]: expiryTo } : {}),
          },
        }
        : {}),
      ...(availability === 'IN_STOCK'
        ? { availableQuantity: { [Op.gt]: 0 } }
        : availability === 'OUT_OF_STOCK'
          ? { availableQuantity: { [Op.lte]: 0 } }
          : {}),
      ...(search
        ? {
          [Op.or]: [
            { batchNumber: { [Op.like]: searchLike } },
            { '$Product.name$': { [Op.like]: searchLike } },
            { '$Product.sku$': { [Op.like]: searchLike } },
          ],
        }
        : {}),
    };
    const result = await ProductBatch.findAndCountAll({
      where: batchWhere,
      include: [includeProduct],
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
      distinct: true,
    });
    return res.status(200).json({
      success: true,
      data: result.rows,
      pagination: { page, pageSize, total: result.count },
    });
  } catch (error) {
    return sendError(res, error);
  }
};

const getUnbatchedProductStock = async (product, transaction) => {
  const batchTotal = round3(Number(await ProductBatch.sum('availableQuantity', {
    where: { productId: product.id, reconciliationStatus: 'VERIFIED' },
    transaction,
  })) || 0);
  return getUnbatchedStockQuantity(product.stockQuantity, batchTotal);
};

const refreshProductStockProjection = async (productId, transaction, unbatchedStock) => {
  const batchTotal = round3(Number(await ProductBatch.sum('availableQuantity', {
    where: { productId, reconciliationStatus: 'VERIFIED' },
    transaction,
  })) || 0);
  const total = round3(Math.max(0, Number(unbatchedStock) || 0) + batchTotal);
  await Product.update({ stockQuantity: total }, {
    where: { id: productId },
    transaction,
  });
};

const getProductPackConfigurations = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const configurations = await ProductPackConfiguration.findAll({
      where: { companyId },
      include: [
        { model: Product, as: 'rawMaterialProduct', attributes: ['id', 'name', 'sku', 'baseUnit'] },
        { model: Product, as: 'finishedProduct', attributes: ['id', 'name', 'sku', 'baseUnit', 'MRP', 'salesPrice'] },
      ],
      order: [['isActive', 'DESC'], ['updatedAt', 'DESC']],
    });
    return res.status(200).json({ success: true, data: configurations });
  } catch (error) {
    return sendError(res, error);
  }
};

const getCompanyProductSettings = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const settings = await CompanyProductInventory.findAll({
      where: { companyId },
      include: [{ model: Product, attributes: ['id', 'name', 'sku', 'baseUnit'] }],
      order: [['updatedAt', 'DESC']],
    });
    return res.status(200).json({ success: true, data: settings });
  } catch (error) {
    return sendError(res, error);
  }
};

const saveCompanyProductSettings = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const productId = Number(req.params.productId);
  const inventoryType = String(req.body?.inventoryType || '').toUpperCase();
  const allowedTypes = ['MERCHANDISE', 'RAW_MATERIAL', 'FINISHED_GOOD'];
  const allowDirectSale = req.body?.allowDirectSale;
  const isActive = req.body?.isActive;
  if (
    !positiveId(productId) ||
    !allowedTypes.includes(inventoryType) ||
    typeof allowDirectSale !== 'boolean' ||
    typeof isActive !== 'boolean'
  ) {
    return res.status(400).json({
      message: 'A valid product, inventory type, sale setting, and active setting are required',
    });
  }
  if (inventoryType === 'RAW_MATERIAL' && allowDirectSale) {
    return res.status(400).json({ message: 'Raw materials cannot be directly sold' });
  }

  const transaction = await sequelize.transaction();
  try {
    const product = await Product.findByPk(productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!product) throw controllerError('Product was not found', 404);
    const [setting, created] = await CompanyProductInventory.findOrCreate({
      where: { companyId, productId },
      defaults: {
        companyId,
        productId,
        inventoryType,
        allowDirectSale,
        isActive,
      },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!created) {
      await setting.update({ inventoryType, allowDirectSale, isActive }, { transaction });
    }
    await transaction.commit();
    return res.status(created ? 201 : 200).json({ success: true, data: setting });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return sendError(res, error);
  }
};

const saveProductPackConfiguration = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const rawMaterialProductId = Number(req.body?.rawMaterialProductId);
  const finishedProductId = Number(req.body?.finishedProductId);
  const rawQuantityPerPack = Number(req.body?.rawQuantityPerPack);
  if (
    !positiveId(rawMaterialProductId) ||
    !positiveId(finishedProductId) ||
    rawMaterialProductId === finishedProductId ||
    !Number.isFinite(rawQuantityPerPack) ||
    rawQuantityPerPack <= 0 ||
    Math.abs(rawQuantityPerPack - round3(rawQuantityPerPack)) > 1e-9
  ) {
    return res.status(400).json({
      message: 'Select different raw and finished products and enter a positive raw quantity per pack (up to 3 decimal places)',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    const products = await Product.findAll({
      where: { id: { [Op.in]: [rawMaterialProductId, finishedProductId] } },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    const rawProduct = products.find((product) => Number(product.id) === rawMaterialProductId);
    const finishedProduct = products.find((product) => Number(product.id) === finishedProductId);
    if (!rawProduct || !finishedProduct) {
      throw controllerError('Raw material or finished product was not found', 404);
    }
    if (rawProduct.baseUnit !== 'KG') {
      throw controllerError('Raw material pack configuration must use a KG-based product');
    }

    await ensureCompanyProduct({
      companyId,
      productId: rawMaterialProductId,
      inventoryType: 'RAW_MATERIAL',
      allowDirectSale: false,
      transaction,
    });
    await ensureCompanyProduct({
      companyId,
      productId: finishedProductId,
      inventoryType: 'FINISHED_GOOD',
      allowDirectSale: true,
      transaction,
    });

    const values = {
      companyId,
      rawMaterialProductId,
      finishedProductId,
      rawQuantityPerPack: round3(rawQuantityPerPack),
      isActive: req.body?.isActive !== false,
    };
    const existing = await ProductPackConfiguration.findOne({
      where: { companyId, finishedProductId },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    const configuration = existing
      ? await existing.update(values, { transaction })
      : await ProductPackConfiguration.create(values, { transaction });
    if (values.isActive && finishedProduct.unitType === 'WEIGHT') {
      await ProductBatch.update(
        { reconciliationStatus: 'VERIFIED' },
        {
          where: {
            companyId,
            productId: finishedProductId,
            reconciliationStatus: 'PENDING',
          },
          transaction,
        },
      );
    }
    await transaction.commit();
    return res.status(existing ? 200 : 201).json({ success: true, data: configuration });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return sendError(res, error);
  }
};

const getPackingOrders = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const orders = await PackingOrder.findAll({
      where: { companyId },
      include: [
        {
          model: ProductBatch,
          as: 'sourceBatch',
          attributes: ['id', 'productId', 'batchNumber', 'expiryDate', 'availableQuantity'],
          include: [{ model: Product, attributes: ['id', 'name', 'baseUnit'] }],
        },
        {
          model: PackingOrderOutput,
          as: 'outputs',
          include: [
            { model: Product, as: 'product', attributes: ['id', 'name', 'sku', 'baseUnit'] },
            { model: ProductBatch, as: 'batch', attributes: ['id', 'batchNumber', 'expiryDate', 'mrp', 'salePrice'] },
          ],
        },
      ],
      order: [['createdAt', 'DESC']],
      limit,
    });
    return res.status(200).json({ success: true, data: orders });
  } catch (error) {
    return sendError(res, error);
  }
};

const readOutputEntries = async ({ companyId, sourceProduct, outputs, transaction }) => {
  if (!Array.isArray(outputs) || outputs.length === 0 || outputs.length > 50) {
    throw controllerError('Enter between 1 and 50 finished-product outputs');
  }
  const ids = outputs.map((output) => Number(output?.finishedProductId));
  if (ids.some((id) => !positiveId(id)) || new Set(ids).size !== ids.length) {
    throw controllerError('Each finished product may appear only once in a packing run');
  }

  const configurations = await ProductPackConfiguration.findAll({
    where: {
      companyId,
      rawMaterialProductId: sourceProduct.id,
      finishedProductId: { [Op.in]: ids },
      isActive: true,
    },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  const configurationByProduct = new Map(
    configurations.map((configuration) => [Number(configuration.finishedProductId), configuration])
  );
  if (configurationByProduct.size !== ids.length) {
    throw controllerError('Every finished product must have an active pack configuration for this raw material');
  }

  const products = await Product.findAll({
    where: { id: { [Op.in]: ids } },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  const productById = new Map(products.map((product) => [Number(product.id), product]));
  const inventoryRows = await CompanyProductInventory.findAll({
    where: { companyId, productId: { [Op.in]: ids }, isActive: true },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  const inventoryByProduct = new Map(inventoryRows.map((row) => [Number(row.productId), row]));

  return outputs.map((output) => {
    const productId = Number(output.finishedProductId);
    const product = productById.get(productId);
    const inventory = inventoryByProduct.get(productId);
    const configuration = configurationByProduct.get(productId);
    if (!product || !inventory || inventory.inventoryType !== 'FINISHED_GOOD' || !inventory.allowDirectSale) {
      throw controllerError(`Finished product ${productId} is inactive or is not configured as saleable`);
    }
    const quantity = normalizeProductQuantity({
      quantity: output.quantity,
      quantityUnit: output.quantityUnit || product.baseUnit,
    }, product);
    const rawPerPack = Number(configuration.rawQuantityPerPack);
    if (!Number.isFinite(rawPerPack) || rawPerPack <= 0) {
      throw controllerError(`Pack configuration for ${product.name} is invalid`, 409);
    }
    const rawQuantity = rawPerPack * quantity.quantity;
    if (Math.abs(rawQuantity - round3(rawQuantity)) > 1e-9) {
      throw controllerError(
        `Raw-material consumption for ${product.name} is not representable to three decimal places`
      );
    }
    const batchNumber = String(output.batchNumber || '').trim();
    if (!batchNumber || batchNumber.length > 255) {
      throw controllerError(`Finished product ${product.name} needs a batch number of 255 characters or fewer`);
    }
    const mrp = Number(output.mrp ?? product.MRP);
    const salePrice = Number(output.salePrice ?? product.salesPrice);
    if (!Number.isFinite(mrp) || mrp < 0 || !Number.isFinite(salePrice) || salePrice < 0) {
      throw controllerError(`Price details for finished product ${product.name} are invalid`);
    }
    return {
      product,
      configuration,
      quantity: quantity.quantity,
      quantityUnit: quantity.quantityUnit,
      rawQuantity: round3(rawQuantity),
      batchNumber,
      mfgDate: validDate(output.mfgDate, 'Manufacturing date'),
      expiryDate: validDate(output.expiryDate, 'Expiry date'),
      mrp,
      salePrice,
    };
  });
};

const completePackingOrder = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;

  const sourceProductBatchId = Number(req.body?.sourceProductBatchId);
  const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
  if (!positiveId(sourceProductBatchId)) {
    return res.status(400).json({ message: 'Select a valid raw-material batch' });
  }
  if (idempotencyKey.length < 8 || idempotencyKey.length > 90) {
    return res.status(400).json({ message: 'A valid idempotency key is required' });
  }

  const transaction = await sequelize.transaction();
  try {
    const previous = await PackingOrder.findOne({
      where: { companyId, idempotencyKey },
      include: [{ model: PackingOrderOutput, as: 'outputs' }],
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (previous) {
      await transaction.commit();
      return res.status(200).json({ success: true, data: previous, replayed: true });
    }

    const sourceBatch = await ProductBatch.findOne({
      where: {
        id: sourceProductBatchId,
        companyId,
        reconciliationStatus: 'VERIFIED',
      },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceBatch) {
      throw controllerError('Verified raw-material batch was not found', 404);
    }
    const sourceProduct = await Product.findByPk(sourceBatch.productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceProduct) throw controllerError('Raw-material product was not found', 404);
    const sourceInventory = await CompanyProductInventory.findOne({
      where: { companyId, productId: sourceProduct.id, isActive: true },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceInventory || sourceInventory.inventoryType !== 'RAW_MATERIAL') {
      throw controllerError('Selected batch does not belong to an active raw-material product', 409);
    }
    if (sourceProduct.baseUnit !== 'KG') {
      throw controllerError('The selected raw material must use KG as its base unit', 409);
    }

    const today = new Date().toISOString().slice(0, 10);
    const sourceExpiry = sourceBatch.expiryDate instanceof Date
      ? sourceBatch.expiryDate.toISOString().slice(0, 10)
      : String(sourceBatch.expiryDate || '').slice(0, 10);
    if (sourceExpiry && sourceExpiry < today) {
      throw controllerError('Expired raw-material batches cannot be packed', 409);
    }

    const entries = await readOutputEntries({
      companyId,
      sourceProduct,
      outputs: req.body.outputs,
      transaction,
    });
    const unbatchedStockByProduct = new Map();
    unbatchedStockByProduct.set(
      Number(sourceProduct.id),
      await getUnbatchedProductStock(sourceProduct, transaction),
    );
    for (const entry of entries) {
      unbatchedStockByProduct.set(
        Number(entry.product.id),
        await getUnbatchedProductStock(entry.product, transaction),
      );
    }
    const rawConsumption = round3(entries.reduce((total, entry) => total + entry.rawQuantity, 0));
    const wastage = req.body?.wastageQuantity == null || req.body.wastageQuantity === ''
      ? 0
      : normalizeProductQuantity({
        quantity: req.body.wastageQuantity,
        quantityUnit: req.body.wastageUnit || sourceProduct.baseUnit,
      }, sourceProduct, { allowZero: true }).quantity;
    const totalConsumption = round3(rawConsumption + wastage);
    const available = round3(Number(sourceBatch.availableQuantity || 0));
    if (totalConsumption <= 0 || available + 0.0001 < totalConsumption) {
      throw controllerError(
        `Insufficient stock in batch ${sourceBatch.batchNumber}; required ${totalConsumption}, available ${available}`,
        409
      );
    }

    for (const entry of entries) {
      if (entry.mfgDate && entry.expiryDate && entry.expiryDate < entry.mfgDate) {
        throw controllerError(`Expiry date for ${entry.product.name} cannot be before its manufacturing date`);
      }
      const duplicateBatch = await ProductBatch.findOne({
        where: {
          productId: entry.product.id,
          companyId,
          batchNumber: entry.batchNumber,
        },
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (duplicateBatch) {
        throw controllerError(`Batch number ${entry.batchNumber} already exists for ${entry.product.name}`, 409);
      }
    }

    const token = crypto.randomUUID();
    const packingNumber = `PACK-${companyId}-${Date.now()}-${token.slice(0, 8)}`;
    const productionDate = validDate(req.body?.productionDate, 'Packing date', new Date());
    const order = await PackingOrder.create({
      companyId,
      packingNumber,
      idempotencyKey,
      sourceProductBatchId,
      status: 'COMPLETED',
      productionDate,
      wastageQuantity: wastage,
      consumedQuantity: totalConsumption,
      notes: String(req.body?.notes || '').trim() || null,
      createdBy: req.user?.id || null,
      completedAt: new Date(),
    }, { transaction });

    const nextSource = round3(available - totalConsumption);
    await sourceBatch.update({
      availableQuantity: nextSource,
      quantity: nextSource,
    }, { transaction });
    await InventoryMovement.create({
      companyId,
      productId: sourceProduct.id,
      productBatchId: sourceBatch.id,
      movementType: 'PACKING_CONSUMPTION',
      quantityDelta: -totalConsumption,
      quantityUnit: sourceProduct.baseUnit || 'KG',
      referenceType: 'PackingOrder',
      referenceId: packingNumber,
      idempotencyKey: `${idempotencyKey}:consume`,
      reason: req.body?.notes || null,
      performedBy: req.user?.id || null,
    }, { transaction });

    const totalInputCost = totalConsumption * Number(
      sourceBatch.inventoryUnitCost ??
      sourceBatch.purchasePrice ??
      sourceProduct.purchasePrice ??
      0
    );
    const createdOutputs = [];
    for (const entry of entries) {
      const allocatedCost = rawConsumption > 0
        ? totalInputCost * (entry.rawQuantity / rawConsumption)
        : 0;
      const unitCost = entry.quantity > 0 ? allocatedCost / entry.quantity : 0;
      const batch = await ProductBatch.create({
        productId: entry.product.id,
        companyId,
        batchNumber: entry.batchNumber,
        mfgDate: entry.mfgDate,
        expiryDate: entry.expiryDate,
        quantity: entry.quantity,
        freeQuantity: 0,
        totalReceivedQuantity: entry.quantity,
        availableQuantity: entry.quantity,
        damagedQuantity: 0,
        expiredQuantity: 0,
        purchasePrice: unitCost,
        inventoryUnitCost: unitCost,
        mrp: entry.mrp,
        salePrice: entry.salePrice,
        gstPercentage: Number(entry.product.taxRate || 0),
        reconciliationStatus: 'VERIFIED',
      }, { transaction });
      const outputRow = await PackingOrderOutput.create({
        packingOrderId: order.id,
        productId: entry.product.id,
        productBatchId: batch.id,
        quantity: entry.quantity,
        quantityUnit: entry.quantityUnit,
      }, { transaction });
      await InventoryMovement.create({
        companyId,
        productId: entry.product.id,
        productBatchId: batch.id,
        movementType: 'PACKING_OUTPUT',
        quantityDelta: entry.quantity,
        quantityUnit: entry.quantityUnit,
        referenceType: 'PackingOrder',
        referenceId: packingNumber,
        referenceLineId: outputRow.id,
        idempotencyKey: `${idempotencyKey}:output:${entry.product.id}`,
        performedBy: req.user?.id || null,
      }, { transaction });
      createdOutputs.push({ ...outputRow.toJSON(), product: entry.product, batch });
    }

    await refreshProductStockProjection(
      sourceProduct.id,
      transaction,
      unbatchedStockByProduct.get(Number(sourceProduct.id)),
    );
    for (const productId of entries.map((entry) => Number(entry.product.id))) {
      await refreshProductStockProjection(
        productId,
        transaction,
        unbatchedStockByProduct.get(Number(productId)),
      );
    }
    await transaction.commit();
    return res.status(201).json({
      success: true,
      data: { ...order.toJSON(), sourceBatch, outputs: createdOutputs },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    if (error.name === 'SequelizeUniqueConstraintError') {
      const replay = await PackingOrder.findOne({
        where: { companyId, idempotencyKey },
        include: [{ model: PackingOrderOutput, as: 'outputs' }],
      });
      if (replay) {
        return res.status(200).json({ success: true, data: replay, replayed: true });
      }
    }
    return sendError(res, error);
  }
};

const cancelPackingOrder = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const transaction = await sequelize.transaction();
  try {
    const order = await PackingOrder.findOne({
      where: { id: req.params.id, companyId },
      include: [
        { model: ProductBatch, as: 'sourceBatch' },
        { model: PackingOrderOutput, as: 'outputs' },
      ],
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!order) throw controllerError('Packing order was not found', 404);
    if (order.status !== 'COMPLETED') {
      throw controllerError('Only completed packing orders can be cancelled', 409);
    }

    const outputBatches = [];
    for (const output of order.outputs || []) {
      const batch = await ProductBatch.findOne({
        where: {
          id: output.productBatchId,
          companyId,
          productId: output.productId,
        },
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!batch || Math.abs(
        Number(batch.availableQuantity || 0) - Number(output.quantity || 0)
      ) > 0.001) {
        throw controllerError('Packing cannot be cancelled after an output batch has been consumed or adjusted', 409);
      }
      outputBatches.push({ output, batch });
    }

    const sourceBatch = await ProductBatch.findOne({
      where: { id: order.sourceProductBatchId, companyId },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceBatch) throw controllerError('Source batch was not found', 409);
    const sourceProduct = await Product.findByPk(sourceBatch.productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceProduct) throw controllerError('Source product was not found', 409);
    const unbatchedStockByProduct = new Map([[
      Number(sourceProduct.id),
      await getUnbatchedProductStock(sourceProduct, transaction),
    ]]);
    for (const { output } of outputBatches) {
      const product = await Product.findByPk(output.productId, {
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!product) throw controllerError(`Output product ${output.productId} was not found`, 409);
      unbatchedStockByProduct.set(
        Number(output.productId),
        await getUnbatchedProductStock(product, transaction),
      );
    }

    const sourceDelta = Number(order.consumedQuantity || 0);
    if (!(sourceDelta > 0)) {
      throw controllerError('Packing consumption details are incomplete; cancellation requires manual reconciliation', 409);
    }
    const sourceMovement = await InventoryMovement.findOne({
      where: { idempotencyKey: `${order.idempotencyKey}:consume` },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!sourceMovement) {
      throw controllerError('Original packing movement is missing; cancellation requires manual reconciliation', 409);
    }

    const restoredSource = round3(Number(sourceBatch.availableQuantity || 0) + sourceDelta);
    await sourceBatch.update({
      availableQuantity: restoredSource,
      quantity: restoredSource,
    }, { transaction });
    await InventoryMovement.create({
      companyId,
      productId: sourceProduct.id,
      productBatchId: sourceBatch.id,
      movementType: 'REVERSAL',
      quantityDelta: sourceDelta,
      quantityUnit: sourceProduct.baseUnit || 'KG',
      referenceType: 'PackingOrder',
      referenceId: order.packingNumber,
      reversalOfMovementId: sourceMovement.id,
      idempotencyKey: `${order.idempotencyKey}:cancel:consume`,
      reason: String(req.body?.reason || 'Packing order cancelled').trim(),
      performedBy: req.user?.id || null,
    }, { transaction });

    for (const { output, batch } of outputBatches) {
      const outputMovement = await InventoryMovement.findOne({
        where: { idempotencyKey: `${order.idempotencyKey}:output:${output.productId}` },
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!outputMovement) {
        throw controllerError(`Original output movement for product ${output.productId} is missing`, 409);
      }
      const next = round3(Number(batch.availableQuantity || 0) - Number(output.quantity || 0));
      await batch.update({
        availableQuantity: next,
        quantity: next,
        reconciliationStatus: 'ARCHIVED',
      }, { transaction });
      await InventoryMovement.create({
        companyId,
        productId: output.productId,
        productBatchId: batch.id,
        movementType: 'REVERSAL',
        quantityDelta: -Number(output.quantity || 0),
        quantityUnit: output.quantityUnit,
        referenceType: 'PackingOrder',
        referenceId: order.packingNumber,
        referenceLineId: output.id,
        reversalOfMovementId: outputMovement.id,
        idempotencyKey: `${order.idempotencyKey}:cancel:output:${output.productId}`,
        reason: String(req.body?.reason || 'Packing order cancelled').trim(),
        performedBy: req.user?.id || null,
      }, { transaction });
      await refreshProductStockProjection(
        output.productId,
        transaction,
        unbatchedStockByProduct.get(Number(output.productId)),
      );
    }

    await order.update({ status: 'CANCELLED' }, { transaction });
    await refreshProductStockProjection(
      sourceProduct.id,
      transaction,
      unbatchedStockByProduct.get(Number(sourceProduct.id)),
    );
    await transaction.commit();
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return sendError(res, error);
  }
};

module.exports = {
  getProductInventoryBatches,
  getCompanyProductSettings,
  saveCompanyProductSettings,
  getProductPackConfigurations,
  saveProductPackConfiguration,
  getPackingOrders,
  completePackingOrder,
  cancelPackingOrder,
};
