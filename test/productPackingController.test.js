'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const controllerPath = path.resolve(
  __dirname,
  '../mysql-controllers/productPackingController.js'
);

const response = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const makeDependencies = (initialQuantity = 40) => {
  const transaction = {
    LOCK: { UPDATE: 'UPDATE' },
    finished: false,
    async commit() { this.finished = 'commit'; },
    async rollback() { this.finished = 'rollback'; },
  };
  const sourceProduct = {
    id: 5,
    name: 'Raw material',
    baseUnit: 'KG',
    unitType: 'WEIGHT',
    allowDecimalQuantity: true,
    purchasePrice: 2,
  };
  const finishedProducts = [
    { id: 11, name: '500 g pack', baseUnit: 'PCS', MRP: 10, salesPrice: 9, taxRate: '5', stockQuantity: 7 },
    { id: 12, name: '250 g pack', baseUnit: 'PCS', MRP: 7, salesPrice: 6, taxRate: '5' },
    { id: 13, name: '100 g pack', baseUnit: 'PCS', MRP: 4, salesPrice: 3, taxRate: '5' },
  ];
  const products = [sourceProduct, ...finishedProducts];
  const sourceBatch = {
    id: 51,
    productId: 5,
    companyId: 7,
    batchNumber: 'RAW-1',
    expiryDate: null,
    reconciliationStatus: 'VERIFIED',
    availableQuantity: initialQuantity,
    inventoryUnitCost: 2,
    update: async (values) => Object.assign(sourceBatch, values),
  };
  const batches = [sourceBatch];
  const movements = [];
  const outputRows = [];
  let orderValues;
  let nextBatchId = 100;
  const outputConfigs = [
    { finishedProductId: 11, rawQuantityPerPack: '0.500' },
    { finishedProductId: 12, rawQuantityPerPack: '0.250' },
    { finishedProductId: 13, rawQuantityPerPack: '0.100' },
  ];
  const order = {
    id: 71,
    outputs: outputRows,
    async update(values) { Object.assign(this, values); },
    toJSON() { return { ...orderValues, id: this.id, status: this.status }; },
  };

  const dependencies = {
    '../config/sqldb': { transaction: async () => transaction },
    '../mysql-models/CompanyProductInventory': {
      findOne: async ({ where }) => where.productId === 5
        ? { inventoryType: 'RAW_MATERIAL', isActive: true }
        : null,
      findAll: async ({ where }) => where.productId[Object.getOwnPropertySymbols(where.productId)[0]]
        .map((id) => ({ productId: Number(id), inventoryType: 'FINISHED_GOOD', allowDirectSale: true, isActive: true })),
      findOrCreate: async ({ defaults }) => [{
        ...defaults,
        update: async (values) => Object.assign(defaults, values),
      }, true],
    },
    '../mysql-models/InventoryMovement': {
      create: async (values) => {
        const movement = { id: movements.length + 1, ...values };
        movements.push(movement);
        return movement;
      },
      findOne: async ({ where }) => movements.find(
        (movement) => movement.idempotencyKey === where.idempotencyKey
      ) || null,
    },
    '../mysql-models/PackingOrder': {
      findOne: async ({ where }) => {
        if (where.idempotencyKey) {
          return orderValues?.idempotencyKey === where.idempotencyKey ? order : null;
        }
        return Number(where.id) === order.id && orderValues ? order : null;
      },
      create: async (values) => {
        orderValues = values;
        Object.assign(order, values);
        return order;
      },
    },
    '../mysql-models/PackingOrderOutput': {
      create: async (values) => {
        const row = { id: outputRows.length + 201, ...values, toJSON() { return { ...this }; } };
        outputRows.push(row);
        return row;
      },
    },
    '../mysql-models/Product': {
      findByPk: async (id) => products.find((product) => product.id === Number(id)) || null,
      findAll: async ({ where }) => {
        const idsSymbol = Object.getOwnPropertySymbols(where.id)[0];
        const ids = where.id[idsSymbol].map(Number);
        return products.filter((product) => ids.includes(product.id));
      },
      update: async (values, { where }) => {
        const product = products.find((entry) => Number(entry.id) === Number(where.id));
        if (product) Object.assign(product, values);
      },
    },
    '../mysql-models/ProductBatch': {
      findOne: async ({ where }) => {
        if (where.id != null) {
          return batches.find((batch) => Number(batch.id) === Number(where.id)) || null;
        }
        return null;
      },
      create: async (values) => {
        const batch = {
          id: nextBatchId++,
          ...values,
          update: async (updates) => Object.assign(batch, updates),
        };
        batches.push(batch);
        return batch;
      },
      update: async (values, { where }) => {
        batches
          .filter((batch) =>
            Number(batch.companyId) === Number(where.companyId) &&
            Number(batch.productId) === Number(where.productId) &&
            batch.reconciliationStatus === where.reconciliationStatus
          )
          .forEach((batch) => Object.assign(batch, values));
      },
      sum: async (field, { where }) => batches
        .filter((batch) =>
          Number(batch.productId) === Number(where.productId) &&
          batch.reconciliationStatus === where.reconciliationStatus
        )
        .reduce((total, batch) => total + Number(batch[field] || 0), 0),
    },
    '../mysql-models/ProductPackConfiguration': {
      findAll: async ({ where }) => {
        const idsSymbol = Object.getOwnPropertySymbols(where.finishedProductId)[0];
        const ids = where.finishedProductId[idsSymbol].map(Number);
        return outputConfigs.filter((configuration) =>
          ids.includes(Number(configuration.finishedProductId))
        );
      },
      findOne: async () => null,
      create: async (values) => values,
    },
    '../utils/productQuantity': require('../utils/productQuantity'),
  };
  return { dependencies, transaction, sourceBatch, batches, movements, outputRows, order, products };
};

const runWithControllerDependencies = async (dependencies, run) => {
  const originalLoad = Module._load;
  Module._load = function loadPackingDependencies(request, parent, isMain) {
    if (parent?.filename === controllerPath && Object.prototype.hasOwnProperty.call(dependencies, request)) {
      return dependencies[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[controllerPath];
    return await run(require(controllerPath));
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
};

test('packing consumes one raw batch and creates independent batches for multiple finished SKUs', async () => {
  const fixture = makeDependencies();
  await runWithControllerDependencies(fixture.dependencies, async ({ completePackingOrder }) => {
    const res = response();
    await completePackingOrder({
      user: { companyId: 7, id: 3 },
      body: {
        sourceProductBatchId: 51,
        idempotencyKey: 'pack-run-0001',
        outputs: [
          { finishedProductId: 11, quantity: 20, batchNumber: 'FG-500' },
          { finishedProductId: 12, quantity: 40, batchNumber: 'FG-250' },
          { finishedProductId: 13, quantity: 50, batchNumber: 'FG-100' },
        ],
      },
    }, res);

    assert.equal(res.statusCode, 201);
    assert.equal(fixture.transaction.finished, 'commit');
    assert.equal(fixture.sourceBatch.availableQuantity, 15);
    assert.deepEqual(
      fixture.batches.slice(1).map((batch) => ({
        productId: batch.productId,
        availableQuantity: batch.availableQuantity,
        reconciliationStatus: batch.reconciliationStatus,
      })),
      [
        { productId: 11, availableQuantity: 20, reconciliationStatus: 'VERIFIED' },
        { productId: 12, availableQuantity: 40, reconciliationStatus: 'VERIFIED' },
        { productId: 13, availableQuantity: 50, reconciliationStatus: 'VERIFIED' },
      ]
    );
    assert.equal(fixture.products.find((product) => product.id === 11).stockQuantity, 27);
    assert.equal(fixture.products.find((product) => product.id === 12).stockQuantity, 40);
    assert.deepEqual(
      fixture.movements.map(({ movementType, productId, quantityDelta }) => ({
        movementType,
        productId,
        quantityDelta,
      })),
      [
        { movementType: 'PACKING_CONSUMPTION', productId: 5, quantityDelta: -25 },
        { movementType: 'PACKING_OUTPUT', productId: 11, quantityDelta: 20 },
        { movementType: 'PACKING_OUTPUT', productId: 12, quantityDelta: 40 },
        { movementType: 'PACKING_OUTPUT', productId: 13, quantityDelta: 50 },
      ]
    );
  });
});

test('linking a KG finished product verifies its pending batch and packing adds new stock', async () => {
  const fixture = makeDependencies();
  const finishedProduct = fixture.products.find((product) => product.id === 11);
  finishedProduct.baseUnit = 'KG';
  finishedProduct.unitType = 'WEIGHT';
  finishedProduct.allowDecimalQuantity = true;
  finishedProduct.stockQuantity = 30;
  const existingBatch = {
    id: 99,
    productId: 11,
    companyId: 7,
    batchNumber: 'LEGACY-30',
    availableQuantity: 30,
    reconciliationStatus: 'PENDING',
  };
  const archivedBatch = {
    id: 98,
    productId: 11,
    companyId: 7,
    batchNumber: 'ARCHIVED-OLD',
    availableQuantity: 2,
    reconciliationStatus: 'ARCHIVED',
  };
  fixture.batches.push(existingBatch, archivedBatch);

  await runWithControllerDependencies(fixture.dependencies, async ({ completePackingOrder }) => {
    const { saveProductPackConfiguration } = require(controllerPath);
    const linkRes = response();
    await saveProductPackConfiguration({
      user: { companyId: 7 },
      body: {
        rawMaterialProductId: 5,
        finishedProductId: 11,
        rawQuantityPerPack: 0.5,
      },
    }, linkRes);

    assert.equal(linkRes.statusCode, 201, linkRes.body?.message);
    assert.equal(existingBatch.reconciliationStatus, 'VERIFIED');
    assert.equal(existingBatch.availableQuantity, 30);
    assert.equal(archivedBatch.reconciliationStatus, 'ARCHIVED');
    assert.equal(finishedProduct.stockQuantity, 30);

    const res = response();
    await completePackingOrder({
      user: { companyId: 7, id: 3 },
      body: {
        sourceProductBatchId: 51,
        idempotencyKey: 'pack-existing-stock-0001',
        outputs: [{ finishedProductId: 11, quantity: 10, batchNumber: 'FG-500-NEW' }],
      },
    }, res);

    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(finishedProduct.stockQuantity, 40);
    assert.equal(existingBatch.availableQuantity, 30);
    const packedBatch = fixture.batches[fixture.batches.length - 1];
    assert.equal(packedBatch.productId, 11);
    assert.equal(packedBatch.availableQuantity, 10);
  });
});

test('packing rolls back when the selected raw batch cannot cover all outputs', async () => {
  const fixture = makeDependencies(24.999);
  await runWithControllerDependencies(fixture.dependencies, async ({ completePackingOrder }) => {
    const res = response();
    await completePackingOrder({
      user: { companyId: 7, id: 3 },
      body: {
        sourceProductBatchId: 51,
        idempotencyKey: 'pack-run-0002',
        outputs: [
          { finishedProductId: 11, quantity: 20, batchNumber: 'FG-500' },
          { finishedProductId: 12, quantity: 40, batchNumber: 'FG-250' },
          { finishedProductId: 13, quantity: 50, batchNumber: 'FG-100' },
        ],
      },
    }, res);

    assert.equal(res.statusCode, 409);
    assert.equal(fixture.transaction.finished, 'rollback');
    assert.equal(fixture.sourceBatch.availableQuantity, 24.999);
    assert.equal(fixture.movements.length, 0);
    assert.equal(fixture.batches.length, 1);
  });
});

test('packing replays an idempotency key without consuming stock a second time', async () => {
  const fixture = makeDependencies();
  await runWithControllerDependencies(fixture.dependencies, async ({ completePackingOrder }) => {
    const request = {
      user: { companyId: 7, id: 3 },
      body: {
        sourceProductBatchId: 51,
        idempotencyKey: 'pack-replay-0001',
        outputs: [
          { finishedProductId: 11, quantity: 20, batchNumber: 'FG-500' },
        ],
      },
    };
    const firstResponse = response();
    await completePackingOrder(request, firstResponse);
    const replayResponse = response();
    await completePackingOrder(request, replayResponse);

    assert.equal(firstResponse.statusCode, 201);
    assert.equal(replayResponse.statusCode, 200);
    assert.equal(replayResponse.body.replayed, true);
    assert.equal(fixture.sourceBatch.availableQuantity, 30);
    assert.equal(fixture.batches.length, 2);
    assert.equal(fixture.movements.length, 2);
  });
});

test('packing cancellation restores source stock and archives unused output batches', async () => {
  const fixture = makeDependencies();
  await runWithControllerDependencies(fixture.dependencies, async ({
    completePackingOrder,
    cancelPackingOrder,
  }) => {
    const completed = response();
    await completePackingOrder({
      user: { companyId: 7, id: 3 },
      body: {
        sourceProductBatchId: 51,
        idempotencyKey: 'pack-cancel-0001',
        outputs: [
          { finishedProductId: 11, quantity: 20, batchNumber: 'FG-500' },
        ],
      },
    }, completed);
    assert.equal(completed.statusCode, 201);
    assert.equal(fixture.products.find((product) => product.id === 11).stockQuantity, 27);

    const cancelled = response();
    await cancelPackingOrder({
      user: { companyId: 7, id: 3 },
      params: { id: 71 },
      body: { reason: 'Test cancellation' },
    }, cancelled);

    assert.equal(cancelled.statusCode, 200);
    assert.equal(cancelled.body.data.status, 'CANCELLED');
    assert.equal(fixture.sourceBatch.availableQuantity, 40);
    assert.equal(fixture.batches[1].availableQuantity, 0);
    assert.equal(fixture.batches[1].reconciliationStatus, 'ARCHIVED');
    assert.equal(fixture.products.find((product) => product.id === 11).stockQuantity, 7);
    assert.equal(
      fixture.movements.filter((movement) => movement.movementType === 'REVERSAL').length,
      2,
    );
  });
});

test('batch inventory filters combine product, expiry, availability, status, and search criteria', async () => {
  const { Op } = require('sequelize');
  let queryOptions;
  const dependencies = {
    '../config/sqldb': {},
    '../mysql-models/CompanyProductInventory': {},
    '../mysql-models/InventoryMovement': {},
    '../mysql-models/PackingOrder': {},
    '../mysql-models/PackingOrderOutput': {},
    '../mysql-models/Product': {},
    '../mysql-models/ProductBatch': {
      findAndCountAll: async (options) => {
        queryOptions = options;
        return { rows: [], count: 0 };
      },
    },
    '../mysql-models/ProductPackConfiguration': {},
    '../utils/productQuantity': require('../utils/productQuantity'),
  };

  await runWithControllerDependencies(dependencies, async ({ getProductInventoryBatches }) => {
    const res = response();
    await getProductInventoryBatches({
      user: { companyId: 7 },
      query: {
        page: '2',
        pageSize: '25',
        search: 'LOT-1',
        status: 'VERIFIED',
        categoryId: '3',
        brandId: '4',
        expiryFrom: '2026-01-01',
        expiryTo: '2026-12-31',
        availability: 'IN_STOCK',
      },
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(queryOptions.limit, 25);
    assert.equal(queryOptions.offset, 25);
    assert.equal(queryOptions.where.companyId, 7);
    assert.equal(queryOptions.where.reconciliationStatus, 'VERIFIED');
    assert.equal(queryOptions.where.expiryDate[Op.gte], '2026-01-01');
    assert.equal(queryOptions.where.expiryDate[Op.lte], '2026-12-31');
    assert.equal(queryOptions.where.availableQuantity[Op.gt], 0);
    assert.equal(queryOptions.where[Op.or][0].batchNumber[Op.like], '%LOT-1%');
    assert.equal(queryOptions.include[0].where.categoryId, 3);
    assert.equal(queryOptions.include[0].where.brandId, 4);
    assert.ok(queryOptions.include[0].attributes.includes('categoryId'));
    assert.ok(queryOptions.include[0].attributes.includes('brandId'));
    assert.equal(queryOptions.include[0].required, true);
  });
});

test('batch inventory filters reject an invalid expiry range before querying', async () => {
  let queried = false;
  const dependencies = {
    '../config/sqldb': {},
    '../mysql-models/CompanyProductInventory': {},
    '../mysql-models/InventoryMovement': {},
    '../mysql-models/PackingOrder': {},
    '../mysql-models/PackingOrderOutput': {},
    '../mysql-models/Product': {},
    '../mysql-models/ProductBatch': {
      findAndCountAll: async () => {
        queried = true;
        return { rows: [], count: 0 };
      },
    },
    '../mysql-models/ProductPackConfiguration': {},
    '../utils/productQuantity': require('../utils/productQuantity'),
  };

  await runWithControllerDependencies(dependencies, async ({ getProductInventoryBatches }) => {
    const res = response();
    await getProductInventoryBatches({
      user: { companyId: 7 },
      query: { expiryFrom: '2026-12-31', expiryTo: '2026-01-01' },
    }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /on or before/);
    assert.equal(queried, false);
  });
});
