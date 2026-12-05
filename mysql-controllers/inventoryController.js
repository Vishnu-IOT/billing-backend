const StockMovement = require('../mysql-models/StockMovement');
const StockTransfer = require('../mysql-models/StockTransfer');
const StockTransferItem = require('../mysql-models/StockTransferItem');
const Product = require('../mysql-models/Product');
const Warehouse = require('../mysql-models/Warehouse');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');
const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');
const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');
const ProductBatch = require('../mysql-models/ProductBatch');
const { adjustWarehouseBatchStock } = require('../utils/warehouseInventory');
const sequelize = require('../config/sqldb');
const { normalizeProductQuantity } = require('../utils/productQuantity');
const { Op } = require('sequelize');

const getCompanyId = (req) => Number(req.user && req.user.companyId);
const validCompanyId = (value) => Number.isInteger(value) && value > 0;

// Get Stock Ledger audit logs
const getStockLedger = async (req, res) => {
  try {
    const companyId = getCompanyId(req);
    if (!validCompanyId(companyId)) {
      return res.status(401).json({ message: 'A valid authenticated company is required' });
    }
    const { productId, warehouseId } = req.query;
    const requestedLimit = Number.parseInt(req.query.limit, 10) || 50;
    const where = { companyId };
    if (productId) where.productId = productId;
    if (warehouseId) where.warehouseId = warehouseId;

    const movements = await StockMovement.findAll({
      where,
      include: [
        { model: Product, attributes: ['id', 'name', 'sku', 'barcode'] },
        { model: Warehouse, attributes: ['id', 'name', 'code'] },
      ],
      order: [['createdAt', 'DESC']],
      limit: Math.min(Math.max(requestedLimit, 1), 2000),
    });

    return res.status(200).json({
      success: true,
      data: movements,
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// Get Low Stock / Reorder Alerts
const getReorderAlerts = async (req, res) => {
  try {
    const companyId = getCompanyId(req);
    if (!validCompanyId(companyId)) {
      return res.status(401).json({ message: 'A valid authenticated company is required' });
    }
    const inventory = await CompanyProductInventory.findAll({
      where: { companyId },
      include: [{ model: Product }],
      order: [['stockQuantity', 'ASC']],
    });
    const products = inventory
      .filter((entry) => Number(entry.stockQuantity) <= Number(entry.Product?.reorderLevel))
      .map((entry) => ({
        ...entry.Product.toJSON(),
        stockQuantity: Number(entry.stockQuantity),
      }));

    return res.status(200).json({
      success: true,
      data: products,
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// Get all Stock Transfers
const getTransfers = async (req, res) => {
  try {
    const companyId = getCompanyId(req);
    if (!validCompanyId(companyId)) {
      return res.status(401).json({ message: 'A valid authenticated company is required' });
    }
    const transfers = await StockTransfer.findAll({
      where: { companyId },
      include: [
        { model: Warehouse, as: 'FromWarehouse', attributes: ['id', 'name', 'code'] },
        { model: Warehouse, as: 'ToWarehouse', attributes: ['id', 'name', 'code'] },
        {
          model: StockTransferItem,
          as: 'items',
          include: [{ model: Product, attributes: ['id', 'name', 'sku'] }],
        },
      ],
      order: [['createdAt', 'DESC']],
    });

    return res.status(200).json({
      success: true,
      data: transfers,
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

// Create new Stock Transfer (Draft)
const createTransfer = async (req, res) => {
  const companyId = getCompanyId(req);
  if (!validCompanyId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const { fromWarehouseId, toWarehouseId, transferDate, notes, items } = req.body;

    if (!Number.isInteger(Number(fromWarehouseId)) || !Number.isInteger(Number(toWarehouseId)) || !items || !items.length) {
      await transaction.rollback();
      return res.status(400).json({ message: 'Source warehouse, destination warehouse, and items are required' });
    }

    if (Number(fromWarehouseId) === Number(toWarehouseId)) {
      await transaction.rollback();
      return res.status(400).json({ message: 'Source and destination warehouse cannot be the same' });
    }

    const settings = await CompanyInventorySettings.findOne({
      where: { companyId },
      transaction,
    });
    const warehouseStockEnabled = Boolean(settings && settings.warehouseStockEnabled);
    const warehouses = await Warehouse.findAll({
      where: {
        id: [Number(fromWarehouseId), Number(toWarehouseId)],
        companyId,
        isActive: true,
      },
      transaction,
    });
    if (warehouses.length !== 2) {
      throw Object.assign(new Error('Both warehouses must be active and belong to your company'), { statusCode: 400 });
    }

    const normalizedItems = [];
    for (const item of items) {
      const product = await Product.findByPk(item.productId, {
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!product) {
        throw new Error(`Product not found: ${item.productId}`);
      }
      const quantity = normalizeProductQuantity(
        {
          quantity: item.quantitySent,
          quantityUnit: item.quantityUnit ?? item.unit,
        },
        product
      );
      if (Number(product.stockQuantity || 0) < quantity.quantity) {
        throw Object.assign(new Error(`Insufficient aggregate stock for product ${product.name}`), { statusCode: 400 });
      }
      normalizedItems.push({ item, product, quantity });
    }

    const transferNumber = `TRF-${Date.now().toString().slice(-6)}`;
    const totalQuantity = normalizedItems.reduce(
      (sum, entry) => sum + entry.quantity.quantity,
      0
    );

    const transfer = await StockTransfer.create(
      {
        transferNumber,
        companyId,
        fromWarehouseId: Number(fromWarehouseId),
        toWarehouseId: Number(toWarehouseId),
        transferDate: transferDate || new Date(),
        notes: notes || '',
        status: 'DISPATCHED',
        totalQuantity,
      },
      { transaction }
    );

    for (const { item, product, quantity } of normalizedItems) {
      if (!warehouseStockEnabled) {
        await StockTransferItem.create(
          {
            stockTransferId: transfer.id,
            productId: item.productId,
            quantitySent: quantity.quantity,
            quantityReceived: 0,
            quantityUnit: quantity.quantityUnit,
          },
          { transaction }
        );
        await product.decrement('stockQuantity', { by: quantity.quantity, transaction });
        await StockMovement.create(
          {
            companyId,
            warehouseId: fromWarehouseId,
            productId: item.productId,
            movementType: 'TRANSFER_OUT',
            quantity: -quantity.quantity,
            quantityUnit: quantity.quantityUnit,
            referenceType: 'StockTransfer',
            referenceId: transfer.transferNumber,
            notes: `Transfer dispatched to warehouse #${toWarehouseId}`,
          },
          { transaction }
        );
        continue;
      }

      const sourceBalances = await WarehouseStockBalance.findAll({
        where: {
          companyId,
          warehouseId: Number(fromWarehouseId),
          productId: Number(item.productId),
          availableQuantity: { [Op.gt]: 0 },
        },
        include: [{ model: ProductBatch }],
        order: [['productBatchId', 'ASC'], ['id', 'ASC']],
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      let remaining = quantity.quantity;
      for (const balance of sourceBalances) {
        if (remaining <= 0.001) break;
        const batch = balance.ProductBatch;
        if (balance.productBatchId && !batch) continue;
        const expiryDate = batch?.expiryDate
          ? String(batch.expiryDate).slice(0, 10)
          : '';
        if (expiryDate && expiryDate < new Date().toISOString().slice(0, 10)) continue;
        const allocated = Math.round(
          Math.min(Number(balance.availableQuantity), remaining) * 1000
        ) / 1000;
        if (allocated <= 0) continue;
        await adjustWarehouseBatchStock({
          companyId,
          warehouseId: Number(fromWarehouseId),
          productId: Number(item.productId),
          productBatchId: balance.productBatchId,
          quantityDelta: -allocated,
          movementType: 'TRANSFER_OUT',
          referenceType: 'StockTransfer',
          referenceId: transfer.transferNumber,
          notes: `Transfer dispatched to warehouse #${toWarehouseId}`,
          performedBy: req.user.id,
          transaction,
        });
        await StockTransferItem.create({
          stockTransferId: transfer.id,
          productId: Number(item.productId),
          productBatchId: balance.productBatchId,
          quantitySent: allocated,
          quantityReceived: 0,
          quantityUnit: quantity.quantityUnit,
        }, { transaction });
        remaining = Math.round((remaining - allocated) * 1000) / 1000;
      }
      if (remaining > 0.001) {
        throw Object.assign(
          new Error(`Insufficient warehouse stock for product ${product.name}; short by ${remaining}`),
          { statusCode: 400 }
        );
      }
    }

    await transaction.commit();

    return res.status(201).json({
      success: true,
      message: 'Stock transfer dispatched successfully',
      data: transfer,
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(error.statusCode || (error.code === 'INVALID_PRODUCT_QUANTITY' ? 400 : 500)).json({ message: error.message });
  }
};

// Receive Stock Transfer at Destination Warehouse
const receiveTransfer = async (req, res) => {
  const companyId = getCompanyId(req);
  if (!validCompanyId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const settings = await CompanyInventorySettings.findOne({
      where: { companyId },
      transaction,
    });
    const warehouseStockEnabled = Boolean(settings && settings.warehouseStockEnabled);
    const transfer = await StockTransfer.findOne({
      where: { id, companyId },
      include: [{ model: StockTransferItem, as: 'items' }],
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });

    if (!transfer) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Stock transfer not found' });
    }

    if (transfer.status === 'RECEIVED') {
      await transaction.rollback();
      return res.status(400).json({ message: 'Stock transfer is already received' });
    }

    if (warehouseStockEnabled) {
      if (transfer.status !== 'DISPATCHED') {
        throw Object.assign(new Error('Only dispatched transfers can be received'), { statusCode: 400 });
      }
      for (const item of transfer.items) {
        const qty = Number(item.quantitySent);
        await adjustWarehouseBatchStock({
          companyId,
          warehouseId: Number(transfer.toWarehouseId),
          productId: Number(item.productId),
          productBatchId: item.productBatchId,
          quantityDelta: qty,
          movementType: 'TRANSFER_IN',
          referenceType: 'StockTransfer',
          referenceId: transfer.transferNumber,
          notes: `Transfer received from warehouse #${transfer.fromWarehouseId}`,
          performedBy: req.user.id,
          transaction,
        });
        await item.update({ quantityReceived: qty }, { transaction });
      }
      await transfer.update({ status: 'RECEIVED' }, { transaction });
      await transaction.commit();
      return res.status(200).json({
        success: true,
        message: 'Stock transfer received into the destination warehouse',
      });
    }

    for (const item of transfer.items) {
      const qty = Number(item.quantitySent);
      await item.update({ quantityReceived: qty }, { transaction });

      // Add stock to destination
      const product = await Product.findByPk(item.productId, { transaction });
      if (product) {
        await product.increment('stockQuantity', { by: qty, transaction });
      }

      // Log Stock Movement IN
      await StockMovement.create(
        {
          companyId,
          warehouseId: transfer.toWarehouseId,
          productId: item.productId,
          movementType: 'TRANSFER_IN',
          quantity: qty,
          quantityUnit: item.quantityUnit,
          referenceType: 'StockTransfer',
          referenceId: transfer.transferNumber,
          notes: `Transfer received from warehouse #${transfer.fromWarehouseId}`,
        },
        { transaction }
      );
    }

    await transfer.update({ status: 'RECEIVED' }, { transaction });
    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: 'Stock transfer received and added to inventory',
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return res.status(error.statusCode || 500).json({ message: error.message });
  }
};

module.exports = {
  getStockLedger,
  getReorderAlerts,
  getTransfers,
  createTransfer,
  receiveTransfer,
};
