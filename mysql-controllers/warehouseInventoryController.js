'use strict';

const { Op } = require('sequelize');
const sequelize = require('../config/sqldb');
const { adjustWarehouseBatchStock } = require('../utils/warehouseInventory');
const { normalizeProductQuantity } = require('../utils/productQuantity');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');
const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');
const InventoryReconciliationCase = require('../mysql-models/InventoryReconciliationCase');
const InventoryReconciliationItem = require('../mysql-models/InventoryReconciliationItem');
const Product = require('../mysql-models/Product');
const ProductBatch = require('../mysql-models/ProductBatch');
const QuickSaleAlias = require('../mysql-models/QuickSaleAlias');
const StockAdjustment = require('../mysql-models/StockAdjustment');
const StockMovement = require('../mysql-models/StockMovement');
const StockTransfer = require('../mysql-models/StockTransfer');
const Warehouse = require('../mysql-models/Warehouse');
const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const positiveId = (value) => Number.isInteger(Number(value)) && Number(value) > 0;
const errorResponse = (res, error, fallbackStatus = 500) =>
  res.status(error.statusCode || fallbackStatus).json({ message: error.message });
const controllerError = (message, statusCode) =>
  Object.assign(new Error(message), { statusCode });
const companyIdFor = (req) => Number(req.user && req.user.companyId);
const requireCompany = (req, res) => {
  const companyId = companyIdFor(req);
  if (!positiveId(companyId)) {
    res.status(401).json({ message: 'A valid authenticated company is required' });
    return null;
  }
  return companyId;
};

const getWarehouseInventoryStatus = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const [settings, pendingReconciliationCount, warehouseCount] = await Promise.all([
      CompanyInventorySettings.findOne({ where: { companyId } }),
      InventoryReconciliationCase.count({
        where: {
          status: 'PENDING',
          [Op.or]: [{ companyId }, { companyId: null }],
        },
      }),
      Warehouse.count({ where: { companyId, isActive: true } }),
    ]);
    return res.status(200).json({
      success: true,
      data: {
        warehouseStockEnabled: Boolean(settings && settings.warehouseStockEnabled),
        pendingReconciliationCount,
        activeWarehouseCount: warehouseCount,
        reconciledAt: settings ? settings.reconciledAt : null,
      },
    });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const getWarehouseStockBalances = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const where = { companyId };
    if (req.query.warehouseId) where.warehouseId = req.query.warehouseId;
    if (req.query.productId) where.productId = req.query.productId;
    const balances = await WarehouseStockBalance.findAll({
      where,
      include: [
        { model: Product, attributes: ['id', 'name', 'sku', 'baseUnit'] },
        { model: Warehouse, attributes: ['id', 'name', 'code'] },
        { model: ProductBatch, attributes: ['id', 'batchNumber', 'expiryDate'] },
      ],
      order: [['warehouseId', 'ASC'], ['productId', 'ASC'], ['stockKey', 'ASC']],
      limit: Math.min(Math.max(Number(req.query.limit) || 500, 1), 2000),
    });
    return res.status(200).json({ success: true, data: balances });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const getPendingInventoryReconciliation = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(Number.parseInt(req.query.pageSize, 10) || 25, 1), 100);
    const search = String(req.query.search || '').trim().slice(0, 100);
    const where = {
        status: 'PENDING',
        [Op.or]: [{ companyId }, { companyId: null }],
    };
    const productInclude = {
      model: Product,
      attributes: ['id', 'name', 'sku', 'stockQuantity', 'baseUnit'],
      ...(search && {
        where: {
          [Op.or]: [
            { name: { [Op.like]: `%${search}%` } },
            { sku: { [Op.like]: `%${search}%` } },
          ],
        },
        required: true,
      }),
    };
    const { rows: cases, count } = await InventoryReconciliationCase.findAndCountAll({
      where,
      include: [
        productInclude,
        {
          model: InventoryReconciliationItem,
          as: 'items',
          include: [{
            model: ProductBatch,
            attributes: ['id', 'batchNumber', 'availableQuantity', 'quantity', 'companyId'],
          }],
        },
      ],
      order: [['productId', 'ASC']],
      limit: pageSize,
      offset: (page - 1) * pageSize,
      distinct: true,
    });
    return res.status(200).json({
      success: true,
      data: cases,
      pagination: { page, pageSize, total: count },
    });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const resolveInventoryReconciliation = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const { id } = req.params;
  const { warehouseId, batchAssignments, unbatchedQuantity, resolutionNotes } = req.body || {};
  if (
    !positiveId(id) ||
    !positiveId(warehouseId) ||
    !Array.isArray(batchAssignments) ||
    !Number.isFinite(Number(unbatchedQuantity)) ||
    Number(unbatchedQuantity) < 0
  ) {
    return res.status(400).json({
      message: 'Case, warehouse, batch assignments, and a non-negative unbatched count are required',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    const lock = transaction.LOCK && transaction.LOCK.UPDATE;
    const reconciliationCase = await InventoryReconciliationCase.findOne({
      where: {
        id,
        status: 'PENDING',
        [Op.or]: [{ companyId }, { companyId: null }],
      },
      transaction,
      lock,
    });
    if (!reconciliationCase) {
      throw controllerError('Pending inventory reconciliation case not found', 404);
    }

    const warehouse = await Warehouse.findOne({
      where: { id: warehouseId, companyId, isActive: true },
      transaction,
      lock,
    });
    if (!warehouse) {
      throw controllerError('Warehouse does not belong to the authenticated company or is inactive', 400);
    }

    const product = await Product.findByPk(reconciliationCase.productId, { transaction, lock });
    if (!product) throw controllerError('Reconciliation product was not found', 404);

    const items = await InventoryReconciliationItem.findAll({
      where: { reconciliationCaseId: reconciliationCase.id },
      transaction,
      lock,
    });
    const itemByBatchId = new Map(items.map((item) => [Number(item.productBatchId), item]));
    const submittedIds = new Set();
    const assignments = [];
    for (const assignment of batchAssignments) {
      const batchId = Number(assignment && assignment.productBatchId);
      const quantity = Number(assignment && assignment.quantity);
      if (
        !positiveId(batchId) ||
        !Number.isFinite(quantity) ||
        quantity < 0 ||
        submittedIds.has(batchId) ||
        !itemByBatchId.has(batchId)
      ) {
        throw controllerError('Each batch assignment must use a unique batch from this reconciliation case and a non-negative quantity', 400);
      }
      submittedIds.add(batchId);
      const item = itemByBatchId.get(batchId);
      if (item.legacyCompanyId && Number(item.legacyCompanyId) !== companyId) {
        throw controllerError('This product has legacy batches belonging to another company; reconcile it separately before proceeding', 409);
      }
      const batch = await ProductBatch.findOne({
        where: { id: batchId, productId: product.id, companyId },
        transaction,
        lock,
      });
      if (!batch) {
        throw controllerError(`Batch ${batchId} is not available to the authenticated company`, 409);
      }
      const normalizedQuantity = round3(quantity);
      if (normalizedQuantity > round3(Number(batch.availableQuantity || 0))) {
        throw controllerError(`Assigned quantity exceeds current available stock for batch ${batch.batchNumber}`, 400);
      }
      assignments.push({ batch, quantity: normalizedQuantity });
    }

    if (submittedIds.size !== items.length) {
      throw controllerError('Every legacy batch must have an explicit reconciliation quantity, including zero quantities', 400);
    }
    if (await WarehouseStockBalance.count({
      where: { companyId, productId: product.id },
      transaction,
    })) {
      throw controllerError('This product already has warehouse balances and cannot be reconciled a second time', 409);
    }

    const companyBatches = await ProductBatch.findAll({
      where: { productId: product.id, companyId },
      transaction,
      lock,
    });
    const currentBatchTotal = round3(companyBatches.reduce(
      (total, batch) => total + Number(batch.availableQuantity || 0),
      0
    ));
    const currentCompanyProduct = await CompanyProductInventory.findOne({
      where: { companyId, productId: product.id },
      transaction,
      lock,
    });
    const currentAggregate = round3(Number(product.stockQuantity || 0));
    const currentUnbatched = round3(Math.max(0, currentAggregate - currentBatchTotal));
    const acceptedUnbatched = round3(Number(unbatchedQuantity));
    if (acceptedUnbatched > currentUnbatched) {
      throw controllerError('Unbatched reconciliation quantity exceeds current unbatched stock', 400);
    }

    const acceptedBatchTotal = round3(assignments.reduce((total, entry) => total + entry.quantity, 0));
    const acceptedTotal = round3(acceptedBatchTotal + acceptedUnbatched);
    const changed = Math.abs(acceptedTotal - currentAggregate) > 0.001 ||
      Math.abs(acceptedUnbatched - currentUnbatched) > 0.001 ||
      assignments.some((entry) => {
        const previous = round3(Number(entry.batch.availableQuantity || 0));
        return Math.abs(entry.quantity - previous) > 0.001;
      });
    if (changed && !String(resolutionNotes || '').trim()) {
      throw controllerError('Add a note explaining the approved physical count or stock correction', 400);
    }

    if (currentCompanyProduct) {
      await currentCompanyProduct.update({
        inventoryType: currentCompanyProduct.inventoryType || 'MERCHANDISE',
      }, { transaction });
    } else {
      await CompanyProductInventory.create({
        companyId,
        productId: product.id,
        inventoryType: 'MERCHANDISE',
        allowDirectSale: true,
      }, { transaction });
    }
    const quantityUnit = product.baseUnit === 'KG' ? 'KG' : 'PCS';
    const movements = [];
    for (const { batch, quantity } of assignments) {
      const previous = round3(Number(batch.availableQuantity || 0));
      await batch.update({ availableQuantity: quantity, quantity }, { transaction });
      const item = itemByBatchId.get(Number(batch.id));
      if (quantity > 0) {
        await WarehouseStockBalance.create({
          companyId,
          warehouseId: Number(warehouseId),
          productId: Number(product.id),
          productBatchId: Number(batch.id),
          stockKey: `BATCH:${batch.id}`,
          availableQuantity: quantity,
          quantityUnit,
        }, { transaction });
      }
      const delta = round3(quantity - previous);
      if (delta) {
        movements.push({
          companyId,
          warehouseId: Number(warehouseId),
          productId: Number(product.id),
          batchId: Number(batch.id),
          movementType: 'ADJUSTMENT',
          quantity: delta,
          quantityUnit,
          referenceType: 'InventoryReconciliation',
          referenceId: String(reconciliationCase.id),
          notes: String(resolutionNotes || `Legacy reconciliation batch ${item.productBatchId}`).trim(),
          performedBy: req.user.id || null,
        });
      }
    }

    if (acceptedUnbatched > 0) {
      await WarehouseStockBalance.create({
        companyId,
        warehouseId: Number(warehouseId),
        productId: Number(product.id),
        productBatchId: null,
        stockKey: 'UNBATCHED',
        availableQuantity: acceptedUnbatched,
        quantityUnit,
      }, { transaction });
    }
    const unbatchedDelta = round3(acceptedUnbatched - currentUnbatched);
    if (unbatchedDelta) {
      movements.push({
        companyId,
        warehouseId: Number(warehouseId),
        productId: Number(product.id),
        batchId: null,
        movementType: 'ADJUSTMENT',
        quantity: unbatchedDelta,
        quantityUnit,
        referenceType: 'InventoryReconciliation',
        referenceId: String(reconciliationCase.id),
        notes: String(resolutionNotes || 'Legacy unbatched stock reconciliation').trim(),
        performedBy: req.user.id || null,
      });
    }
    if (movements.length) {
      await StockMovement.bulkCreate(movements, { transaction });
    }
    await product.update({ stockQuantity: acceptedTotal }, { transaction });

    await reconciliationCase.update({
      companyId,
      status: 'RESOLVED',
      resolutionNotes: String(resolutionNotes || 'Legacy inventory quantities reconciled').trim(),
      resolvedBy: req.user.id || null,
      resolvedAt: new Date(),
    }, { transaction });
    await transaction.commit();
    return res.status(200).json({
      success: true,
      message: 'Legacy inventory reconciled to the selected warehouse',
      data: {
        reconciliationCaseId: Number(reconciliationCase.id),
        productId: Number(product.id),
        warehouseId: Number(warehouseId),
        batchQuantity: acceptedBatchTotal,
        unbatchedQuantity: acceptedUnbatched,
        totalQuantity: acceptedTotal,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

const listStockAdjustments = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  try {
    const where = { companyId };
    if (req.query.warehouseId && positiveId(req.query.warehouseId)) {
      where.warehouseId = Number(req.query.warehouseId);
    }
    if (req.query.productId && positiveId(req.query.productId)) {
      where.productId = Number(req.query.productId);
    }
    const adjustments = await StockAdjustment.findAll({
      where,
      include: [
        { model: Product, attributes: ['id', 'name', 'sku', 'baseUnit'] },
        { model: Warehouse, attributes: ['id', 'name', 'code'] },
        { model: ProductBatch, as: 'batch', attributes: ['id', 'batchNumber'] },
      ],
      order: [['date', 'DESC'], ['id', 'DESC']],
      limit: Math.min(Math.max(Number(req.query.limit) || 100, 1), 2000),
    });
    return res.status(200).json({ success: true, data: adjustments });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const createStockAdjustment = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const warehouseId = Number(req.body?.warehouseId);
  const productId = Number(req.body?.productId);
  const productBatchId = req.body?.productBatchId
    ? Number(req.body.productBatchId)
    : null;
  const quantityDelta = round3(Number(req.body?.quantityDelta));
  const adjustmentType = String(req.body?.adjustmentType || '').toUpperCase();
  const validTypes = new Set(['ADD', 'REMOVE', 'CORRECTION']);
  const reason = String(req.body?.reason || '').trim();
  if (
    !positiveId(warehouseId) ||
    !positiveId(productId) ||
    (productBatchId !== null && !positiveId(productBatchId)) ||
    !Number.isFinite(quantityDelta) ||
    quantityDelta === 0 ||
    !validTypes.has(adjustmentType) ||
    (adjustmentType === 'ADD' && quantityDelta < 0) ||
    (adjustmentType === 'REMOVE' && quantityDelta > 0) ||
    !reason ||
    reason.length > 255
  ) {
    return res.status(400).json({
      message: 'A warehouse, product, non-zero signed quantity, valid adjustment type, and reason are required',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    const product = await Product.findByPk(productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!product) throw controllerError('Product was not found', 404);
    const normalizedQuantity = normalizeProductQuantity({
      quantity: Math.abs(quantityDelta),
      quantityUnit: req.body?.quantityUnit || product.baseUnit,
    }, product);
    const normalizedDelta = Math.sign(quantityDelta) * normalizedQuantity.quantity;
    const adjustment = await StockAdjustment.create({
      companyId,
      warehouseId,
      productId,
      productBatchId,
      adjustmentType,
      quantity: Math.abs(normalizedDelta),
      reason,
      date: new Date(),
    }, { transaction });
    await adjustWarehouseBatchStock({
      companyId,
      warehouseId,
      productId,
      productBatchId,
      quantityDelta: normalizedDelta,
      movementType: 'ADJUSTMENT',
      referenceType: 'StockAdjustment',
      referenceId: String(adjustment.id),
      notes: reason,
      performedBy: req.user?.id,
      transaction,
    });
    await transaction.commit();
    return res.status(201).json({ success: true, data: adjustment });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(
      res,
      error,
      error.statusCode ||
        (error.code === 'INVALID_PRODUCT_QUANTITY'
          ? 400
          : error.code === 'INVALID_WAREHOUSE_STOCK'
            ? 409
            : 500)
    );
  }
};

const setWarehouseStockEnabled = async (req, res) => {
  const companyId = requireCompany(req, res);
  if (!companyId) return;
  const enable = req.body && req.body.enabled;
  if (typeof enable !== 'boolean') {
    return res.status(400).json({ message: 'enabled must be a boolean value' });
  }
  if (enable) {
    return res.status(409).json({
      message: 'Warehouse stock cannot be enabled until all inventory-affecting transaction paths are integrated and verified',
    });
  }

  const transaction = await sequelize.transaction();
  try {
    const [settings] = await CompanyInventorySettings.findOrCreate({
      where: { companyId },
      defaults: { companyId, warehouseStockEnabled: false },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (settings.warehouseStockEnabled) {
      const [movementCount, balanceCount, transferCount, linkedAliasCount] = await Promise.all([
        StockMovement.count({ where: { companyId, warehouseId: { [Op.ne]: null } }, transaction }),
        WarehouseStockBalance.count({ where: { companyId }, transaction }),
        StockTransfer.count({ where: { companyId }, transaction }),
        QuickSaleAlias.count({
          where: { companyId, linkedWarehouseId: { [Op.ne]: null } },
          transaction,
        }),
      ]);
      if (movementCount || balanceCount || transferCount || linkedAliasCount) {
        throw controllerError(
          'Warehouse stock cannot be disabled while warehouse movements, balances, transfers, or Quick Sale links exist',
          409
        );
      }
    }
    await settings.update({
      warehouseStockEnabled: enable,
    }, { transaction });
    await transaction.commit();
    return res.status(200).json({
      success: true,
      data: {
        warehouseStockEnabled: Boolean(settings.warehouseStockEnabled),
        reconciledAt: settings.reconciledAt,
      },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

module.exports = {
  getWarehouseInventoryStatus,
  getWarehouseStockBalances,
  listStockAdjustments,
  createStockAdjustment,
  getPendingInventoryReconciliation,
  resolveInventoryReconciliation,
  setWarehouseStockEnabled,
};
