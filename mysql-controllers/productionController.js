'use strict';

const sequelize = require('../config/sqldb');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');
const ProductionOrder = require('../mysql-models/ProductionOrder');
const ProductionOrderInput = require('../mysql-models/ProductionOrderInput');
const ProductionOrderOutput = require('../mysql-models/ProductionOrderOutput');
const ProductionRecipe = require('../mysql-models/ProductionRecipe');
const ProductionRecipeItem = require('../mysql-models/ProductionRecipeItem');
const Product = require('../mysql-models/Product');
const ProductBatch = require('../mysql-models/ProductBatch');
const Warehouse = require('../mysql-models/Warehouse');
const WarehouseStockBalance = require('../mysql-models/WarehouseStockBalance');
const { adjustWarehouseBatchStock } = require('../utils/warehouseInventory');
const { normalizeProductQuantity } = require('../utils/productQuantity');

const round3 = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const round4 = (value) => Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
const positiveId = (value) => Number.isInteger(Number(value)) && Number(value) > 0;
const positiveQuantity = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const controllerError = (message, status = 400) => Object.assign(new Error(message), { status });
const companyFor = (req) => Number(req.user?.companyId);
const errorResponse = (res, error) => res.status(
  error.status ||
  (error.code === 'INVALID_PRODUCT_QUANTITY' ? 400 : 500)
).json({ message: error.message });

const productQuantity = (product, quantity, quantityUnit) =>
  normalizeProductQuantity({ quantity, quantityUnit }, product);

const assertProductionAccess = async (companyId, warehouseId, transaction) => {
  const settings = await CompanyInventorySettings.findOne({
    where: { companyId },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  if (!settings?.warehouseStockEnabled) {
    throw controllerError('Enable warehouse stock before managing production orders', 409);
  }
  const warehouse = await Warehouse.findOne({
    where: { id: warehouseId, companyId, isActive: true },
    transaction,
    lock: transaction.LOCK && transaction.LOCK.UPDATE,
  });
  if (!warehouse) {
    throw controllerError('Select an active warehouse belonging to your company', 400);
  }
};

const getProductionRecipes = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  try {
    const recipes = await ProductionRecipe.findAll({
      where: { companyId },
      include: [
        { model: Product, as: 'finishedProduct', attributes: ['id', 'name', 'baseUnit'] },
        {
          model: ProductionRecipeItem,
          as: 'items',
          include: [{ model: Product, attributes: ['id', 'name', 'baseUnit'] }],
        },
      ],
      order: [['name', 'ASC'], ['version', 'DESC']],
    });
    return res.status(200).json({ success: true, data: recipes });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const createProductionRecipe = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const name = String(req.body?.name || '').trim();
    const finishedProductId = Number(req.body?.finishedProductId);
    const items = req.body?.items;
    if (!name || name.length > 160 || !positiveId(finishedProductId) || !Array.isArray(items) || !items.length) {
      throw controllerError('Recipe name, finished product, and at least one ingredient are required');
    }
    const finishedProduct = await Product.findByPk(finishedProductId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!finishedProduct) throw controllerError('Finished product was not found', 404);
    const yieldQuantity = productQuantity(
      finishedProduct,
      req.body.yieldQuantity,
      req.body.yieldUnit || finishedProduct.baseUnit,
    );
    const seenProducts = new Set();
    const recipeItems = [];
    for (const [index, item] of items.entries()) {
      const productId = Number(item?.productId);
      if (!positiveId(productId) || productId === finishedProductId || seenProducts.has(productId)) {
        throw controllerError('Ingredients must be valid, unique products and cannot be the finished product');
      }
      seenProducts.add(productId);
      const product = await Product.findByPk(productId, {
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!product) throw controllerError(`Ingredient product ${productId} was not found`, 404);
      const quantity = productQuantity(
        product,
        item.quantityPerYield,
        item.quantityUnit || product.baseUnit,
      );
      recipeItems.push({
        productId,
        quantityPerYield: quantity.quantity,
        quantityUnit: quantity.quantityUnit,
        itemOrder: Number.isInteger(Number(item.itemOrder)) ? Number(item.itemOrder) : index,
      });
    }
    const previousVersion = await ProductionRecipe.findOne({
      where: { companyId, name },
      order: [['version', 'DESC']],
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (previousVersion) {
      await previousVersion.update({ status: 'ARCHIVED' }, { transaction });
    }
    const recipe = await ProductionRecipe.create({
      companyId,
      name,
      finishedProductId,
      yieldQuantity: yieldQuantity.quantity,
      yieldUnit: yieldQuantity.quantityUnit,
      version: Number(previousVersion?.version || 0) + 1,
      status: 'ACTIVE',
      notes: String(req.body.notes || '').trim() || null,
    }, { transaction });
    await ProductionRecipeItem.bulkCreate(
      recipeItems.map((item) => ({ ...item, recipeId: recipe.id })),
      { transaction },
    );
    await transaction.commit();
    return res.status(201).json({ success: true, data: recipe });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

const listProductionOrders = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  try {
    const orders = await ProductionOrder.findAll({
      where: { companyId },
      include: [
        { model: Product, attributes: ['id', 'name', 'baseUnit'] },
        { model: Warehouse, attributes: ['id', 'name', 'code'] },
        {
          model: ProductionOrderInput,
          as: 'inputs',
          include: [
            { model: Product, attributes: ['id', 'name', 'baseUnit'] },
            { model: ProductBatch, attributes: ['id', 'batchNumber', 'expiryDate'] },
          ],
        },
        {
          model: ProductionOrderOutput,
          as: 'outputs',
          include: [
            { model: Product, attributes: ['id', 'name', 'baseUnit'] },
            { model: ProductBatch, attributes: ['id', 'batchNumber', 'expiryDate'] },
          ],
        },
      ],
      order: [['createdAt', 'DESC']],
      limit: Math.min(Math.max(Number(req.query.limit) || 100, 1), 500),
    });
    return res.status(200).json({ success: true, data: orders });
  } catch (error) {
    return errorResponse(res, error);
  }
};

const createProductionOrder = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const warehouseId = Number(req.body?.warehouseId);
    const recipeId = req.body?.recipeId == null || req.body.recipeId === ''
      ? null
      : Number(req.body.recipeId);
    if (!positiveId(warehouseId) || (recipeId !== null && !positiveId(recipeId))) {
      throw controllerError('A valid warehouse and optional recipe are required');
    }
    await assertProductionAccess(companyId, warehouseId, transaction);
    const productId = Number(req.body?.productId);
    const product = await Product.findByPk(productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!product) throw controllerError('Finished product was not found', 404);
    const plannedQuantity = productQuantity(
      product,
      req.body?.plannedQuantity,
      req.body?.quantityUnit || product.baseUnit,
    );
    const recipe = recipeId === null
      ? null
      : await ProductionRecipe.findOne({
        where: { id: recipeId, companyId, status: 'ACTIVE' },
        include: [{ model: ProductionRecipeItem, as: 'items' }],
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
    if (recipeId !== null && !recipe) throw controllerError('Active recipe was not found', 404);
    if (recipe && Number(recipe.finishedProductId) !== productId) {
      throw controllerError('Recipe finished product does not match the production order');
    }
    const inputs = req.body?.inputs;
    if (!Array.isArray(inputs) || !inputs.length) {
      throw controllerError('Manually allocate ingredient quantities and batches for this order');
    }
    const normalizedInputs = [];
    const allocationTotals = new Map();
    for (const [index, input] of inputs.entries()) {
      const inputProductId = Number(input?.productId);
      if (!positiveId(inputProductId) || inputProductId === productId) {
        throw controllerError('Every production ingredient must be a valid product different from the output');
      }
      const inputProduct = await Product.findByPk(inputProductId, {
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!inputProduct) throw controllerError(`Ingredient product ${inputProductId} was not found`, 404);
      const quantity = productQuantity(
        inputProduct,
        input?.plannedQuantity ?? input?.quantity,
        input?.quantityUnit || inputProduct.baseUnit,
      );
      const batchId = input?.productBatchId == null || input.productBatchId === ''
        ? null
        : Number(input.productBatchId);
      if (batchId !== null && !positiveId(batchId)) {
        throw controllerError(`Ingredient ${inputProduct.name} has an invalid batch`);
      }
      if (batchId !== null) {
        const batch = await ProductBatch.findOne({
          where: { id: batchId, productId: inputProductId, companyId },
          transaction,
          lock: transaction.LOCK && transaction.LOCK.UPDATE,
        });
        if (!batch) {
          throw controllerError(`Selected batch for ${inputProduct.name} was not found`, 404);
        }
        const expiryDate = batch.expiryDate instanceof Date
          ? batch.expiryDate.toISOString().slice(0, 10)
          : String(batch.expiryDate || '').slice(0, 10);
        if (expiryDate && expiryDate < new Date().toISOString().slice(0, 10)) {
          throw controllerError(`Selected batch ${batch.batchNumber} has expired`, 409);
        }
      }
      const allocationKey = `${inputProductId}:${batchId ?? 'UNBATCHED'}`;
      allocationTotals.set(
        allocationKey,
        (allocationTotals.get(allocationKey) || 0) + quantity.quantity,
      );
      normalizedInputs.push({
        productId: inputProductId,
        productBatchId: batchId,
        plannedQuantity: quantity.quantity,
        consumedQuantity: 0,
        quantityUnit: quantity.quantityUnit,
        itemOrder: index,
      });
    }
    if (recipe) {
      const recipeItems = new Map(recipe.items.map((item) => [
        Number(item.productId),
        round3(Number(item.quantityPerYield) * plannedQuantity.quantity /
          Number(recipe.yieldQuantity)),
      ]));
      const allocated = new Map();
      for (const input of normalizedInputs) {
        allocated.set(
          input.productId,
          round3((allocated.get(input.productId) || 0) + input.plannedQuantity),
        );
      }
      if (
        allocated.size !== recipeItems.size ||
        [...recipeItems].some(([id, quantity]) =>
          Math.abs(Number(allocated.get(id) || 0) - quantity) > 0.001)
      ) {
        throw controllerError('Manually allocated ingredient quantities must match the recipe for the planned output');
      }
    }
    for (const [allocationKey, quantity] of allocationTotals) {
      const separator = allocationKey.indexOf(':');
      const allocatedProductId = Number(allocationKey.slice(0, separator));
      const batchKey = allocationKey.slice(separator + 1);
      const balance = await WarehouseStockBalance.findOne({
        where: {
          companyId,
          warehouseId,
          productId: allocatedProductId,
          productBatchId: batchKey === 'UNBATCHED' ? null : Number(batchKey),
        },
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!balance || Number(balance.availableQuantity || 0) + 0.001 < quantity) {
        throw controllerError(
          `Insufficient stock in the selected ${batchKey === 'UNBATCHED' ? 'unbatched balance' : `batch #${batchKey}`}`,
          409,
        );
      }
    }
    const orderNumber = `PROD-${companyId}-${Date.now()}-${require('crypto').randomUUID().slice(0, 8)}`;
    const order = await ProductionOrder.create({
      orderNumber,
      companyId,
      warehouseId,
      recipeId,
      productId,
      status: 'DRAFT',
      plannedQuantity: plannedQuantity.quantity,
      quantityUnit: plannedQuantity.quantityUnit,
      productionDate: validDate(req.body?.productionDate, 'Production date'),
      notes: String(req.body?.notes || '').trim() || null,
      createdBy: req.user?.id || null,
    }, { transaction });
    await ProductionOrderInput.bulkCreate(
      normalizedInputs.map(({ itemOrder, ...input }) => ({
        ...input,
        productionOrderId: order.id,
      })),
      { transaction },
    );
    await transaction.commit();
    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

const changeProductionOrderStatus = async (req, res, nextStatus) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const order = await ProductionOrder.findOne({
      where: { id: req.params.id, companyId },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!order) throw controllerError('Production order was not found', 404);
    await assertProductionAccess(companyId, order.warehouseId, transaction);
    if (order.status !== 'DRAFT' || nextStatus !== 'IN_PROGRESS') {
      throw controllerError('Only draft production orders can be started', 409);
    }
    await order.update({ status: nextStatus }, { transaction });
    await transaction.commit();
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

const validDate = (value, label) => {
  if (value == null || value === '') return null;
  const stringValue = String(value).slice(0, 10);
  const parsed = new Date(`${stringValue}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(stringValue) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== stringValue
  ) {
    throw controllerError(`${label} must be a valid YYYY-MM-DD date`);
  }
  return stringValue;
};

const completeProductionOrder = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const order = await ProductionOrder.findOne({
      where: { id: req.params.id, companyId },
      include: [{ model: ProductionOrderInput, as: 'inputs' }],
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!order) throw controllerError('Production order was not found', 404);
    await assertProductionAccess(companyId, order.warehouseId, transaction);
    if (order.status !== 'IN_PROGRESS') {
      throw controllerError('Only in-progress production orders can be completed', 409);
    }
    if (!Array.isArray(order.inputs) || order.inputs.length === 0) {
      throw controllerError('Production order has no recorded ingredient allocations', 409);
    }
    const outputProduct = await Product.findByPk(order.productId, {
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!outputProduct) throw controllerError('Finished product was not found', 404);
    const outputs = req.body?.outputs;
    if (!Array.isArray(outputs) || !outputs.length) {
      throw controllerError('Enter at least one finished-product batch');
    }

    const consumed = [];
    let totalInputCost = 0;
    for (const input of order.inputs || []) {
      const inputProduct = await Product.findByPk(input.productId, {
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (!inputProduct) throw controllerError(`Ingredient product ${input.productId} was not found`, 404);
      const quantity = Number(input.plannedQuantity);
      if (!positiveQuantity(quantity)) throw controllerError('Production input quantity is invalid', 409);
      let batch = null;
      if (input.productBatchId) {
        batch = await ProductBatch.findOne({
          where: {
            id: input.productBatchId,
            productId: input.productId,
            companyId,
          },
          transaction,
          lock: transaction.LOCK && transaction.LOCK.UPDATE,
        });
        if (!batch) throw controllerError(`Selected batch for ${inputProduct.name} is unavailable`, 409);
        const expiryDate = batch.expiryDate instanceof Date
          ? batch.expiryDate.toISOString().slice(0, 10)
          : String(batch.expiryDate || '').slice(0, 10);
        if (expiryDate && expiryDate < new Date().toISOString().slice(0, 10)) {
          throw controllerError(`Selected batch ${batch.batchNumber} has expired`, 409);
        }
      }
      const unitCost = Number(
        batch?.inventoryUnitCost ??
        batch?.purchasePrice ??
        inputProduct.unbatchedAverageCost ??
        inputProduct.purchasePrice ??
        0
      );
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        throw controllerError(`Cost for ingredient ${inputProduct.name} is invalid`, 409);
      }
      totalInputCost += unitCost * quantity;
      consumed.push({ input, inputProduct, batch, quantity, unitCost });
    }

    const outputEntries = [];
    let totalOutputQuantity = 0;
    const outputBatchNumbers = new Set();
    for (const output of outputs) {
      const quantity = productQuantity(
        outputProduct,
        output?.quantity,
        output?.quantityUnit || outputProduct.baseUnit,
      );
      const batchNumber = String(output?.batchNumber || '').trim();
      if (!batchNumber || batchNumber.length > 255 || outputBatchNumbers.has(batchNumber)) {
        throw controllerError('Each finished batch needs a unique batch number of 255 characters or fewer');
      }
      outputBatchNumbers.add(batchNumber);
      const existingBatch = await ProductBatch.findOne({
        where: { productId: outputProduct.id, companyId, batchNumber },
        transaction,
        lock: transaction.LOCK && transaction.LOCK.UPDATE,
      });
      if (existingBatch) throw controllerError(`Batch number ${batchNumber} already exists`, 409);
      const mfgDate = validDate(output.mfgDate, 'Manufacturing date');
      const expiryDate = validDate(output.expiryDate, 'Expiry date');
      if (mfgDate && expiryDate && expiryDate < mfgDate) {
        throw controllerError('Expiry date cannot be before manufacturing date');
      }
      const mrp = Number(output.mrp ?? outputProduct.MRP);
      const salePrice = Number(output.salePrice ?? outputProduct.salesPrice);
      if (
        !Number.isFinite(mrp) || mrp < 0 ||
        !Number.isFinite(salePrice) || salePrice < 0
      ) {
        throw controllerError(`Price details for finished batch ${batchNumber} are invalid`);
      }
      totalOutputQuantity = round3(totalOutputQuantity + quantity.quantity);
      outputEntries.push({
        quantity: quantity.quantity,
        quantityUnit: quantity.quantityUnit,
        batchNumber,
        mfgDate,
        expiryDate,
        mrp,
        salePrice,
      });
    }
    const actualQuantity = productQuantity(
      outputProduct,
      req.body?.actualQuantity ?? totalOutputQuantity,
      req.body?.quantityUnit || outputProduct.baseUnit,
    );
    if (Math.abs(totalOutputQuantity - actualQuantity.quantity) > 0.001) {
      throw controllerError('Actual quantity must equal the total quantity entered for finished batches');
    }
    const inventoryUnitCost = round4(totalInputCost / actualQuantity.quantity);

    for (const { input, inputProduct, batch, quantity } of consumed) {
      await adjustWarehouseBatchStock({
        companyId,
        warehouseId: order.warehouseId,
        productId: input.productId,
        productBatchId: input.productBatchId || null,
        quantityDelta: -quantity,
        movementType: 'PRODUCTION_CONSUME',
        referenceType: 'ProductionOrder',
        referenceId: order.orderNumber,
        notes: `Production input for ${order.orderNumber}`,
        performedBy: req.user?.id,
        transaction,
      });
      await input.update({ consumedQuantity: quantity }, { transaction });
      if (batch && Number(batch.productId) !== Number(inputProduct.id)) {
        throw controllerError('Selected ingredient batch does not match its product', 409);
      }
    }

    const createdOutputs = [];
    for (const output of outputEntries) {
      const batch = await ProductBatch.create({
        productId: outputProduct.id,
        companyId,
        batchNumber: output.batchNumber,
        mfgDate: output.mfgDate,
        expiryDate: output.expiryDate,
        quantity: 0,
        availableQuantity: 0,
        freeQuantity: 0,
        totalReceivedQuantity: output.quantity,
        purchasePrice: inventoryUnitCost,
        inventoryUnitCost,
        mrp: output.mrp,
        salePrice: output.salePrice,
        gstPercentage: Number(outputProduct.taxRate || 0),
      }, { transaction });
      await adjustWarehouseBatchStock({
        companyId,
        warehouseId: order.warehouseId,
        productId: outputProduct.id,
        productBatchId: batch.id,
        quantityDelta: output.quantity,
        movementType: 'PRODUCTION_OUTPUT',
        referenceType: 'ProductionOrder',
        referenceId: order.orderNumber,
        notes: `Finished goods from ${order.orderNumber}`,
        performedBy: req.user?.id,
        transaction,
      });
      createdOutputs.push(await ProductionOrderOutput.create({
        productionOrderId: order.id,
        productId: outputProduct.id,
        productBatchId: batch.id,
        quantity: output.quantity,
        quantityUnit: output.quantityUnit,
      }, { transaction }));
    }
    await order.update({
      status: 'COMPLETED',
      actualQuantity: actualQuantity.quantity,
      completedAt: new Date(),
    }, { transaction });
    await transaction.commit();
    return res.status(200).json({
      success: true,
      data: { ...order.toJSON(), outputs: createdOutputs },
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

const startProductionOrder = (req, res) =>
  changeProductionOrderStatus(req, res, 'IN_PROGRESS');

const cancelProductionOrder = async (req, res) => {
  const companyId = companyFor(req);
  if (!positiveId(companyId)) {
    return res.status(401).json({ message: 'A valid authenticated company is required' });
  }
  const transaction = await sequelize.transaction();
  try {
    const order = await ProductionOrder.findOne({
      where: { id: req.params.id, companyId },
      transaction,
      lock: transaction.LOCK && transaction.LOCK.UPDATE,
    });
    if (!order) throw controllerError('Production order was not found', 404);
    if (!['DRAFT', 'IN_PROGRESS'].includes(order.status)) {
      throw controllerError('Completed production orders cannot be cancelled', 409);
    }
    await order.update({ status: 'CANCELLED' }, { transaction });
    await transaction.commit();
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    return errorResponse(res, error);
  }
};

module.exports = {
  getProductionRecipes,
  createProductionRecipe,
  listProductionOrders,
  createProductionOrder,
  startProductionOrder,
  completeProductionOrder,
  cancelProductionOrder,
};
