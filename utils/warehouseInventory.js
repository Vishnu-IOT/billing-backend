'use strict';

const Warehouse = require('../mysql-models/Warehouse');
const Product = require('../mysql-models/Product');
const ProductBatch = require('../mysql-models/ProductBatch');
const StockMovement = require('../mysql-models/StockMovement');
const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');
const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');
const InventoryReconciliationCase = require('../mysql-models/InventoryReconciliationCase');
const { Op } = require('sequelize');

const MOVEMENT_TYPES = new Set([
  'SALE',
  'PURCHASE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'ADJUSTMENT',
  'RETURN',
  'PURCHASE_RETURN',
]);
const NEGATIVE_MOVEMENTS = new Set(['SALE', 'TRANSFER_OUT', 'PURCHASE_RETURN']);
const POSITIVE_MOVEMENTS = new Set(['PURCHASE', 'TRANSFER_IN', 'RETURN']);

const inventoryError = (message, code = 'INVALID_WAREHOUSE_STOCK') =>
  Object.assign(new Error(message), { code, status: 409 });

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;

const adjustWarehouseBatchStock = async ({
  companyId,
  warehouseId,
  productId,
  productBatchId,
  quantityDelta,
  movementType,
  inventoryCondition,
  referenceType,
  referenceId,
  notes,
  performedBy,
  transaction,
}) => {
  const company = Number(companyId);
  const warehouseKey = Number(warehouseId);
  const productKey = Number(productId);
  const batchKey = productBatchId === null || productBatchId === undefined
    ? null
    : Number(productBatchId);
  const delta = round3(Number(quantityDelta));
  const stockKey = batchKey === null ? 'UNBATCHED' : `BATCH:${batchKey}`;

  if (
    !transaction ||
    !Number.isInteger(company) || company <= 0 ||
    !Number.isInteger(warehouseKey) || warehouseKey <= 0 ||
    !Number.isInteger(productKey) || productKey <= 0 ||
    (batchKey !== null && (!Number.isInteger(batchKey) || batchKey <= 0)) ||
    !Number.isFinite(delta) || delta === 0 ||
    !MOVEMENT_TYPES.has(movementType)
  ) {
    throw inventoryError('A transaction, valid company/warehouse/product, quantity, and movement type are required');
  }
  if (
    (NEGATIVE_MOVEMENTS.has(movementType) && delta > 0) ||
    (POSITIVE_MOVEMENTS.has(movementType) && delta < 0)
  ) {
    throw inventoryError('Movement type and stock quantity direction do not match');
  }

  const inventorySettings = await CompanyInventorySettings.findOne({
    where: { companyId: company },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  if (!inventorySettings || !inventorySettings.warehouseStockEnabled) {
    throw inventoryError(
      'Warehouse inventory is not enabled for this company',
      'WAREHOUSE_INVENTORY_DISABLED'
    );
  }

  const pendingReconciliation = await InventoryReconciliationCase.findOne({
    where: {
      status: 'PENDING',
      [Op.or]: [{ companyId: company }, { companyId: null }],
    },
    transaction,
  });
  if (pendingReconciliation) {
    throw inventoryError(
      'Resolve all pending legacy inventory reconciliation before warehouse stock operations',
      'INVENTORY_RECONCILIATION_REQUIRED'
    );
  }

  const lock = transaction.LOCK && transaction.LOCK.UPDATE;
  const warehouse = await Warehouse.findOne({
    where: { id: warehouseKey, companyId: company, isActive: true },
    transaction,
    lock,
  });
  if (!warehouse) {
    throw inventoryError('Warehouse does not belong to the authenticated company or is inactive');
  }

  const product = await Product.findByPk(productKey, { transaction, lock });
  if (!product) {
    throw inventoryError('Product was not found');
  }
  let companyProduct = await CompanyProductInventory.findOne({
    where: { companyId: company, productId: productKey },
    transaction,
    lock,
  });
  if (!companyProduct && delta > 0) {
    [companyProduct] = await CompanyProductInventory.findOrCreate({
      where: { companyId: company, productId: productKey },
      defaults: {
        companyId: company,
        productId: productKey,
        inventoryType: 'MERCHANDISE',
        allowDirectSale: true,
        isActive: true,
      },
      transaction,
      lock,
    });
  }
  if (!companyProduct) {
    throw inventoryError('Product is not configured for this company');
  }
  const batch = batchKey === null
    ? null
    : await ProductBatch.findOne({
      where: { id: batchKey, productId: productKey, companyId: company },
      transaction,
      lock,
    });
  if (batchKey !== null && !batch) {
    throw inventoryError('Batch does not belong to the authenticated company and product');
  }
  const expectedUnit = product.baseUnit || 'PCS';
  const quantityUnit = expectedUnit === 'KG' ? 'KG' : 'PCS';
  const conditionField = inventoryCondition === 'DAMAGED'
    ? 'damagedQuantity'
    : inventoryCondition === 'EXPIRED'
      ? 'expiredQuantity'
      : null;
  if (inventoryCondition && inventoryCondition !== 'GOOD' && !conditionField) {
    throw inventoryError('Inventory condition must be GOOD, DAMAGED, or EXPIRED');
  }

  let balance = await WarehouseStockBalance.findOne({
    where: {
      companyId: company,
      warehouseId: warehouseKey,
      productId: productKey,
      stockKey,
    },
    transaction,
    lock,
  });

  if (!balance) {
    if (delta < 0) {
      throw inventoryError('No reconciled stock balance exists for this warehouse batch');
    }
    balance = await WarehouseStockBalance.create(
      {
        companyId: company,
        warehouseId: warehouseKey,
        productId: productKey,
        productBatchId: batchKey,
        stockKey,
        quantityUnit,
        availableQuantity: 0,
        reservedQuantity: 0,
        damagedQuantity: 0,
        expiredQuantity: 0,
      },
      { transaction }
    );
  }

  const balanceQuantity = round3(Number(balance.availableQuantity || 0));
  const conditionBalanceQuantity = conditionField
    ? round3(Number(balance[conditionField] || 0))
    : null;
  const batchQuantity = batch ? round3(Number(batch.availableQuantity || 0)) : null;
  const conditionBatchQuantity = conditionField && batch
    ? round3(Number(batch[conditionField] || 0))
    : null;
  const productQuantity = round3(Number(product.stockQuantity || 0));
  let unbatchedQuantity = null;
  if (!batch) {
    const companyBatches = await ProductBatch.findAll({
      where: { productId: productKey, companyId: company },
      transaction,
      lock,
    });
    const companyBatchQuantity = round3(
      companyBatches.reduce(
        (total, candidate) => total + Number(candidate.availableQuantity || 0),
        0
      )
    );
    unbatchedQuantity = round3(Math.max(0, productQuantity - companyBatchQuantity));
  }
  if (conditionField && delta < 0 && (
    conditionBalanceQuantity < Math.abs(delta) ||
    (batch && conditionBatchQuantity < Math.abs(delta))
  )) {
    throw inventoryError(`Insufficient ${inventoryCondition.toLowerCase()} stock in the selected warehouse batch`);
  }
  if (
    !conditionField && delta < 0 &&
    (balanceQuantity < Math.abs(delta) ||
      (batch && batchQuantity < Math.abs(delta)) ||
      (!batch && unbatchedQuantity < Math.abs(delta)) ||
      productQuantity < Math.abs(delta))
  ) {
    throw inventoryError('Insufficient saleable stock in the selected warehouse batch');
  }

  const nextBalance = round3(balanceQuantity + delta);
  const nextConditionBalance = conditionField
    ? round3(conditionBalanceQuantity + delta)
    : null;
  const nextBatch = batch ? round3(batchQuantity + delta) : null;
  const nextConditionBatch = conditionField && batch
    ? round3(conditionBatchQuantity + delta)
    : null;
  const nextProduct = conditionField ? productQuantity : round3(productQuantity + delta);
  if (
    (!conditionField && nextBalance < 0) ||
    (conditionField && nextConditionBalance < 0) ||
    (!conditionField && nextBatch !== null && nextBatch < 0) ||
    (conditionField && nextConditionBatch !== null && nextConditionBatch < 0) ||
    nextProduct < 0
  ) {
    throw inventoryError('Warehouse stock cannot be negative');
  }

  await balance.update(
    conditionField
      ? { [conditionField]: nextConditionBalance }
      : { availableQuantity: nextBalance },
    { transaction }
  );
  if (batch && !conditionField) {
    await batch.update(
      { availableQuantity: nextBatch, quantity: nextBatch },
      { transaction }
    );
  } else if (batch && conditionField) {
    await batch.update({ [conditionField]: nextConditionBatch }, { transaction });
  }
  if (!conditionField) {
    await product.update({ stockQuantity: nextProduct }, { transaction });
  }

  const movement = await StockMovement.create(
    {
      companyId: company,
      warehouseId: warehouseKey,
      productId: productKey,
      batchId: batchKey,
      movementType,
      quantity: delta,
      quantityUnit,
      referenceType: referenceType || null,
      referenceId: referenceId === undefined ? null : String(referenceId),
      notes: notes || null,
      performedBy: performedBy || null,
    },
    { transaction }
  );

  return { balance, batch, product, movement };
};

module.exports = {
  adjustWarehouseBatchStock,
};
