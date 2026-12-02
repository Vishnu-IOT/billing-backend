'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  linkQuickSaleAliasStock,
  restoreQuickSaleAliasStock,
} = require('../utils/quickSaleLinking');

function fixture({
  availableQuantity = 10,
  stockQuantity = 10,
  quantitySold = 5,
  quantityReturned = 2,
  expiryDate = null,
  batchFound = true,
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
  };
  const alias = {
    id: 5,
    mappingStatus: 'UNLINKED',
    linkedProductId: null,
  };
  return { alias, batch, product, movements, transaction, dependencies };
}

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
