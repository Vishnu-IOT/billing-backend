'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getLinkableQuantity,
  linkQuickSaleAliasStock,
  restoreQuickSaleAliasStock,
  restoreQuickSaleAliasReturnedStock,
  deductQuickSaleAliasSoldStock,
} = require('../utils/quickSaleLinking');

function fixture({
  availableQuantity = 10,
  stockQuantity = 10,
  quantitySold = 5,
  quantityReturned = 2,
  expiryDate = null,
  batchFound = true,
  warehouseStockEnabled = false,
} = {}) {
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const batch = {
    id: 20,
    productId: 10,
    companyId: 1,
    batchNumber: 'B-20',
    expiryDate,
    availableQuantity,
    update: async function update(values) {
      Object.assign(this, values);
    },
  };
  const product = {
    id: 10,
    stockQuantity,
    baseUnit: 'PCS',
    update: async function update(values) {
      Object.assign(this, values);
    },
  };
  const movements = [];
  const warehouseAdjustments = [];
  const dependencies = {
    db: {
      query: async () => [{ quantitySold, quantityReturned }],
    },
    ProductModel: {
      findByPk: async () => product,
    },
    Batch: {
      findOne: async (options) => {
        assert.equal(options.where.productId, 10);
        assert.equal(options.where.companyId, 1);
        assert.equal(options.lock, 'UPDATE');
        return batchFound ? batch : null;
      },
      sum: async () => batch.availableQuantity,
    },
    Movement: {
      create: async (movement) => movements.push(movement),
    },
    Settings: {
      findOne: async () => ({ warehouseStockEnabled }),
    },
    Warehouse: {
      findOne: async ({ where }) => ({ id: where.id }),
    },
    adjustWarehouseBatchStock: async (adjustment) => warehouseAdjustments.push(adjustment),
  };
  const alias = {
    id: 5,
    mappingStatus: 'UNLINKED',
    linkedProductId: null,
    linkedWarehouseId: null,
    linkedQuantity: 0,
    update: async function update(values) {
      Object.assign(this, values);
    },
  };
  return { alias, batch, product, movements, warehouseAdjustments, transaction, dependencies };
}

test('Quick Sale reconciliation excludes sales invoices that were cancelled', async () => {
  let query;
  const quantity = await getLinkableQuantity(5, 1, null, {
    query: async (sql, options) => {
      query = { sql, options };
      return [{ quantitySold: 5, quantityReturned: 2 }];
    },
  });

  assert.equal(quantity, 3);
  assert.match(query.sql, /paymentStatus IS NULL OR s\.paymentStatus <> 'Cancelled'/);
  assert.deepEqual(query.options.replacements, { aliasId: 5, companyId: 1 });
});

test('links a Quick Sale alias to the chosen batch and deducts net sold quantity once', async () => {
  const state = fixture();
  const changes = await linkQuickSaleAliasStock({
    alias: state.alias,
    productId: 10,
    batchId: 20,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(changes.linkedProductId, 10);
  assert.equal(changes.linkedProductBatchId, 20);
  assert.equal(changes.linkedQuantity, 3);
  assert.equal(changes.mappedBy, 7);
  assert.equal(state.batch.availableQuantity, 7);
  assert.equal(state.batch.quantity, 7);
  assert.equal(state.product.stockQuantity, 7);
  assert.equal(state.movements.length, 1);
  assert.equal(state.movements[0].movementType, 'SALE');
  assert.equal(state.movements[0].quantity, 3);
  assert.equal(state.movements[0].batchId, 20);
});

test('does not change stock when a selected batch has insufficient stock', async () => {
  const state = fixture({ availableQuantity: 2 });
  await assert.rejects(
    linkQuickSaleAliasStock({
      alias: state.alias,
      productId: 10,
      batchId: 20,
      companyId: 1,
      actorUserId: 7,
      transaction: state.transaction,
    }, state.dependencies),
    { status: 409 },
  );
  assert.equal(state.batch.availableQuantity, 2);
  assert.equal(state.product.stockQuantity, 10);
  assert.equal(state.movements.length, 0);
});

test('rejects expired or foreign-company batches without changing inventory', async () => {
  const expired = fixture({ expiryDate: '2000-01-01' });
  await assert.rejects(
    linkQuickSaleAliasStock({
      alias: expired.alias,
      productId: 10,
      batchId: 20,
      companyId: 1,
      actorUserId: 7,
      transaction: expired.transaction,
    }, expired.dependencies),
    /has expired/,
  );

  const foreign = fixture({ batchFound: false });
  await assert.rejects(
    linkQuickSaleAliasStock({
      alias: foreign.alias,
      productId: 10,
      batchId: 20,
      companyId: 1,
      actorUserId: 7,
      transaction: foreign.transaction,
    }, foreign.dependencies),
    /does not belong/,
  );
  assert.equal(expired.batch.availableQuantity, 10);
  assert.equal(foreign.product.stockQuantity, 10);
});

test('rejects a second mapping attempt without deducting stock again', async () => {
  const state = fixture();
  state.alias.mappingStatus = 'LINKED';
  state.alias.linkedProductId = 10;

  await assert.rejects(
    linkQuickSaleAliasStock({
      alias: state.alias,
      productId: 10,
      batchId: 20,
      companyId: 1,
      actorUserId: 7,
      transaction: state.transaction,
    }, state.dependencies),
    { status: 409 },
  );
  assert.equal(state.batch.availableQuantity, 10);
  assert.equal(state.product.stockQuantity, 10);
  assert.equal(state.movements.length, 0);
});

test('allows an alias with no unreturned sales to map without changing inventory', async () => {
  const state = fixture({ quantitySold: 2, quantityReturned: 2 });
  const changes = await linkQuickSaleAliasStock({
    alias: state.alias,
    productId: 10,
    batchId: 20,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(changes.linkedQuantity, 0);
  assert.equal(state.batch.availableQuantity, 10);
  assert.equal(state.product.stockQuantity, 10);
  assert.equal(state.movements.length, 0);
});

test('links Quick Sale stock through the selected warehouse balance when warehouse mode is enabled', async () => {
  const state = fixture({ warehouseStockEnabled: true });
  const changes = await linkQuickSaleAliasStock({
    alias: state.alias,
    productId: 10,
    batchId: 20,
    warehouseId: 3,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(changes.linkedWarehouseId, 3);
  assert.equal(state.warehouseAdjustments.length, 1);
  assert.equal(state.warehouseAdjustments[0].quantityDelta, -3);
  assert.equal(state.warehouseAdjustments[0].warehouseId, 3);
  assert.equal(state.movements.length, 0);
});

test('unlink restores the original batch and product stock in one reversal movement', async () => {
  const state = fixture({ availableQuantity: 7, stockQuantity: 7 });
  state.alias.mappingStatus = 'LINKED';
  state.alias.linkedProductId = 10;
  state.alias.linkedProductBatchId = 20;
  state.alias.linkedQuantity = 3;
  const updates = await restoreQuickSaleAliasStock({
    alias: state.alias,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
    reason: 'Corrected product selection',
  }, state.dependencies);

  assert.equal(state.batch.availableQuantity, 10);
  assert.equal(state.product.stockQuantity, 10);
  assert.equal(state.movements[0].movementType, 'RETURN');
  assert.equal(state.movements[0].quantity, 3);
  assert.equal(updates.linkedProductBatchId, null);
  assert.equal(updates.linkedQuantity, 0);
  assert.equal(updates.reason, 'Corrected product selection');
});

test('unlink restores stock through the warehouse used for the original Quick Sale link', async () => {
  const state = fixture({ warehouseStockEnabled: true });
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedWarehouseId: 3,
    linkedQuantity: 3,
  });
  const updates = await restoreQuickSaleAliasStock({
    alias: state.alias,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
    reason: 'Corrected product selection',
  }, state.dependencies);

  assert.equal(state.warehouseAdjustments.length, 1);
  assert.equal(state.warehouseAdjustments[0].quantityDelta, 3);
  assert.equal(state.warehouseAdjustments[0].warehouseId, 3);
  assert.equal(state.movements.length, 0);
  assert.equal(updates.linkedWarehouseId, null);
});

test('Quick Sale return restores legacy batch stock and reduces linked quantity', async () => {
  const state = fixture({ availableQuantity: 7, stockQuantity: 7 });
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedWarehouseId: 1,
    linkedQuantity: 3,
  });

  const result = await restoreQuickSaleAliasReturnedStock({
    alias: state.alias,
    quantity: 2,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(result.linkedQuantity, 1);
  assert.equal(state.alias.linkedQuantity, 1);
  assert.equal(state.batch.availableQuantity, 9);
  assert.equal(state.product.stockQuantity, 9);
  assert.equal(state.movements[0].movementType, 'RETURN');
  assert.equal(state.movements[0].referenceType, 'QuickSaleReturn');
});

test('Quick Sale return restores the original warehouse batch when warehouse mode is enabled', async () => {
  const state = fixture({ warehouseStockEnabled: true });
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedWarehouseId: 3,
    linkedQuantity: 3,
  });

  const result = await restoreQuickSaleAliasReturnedStock({
    alias: state.alias,
    quantity: 1,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(result.linkedQuantity, 2);
  assert.equal(state.warehouseAdjustments.length, 1);
  assert.equal(state.warehouseAdjustments[0].quantityDelta, 1);
  assert.equal(state.warehouseAdjustments[0].warehouseId, 3);
  assert.equal(state.movements.length, 0);
});

test('Quick Sale return cannot restore more stock than the alias reconciliation quantity', async () => {
  const state = fixture();
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedQuantity: 1,
  });

  await assert.rejects(
    restoreQuickSaleAliasReturnedStock({
      alias: state.alias,
      quantity: 2,
      companyId: 1,
      actorUserId: 7,
      transaction: state.transaction,
    }, state.dependencies),
    { status: 409 },
  );
  assert.equal(state.batch.availableQuantity, 10);
  assert.equal(state.product.stockQuantity, 10);
  assert.equal(state.movements.length, 0);
});

test('editing a linked Quick Sale sale deducts only the added quantity', async () => {
  const state = fixture({ availableQuantity: 10, stockQuantity: 10 });
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedWarehouseId: 1,
    linkedQuantity: 3,
  });

  const result = await deductQuickSaleAliasSoldStock({
    alias: state.alias,
    quantity: 2,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
    referenceId: '44',
  }, state.dependencies);

  assert.equal(result.linkedQuantity, 5);
  assert.equal(state.alias.linkedQuantity, 5);
  assert.equal(state.batch.availableQuantity, 8);
  assert.equal(state.product.stockQuantity, 8);
  assert.equal(state.movements[0].movementType, 'SALE');
  assert.equal(state.movements[0].referenceType, 'QuickSaleSaleEdit');
  assert.equal(state.movements[0].referenceId, '44');
});

test('editing a linked Quick Sale sale deducts added quantity from the original warehouse', async () => {
  const state = fixture({ warehouseStockEnabled: true });
  Object.assign(state.alias, {
    mappingStatus: 'LINKED',
    linkedProductId: 10,
    linkedProductBatchId: 20,
    linkedWarehouseId: 3,
    linkedQuantity: 3,
  });

  await deductQuickSaleAliasSoldStock({
    alias: state.alias,
    quantity: 2,
    companyId: 1,
    actorUserId: 7,
    transaction: state.transaction,
  }, state.dependencies);

  assert.equal(state.warehouseAdjustments.length, 1);
  assert.equal(state.warehouseAdjustments[0].quantityDelta, -2);
  assert.equal(state.warehouseAdjustments[0].warehouseId, 3);
  assert.equal(state.alias.linkedQuantity, 5);
});
