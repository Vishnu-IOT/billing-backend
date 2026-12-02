'use strict';

const { QueryTypes } = require('sequelize');
const { getProductAvailableQuantity } = require('./inventoryStock');

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const batchDate = (value) => value instanceof Date
  ? value.toISOString().slice(0, 10)
  : String(value || '').slice(0, 10);

async function getLinkableQuantity(
  aliasId,
  companyId,
  transaction,
  db = require('../config/sqldb'),
) {
  const rows = await db.query(
    `SELECT
       COALESCE(SUM(qsi.quantity), 0) AS quantitySold,
       COALESCE(SUM(COALESCE(qr.returnedQuantity, 0)), 0) AS quantityReturned
     FROM quick_sale_sale_items qsi
     INNER JOIN sales s ON s.id = qsi.saleId
     LEFT JOIN (
       SELECT quickSaleSaleItemId, SUM(quantity) AS returnedQuantity
       FROM quick_sale_returns
       GROUP BY quickSaleSaleItemId
     ) qr ON qr.quickSaleSaleItemId = qsi.id
     WHERE qsi.quickSaleAliasId = :aliasId
       AND s.companyId = :companyId`,
    {
      type: QueryTypes.SELECT,
      replacements: { aliasId, companyId },
      transaction,
    },
  );
  const sold = Number(rows[0]?.quantitySold || 0);
  const returned = Number(rows[0]?.quantityReturned || 0);
  return round3(Math.max(0, sold - returned));
}

function dependencies(overrides = {}) {
  return {
    db: overrides.db || require('../config/sqldb'),
    ProductModel: overrides.ProductModel || require('../mysql-models/Product'),
    Batch: overrides.Batch || require('../mysql-models/ProductBatch'),
    Movement: overrides.Movement || require('../mysql-models/StockMovement'),
  };
}

async function linkQuickSaleAliasStock({
  alias,
  productId,
  batchId,
  companyId,
  actorUserId,
  transaction,
}, overrides = {}) {
  const { db, ProductModel, Batch, Movement } = dependencies(overrides);
  if (alias.mappingStatus === 'LINKED' || alias.linkedProductId) {
    throw failure('This Quick Sale is already linked. Unlink it before making another link.', 409);
  }
  if (!Number.isInteger(Number(productId)) || Number(productId) <= 0) {
    throw failure('A valid productId is required');
  }
  if (!Number.isInteger(Number(batchId)) || Number(batchId) <= 0) {
    throw failure('Select a product batch before linking');
  }

  const product = await ProductModel.findByPk(Number(productId), {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!product) throw failure('The selected registered product does not exist', 404);

  const batch = await Batch.findOne({
    where: {
      id: Number(batchId),
      productId: Number(productId),
      companyId: Number(companyId),
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!batch) {
    throw failure('The selected batch does not belong to this product and company', 400);
  }
  const today = new Date().toISOString().slice(0, 10);
  if (batch.expiryDate && batchDate(batch.expiryDate) < today) {
    throw failure(`Batch ${batch.batchNumber} has expired`, 400);
  }

  const quantity = await getLinkableQuantity(alias.id, companyId, transaction, db);
  const available = Number(batch.availableQuantity || 0);
  if (available <= 0) {
    throw failure(`Batch ${batch.batchNumber} has no available stock`, 409);
  }
  if (available < quantity) {
    throw failure(
      `Insufficient stock in batch ${batch.batchNumber}. ${quantity} required; ${available} available.`,
      409,
    );
  }

  if (quantity > 0) {
    const nextBatchStock = round3(available - quantity);
    await batch.update({
      availableQuantity: nextBatchStock,
      quantity: nextBatchStock,
    }, { transaction });
    const batchTotal = Number(await Batch.sum('availableQuantity', {
      where: { productId: Number(productId) },
      transaction,
    })) || 0;
    const nextProductStock = getProductAvailableQuantity(
      Number(product.stockQuantity || 0) - quantity,
      batchTotal,
    );
    await product.update({ stockQuantity: nextProductStock }, { transaction });
    await Movement.create({
      warehouseId: 1,
      productId: Number(productId),
      batchId: Number(batchId),
      movementType: 'SALE',
      quantity,
      quantityUnit: ['PCS', 'KG'].includes(product.baseUnit) ? product.baseUnit : null,
      referenceType: 'QUICK_SALE_LINK',
      referenceId: String(alias.id),
      notes: `Quick Sale alias #${alias.id} batch reconciliation`,
      performedBy: actorUserId,
    }, { transaction });
  }

  return {
    mappingStatus: 'LINKED',
    linkedProductId: Number(productId),
    linkedProductBatchId: Number(batchId),
    linkedQuantity: quantity,
    mappedBy: actorUserId,
    mappedAt: new Date(),
  };
}

async function restoreQuickSaleAliasStock({
  alias,
  companyId,
  actorUserId,
  transaction,
  reason,
}, overrides = {}) {
  const { ProductModel, Batch, Movement } = dependencies(overrides);
  const updates = {
    mappingStatus: 'UNLINKED',
    linkedProductId: null,
    linkedProductBatchId: null,
    linkedQuantity: 0,
    mappedBy: null,
    mappedAt: null,
    reason,
  };
  const quantity = Number(alias.linkedQuantity || 0);
  if (!alias.linkedProductBatchId || quantity <= 0) return updates;

  const product = await ProductModel.findByPk(Number(alias.linkedProductId), {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const batch = await Batch.findOne({
    where: {
      id: Number(alias.linkedProductBatchId),
      productId: Number(alias.linkedProductId),
      companyId: Number(companyId),
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!product || !batch) {
    throw failure('The linked product batch is unavailable; inventory was not restored', 409);
  }

  const nextBatchStock = round3(Number(batch.availableQuantity || 0) + quantity);
  await batch.update({
    availableQuantity: nextBatchStock,
    quantity: nextBatchStock,
  }, { transaction });
  const batchTotal = Number(await Batch.sum('availableQuantity', {
    where: { productId: Number(alias.linkedProductId) },
    transaction,
  })) || 0;
  const nextProductStock = getProductAvailableQuantity(
    Number(product.stockQuantity || 0) + quantity,
    batchTotal,
  );
  await product.update({ stockQuantity: nextProductStock }, { transaction });
  await Movement.create({
    warehouseId: 1,
    productId: Number(alias.linkedProductId),
    batchId: Number(alias.linkedProductBatchId),
    movementType: 'RETURN',
    quantity,
    quantityUnit: ['PCS', 'KG'].includes(product.baseUnit) ? product.baseUnit : null,
    referenceType: 'QUICK_SALE_UNLINK',
    referenceId: String(alias.id),
    notes: `Quick Sale alias #${alias.id} batch reconciliation reversal`,
    performedBy: actorUserId,
  }, { transaction });
  return updates;
}

module.exports = {
  getLinkableQuantity,
  linkQuickSaleAliasStock,
  restoreQuickSaleAliasStock,
};
