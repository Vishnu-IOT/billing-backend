'use strict';

const { Op } = require('sequelize');
const ProductBatch = require('../mysql-models/ProductBatch');

const allocationError = (message) => Object.assign(new Error(message), {
  code: 'INVALID_BATCH_ALLOCATION',
});

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const cents = (value) => Math.round((Number(value) + Number.EPSILON) * 100);

function priceGroupKey(priceGroup) {
  return [
    cents(priceGroup.mrp),
    cents(priceGroup.salePrice),
    cents(priceGroup.taxRate),
    priceGroup.priceType,
  ].join(':');
}

function batchExpiryDate(batch) {
  const expiryDate = batch.expiryDate;
  return expiryDate instanceof Date
    ? expiryDate.toISOString().slice(0, 10)
    : String(expiryDate || '').slice(0, 10);
}

const getFifoPaidBatchIds = async ({
  productId,
  paidQuantity,
  useProductStockOnly = false,
  requireBatchStock = false,
  companyId,
  warehouseId,
  transaction,
}) => {
  if (useProductStockOnly) return [];
  const candidates = await ProductBatch.findAll({
    where: {
      productId,
      availableQuantity: { [Op.gt]: 0 },
      reconciliationStatus: { [Op.ne]: 'ARCHIVED' },
      ...(Number.isInteger(Number(companyId)) && Number(companyId) > 0
        ? { companyId: Number(companyId) }
        : {}),
    },
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const today = new Date().toISOString().slice(0, 10);
  let batchAvailable = (batch) => Number(batch.availableQuantity || 0);
  if (warehouseId) {
    const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');
    const balances = await WarehouseStockBalance.findAll({
      where: { companyId: Number(companyId), warehouseId: Number(warehouseId), productId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const availableByBatch = new Map(
      balances
        .filter((balance) => balance.productBatchId != null)
        .map((balance) => [Number(balance.productBatchId), Number(balance.availableQuantity || 0)])
    );
    batchAvailable = (batch) => Number(availableByBatch.get(Number(batch.id)) || 0);
  }
  let remaining = round3(Number(paidQuantity));
  const selectedIds = [];
  for (const batch of candidates) {
    const expiryDate = batchExpiryDate(batch);
    if (expiryDate && expiryDate < today) continue;
    if (remaining <= 0) break;
    const quantity = round3(Math.min(batchAvailable(batch), remaining));
    if (quantity > 0) {
      selectedIds.push(Number(batch.id));
      remaining = round3(remaining - quantity);
    }
  }
  return remaining > 0.001 ? [] : selectedIds;
};

const receivePurchaseBatch = async ({
  product,
  batchNumber,
  mfgDate,
  expiryDate,
  paidQuantity,
  freeQuantity,
  purchasePrice,
  mrp,
  salePrice,
  gstPercentage,
  companyId,
  transaction,
}) => {
  const paid = Number(paidQuantity);
  const free = Number(freeQuantity);
  const received = round3(paid + free);
  if (!Number.isFinite(paid) || paid <= 0 || !Number.isFinite(free) || free < 0) {
    throw allocationError('Purchase paid and free quantities are invalid');
  }

  return ProductBatch.create(
    {
      productId: product.id,
      batchNumber,
      mfgDate: mfgDate || null,
      expiryDate: expiryDate || null,
      quantity: received,
      freeQuantity: free,
      totalReceivedQuantity: received,
      availableQuantity: received,
      purchasePrice,
      inventoryUnitCost: purchasePrice,
      mrp,
      salePrice,
      gstPercentage,
      companyId: companyId || null,
      reconciliationStatus: 'VERIFIED',
    },
    { transaction }
  );
};

const allocateBatchStock = async ({
  productId,
  totalQuantity,
  paidQuantity,
  manualBatchId,
  manualAllocations,
  useProductStockOnly = false,
  expectedPriceGroup,
  requireBatchStock = false,
  requirePriceGroupAllocation = false,
  companyId,
  warehouseId,
  warehouseStockOnly = false,
  transaction,
}) => {
  const requested = round3(Number(totalQuantity));
  const paid = round3(Number(paidQuantity));
  if (
    !Number.isFinite(requested) || requested <= 0 ||
    !Number.isFinite(paid) || paid < 0 || paid > requested
  ) {
    throw allocationError('Requested batch quantity is invalid');
  }

  if (useProductStockOnly) {
    throw allocationError('Unbatched stock is unavailable; sell from a verified product batch');
  }

  if (requireBatchStock && (!Number.isInteger(Number(companyId)) || Number(companyId) <= 0)) {
    throw allocationError('A valid authenticated company is required for batch allocation');
  }
  if (
    warehouseStockOnly &&
    (!Number.isInteger(Number(companyId)) || Number(companyId) <= 0 ||
      !Number.isInteger(Number(warehouseId)) || Number(warehouseId) <= 0)
  ) {
    throw allocationError('Company and warehouse are required for warehouse stock allocation');
  }
  if (
    requireBatchStock &&
    requirePriceGroupAllocation &&
    (!expectedPriceGroup || !Array.isArray(manualAllocations) || manualAllocations.length === 0)
  ) {
    throw allocationError(
      'POS sales require a selected batch price group and explicit batch allocations'
    );
  }

  const lockedCandidates = await ProductBatch.findAll({
    where: {
      productId,
      availableQuantity: { [Op.gt]: 0 },
      reconciliationStatus: { [Op.ne]: 'ARCHIVED' },
      ...(Number.isInteger(Number(companyId)) && Number(companyId) > 0
        ? { companyId: Number(companyId) }
        : {}),
    },
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const scopedCandidates = lockedCandidates.filter((batch) =>
    !requireBatchStock ||
    (Number(batch.productId) === Number(productId) &&
      Number(batch.companyId) === Number(companyId))
  );
  let warehouseBatchQuantities = null;
  if (warehouseStockOnly) {
    const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');
    const warehouseBalances = await WarehouseStockBalance.findAll({
      where: {
        companyId: Number(companyId),
        warehouseId: Number(warehouseId),
        productId: Number(productId),
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    warehouseBatchQuantities = new Map(
      warehouseBalances
        .filter((balance) => balance.productBatchId != null)
        .map((balance) => [
          Number(balance.productBatchId),
          round3(Number(balance.availableQuantity || 0)),
        ])
    );
  }
  const availableInScope = (batch) => warehouseBatchQuantities
    ? Number(warehouseBatchQuantities.get(Number(batch.id)) || 0)
    : Number(batch.availableQuantity || 0);
  const today = new Date().toISOString().slice(0, 10);
  let candidates = scopedCandidates.filter((batch) => {
    const expiryDate = batchExpiryDate(batch);
    return (!expiryDate || expiryDate >= today) && availableInScope(batch) > 0;
  });
  if (expectedPriceGroup) {
    const expectedKey = priceGroupKey(expectedPriceGroup);
    if (
      !Number.isFinite(Number(expectedPriceGroup.mrp)) ||
      !Number.isFinite(Number(expectedPriceGroup.salePrice)) ||
      !Number.isFinite(Number(expectedPriceGroup.taxRate)) ||
      !['WITH_GST', 'WITHOUT_GST'].includes(expectedPriceGroup.priceType) ||
      String(expectedPriceGroup.key || '') !== expectedKey
    ) {
      throw allocationError('Selected MRP price group is invalid');
    }

    candidates = scopedCandidates.filter((batch) => {
      const expiryDate = batchExpiryDate(batch);
      return (
        (!expiryDate || expiryDate >= today) &&
        availableInScope(batch) > 0 &&
        priceGroupKey({
          mrp: batch.mrp,
          salePrice: batch.salePrice,
          taxRate: batch.gstPercentage,
          priceType: expectedPriceGroup.priceType,
        }) === expectedKey
      );
    });
    const manuallySelectedStockAvailable = Array.isArray(manualAllocations)
      ? manualAllocations.some((allocation) =>
          scopedCandidates.some(
            (batch) =>
              Number(batch.id) === Number(allocation.batchId) &&
              availableInScope(batch) > 0
          )
        )
      : manualBatchId !== undefined && manualBatchId !== null
        ? scopedCandidates.some(
            (batch) =>
              Number(batch.id) === Number(manualBatchId) &&
              availableInScope(batch) > 0
          )
        : false;
    if (!candidates.length && !manuallySelectedStockAvailable) {
      throw allocationError('Selected MRP price group is no longer available');
    }
  }
  const candidatesById = new Map(
    candidates.map((batch) => [Number(batch.id), batch])
  );
  const paidByBatch = new Map();

  if (Array.isArray(manualAllocations) && manualAllocations.length > 0) {
    const requestedAllocations = manualAllocations.map((allocation) => ({
      batchId: Number(allocation.batchId),
      quantity: round3(Number(allocation.quantity)),
    }));
    if (requestedAllocations.some((allocation) =>
      !Number.isInteger(allocation.batchId) ||
      !Number.isFinite(allocation.quantity) ||
      allocation.quantity <= 0
    )) {
      throw allocationError('Manual batch allocations require a batchId and positive quantity');
    }
    const manuallyAllocatedPaid = round3(
      requestedAllocations.reduce((sum, allocation) => sum + allocation.quantity, 0)
    );
    if (Math.abs(manuallyAllocatedPaid - paid) > 0.001) {
      throw allocationError('Manual batch allocations must equal the paid quantity');
    }
    for (const allocation of requestedAllocations) {
      const batch = candidatesById.get(allocation.batchId);
      if (!batch) {
        throw allocationError('A selected batch does not belong to this product or has no available stock');
      }
      const nextPaid = round3(
        Number(paidByBatch.get(allocation.batchId) || 0) + allocation.quantity
      );
      if (availableInScope(batch) < nextPaid) {
        throw allocationError(`Insufficient stock in batch ${batch.batchNumber}`);
      }
      paidByBatch.set(allocation.batchId, nextPaid);
    }
  } else if (manualBatchId !== undefined && manualBatchId !== null) {
    const selectedBatchId = Number(manualBatchId);
    const selectedBatch = candidatesById.get(selectedBatchId);
    if (!Number.isInteger(selectedBatchId) || !selectedBatch) {
      throw allocationError('The selected batch does not belong to this product or has no available stock');
    }
    if (availableInScope(selectedBatch) < paid) {
      throw allocationError(`Insufficient stock in batch ${selectedBatch.batchNumber}`);
    }
    if (paid > 0) paidByBatch.set(selectedBatchId, paid);
  } else {
    let paidRemaining = paid;
    for (const batch of candidates) {
      if (paidRemaining <= 0) break;
      const quantity = round3(Math.min(
        availableInScope(batch),
        paidRemaining,
      ));
      if (quantity > 0) {
        paidByBatch.set(Number(batch.id), quantity);
        paidRemaining = round3(paidRemaining - quantity);
      }
    }
    if (paidRemaining > 0.001) {
      throw allocationError(`Insufficient available batch stock for product ${productId}`);
    }
  }

  let freeRemaining = round3(requested - paid);
  const freeByBatch = new Map();
  for (const batch of candidates) {
    if (freeRemaining <= 0) break;
    const batchId = Number(batch.id);
    const availableAfterPaid = round3(
      availableInScope(batch) - Number(paidByBatch.get(batchId) || 0)
    );
    const freeQuantity = round3(Math.min(availableAfterPaid, freeRemaining));
    if (freeQuantity > 0) {
      freeByBatch.set(batchId, freeQuantity);
      freeRemaining = round3(freeRemaining - freeQuantity);
    }
  }
  if (freeRemaining > 0.001) {
    throw allocationError(`Insufficient available batch stock for product ${productId}`);
  }

  const allocations = [];
  for (const batch of candidates) {
    const batchId = Number(batch.id);
    const paidQuantity = Number(paidByBatch.get(batchId) || 0);
    const freeQuantity = Number(freeByBatch.get(batchId) || 0);
    const quantity = round3(paidQuantity + freeQuantity);
    if (quantity <= 0) continue;

    const available = availableInScope(batch);
    if (available < quantity) {
      throw allocationError(`Insufficient stock in batch ${batch.batchNumber}`);
    }
    const nextAvailable = round3(available - quantity);
    if (!warehouseStockOnly) {
      await batch.update(
        { availableQuantity: nextAvailable, quantity: nextAvailable },
        { transaction }
      );
    }
    allocations.push({ batch, quantity, paidQuantity, freeQuantity });
  }

  return allocations;
};

const restoreBatchStock = async ({ batchId, quantity, transaction }) => {
  const batch = await ProductBatch.findByPk(batchId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!batch) {
    throw allocationError(`Batch not found: ${batchId}`);
  }
  const nextAvailable = round3(Number(batch.availableQuantity || 0) + Number(quantity));
  await batch.update(
    { availableQuantity: nextAvailable, quantity: nextAvailable },
    { transaction }
  );
  return batch;
};

module.exports = {
  allocateBatchStock,
  getFifoPaidBatchIds,
  receivePurchaseBatch,
  restoreBatchStock,
};
