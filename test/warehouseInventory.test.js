'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const servicePath = path.resolve(__dirname, '../utils/warehouseInventory.js');

const loadService = (stubs) => {
  delete require.cache[servicePath];
  const originalLoad = Module._load;
  Module._load = function loadWithInventoryStubs(request, parent, isMain) {
    if (parent && parent.filename === servicePath && Object.prototype.hasOwnProperty.call(stubs, request)) {
      return stubs[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require('../utils/warehouseInventory').adjustWarehouseBatchStock;
  } finally {
    Module._load = originalLoad;
  }
};

const mutableRecord = (values) => ({
  ...values,
  update: async function update(nextValues) {
    Object.assign(this, nextValues);
    return this;
  },
});

const makeDependencies = ({
  warehouse,
  batch,
  product,
  balance,
  inventorySettings = { warehouseStockEnabled: true },
  pendingReconciliation = null,
  companyProduct = mutableRecord({ stockQuantity: 10 }),
}) => {
  const movements = [];
  let resolvedCompanyProduct = companyProduct;
  return {
    movements,
    stubs: {
      '../mysql-models/Warehouse': {
        findOne: async () => warehouse,
      },
      '../mysql-models/ProductBatch': {
        findOne: async () => batch,
        findAll: async () => batch ? [batch] : [],
      },
      '../mysql-models/Product': {
        findByPk: async () => product,
      },
      '../mysql-models/StockMovement': {
        create: async (values) => {
          movements.push(values);
          return values;
        },
      },
      '../mysql-models/WarehouseStockBalance': {
        findOne: async () => balance,
        create: async (values) => mutableRecord(values),
      },
      '../mysql-models/CompanyProductInventory': {
        findOne: async () => resolvedCompanyProduct,
        findOrCreate: async ({ defaults }) => {
          resolvedCompanyProduct = mutableRecord(defaults);
          return [resolvedCompanyProduct, true];
        },
        sum: async () => Number(resolvedCompanyProduct?.stockQuantity || 0),
      },
      '../mysql-models/CompanyInventorySettings': {
        findOne: async () => inventorySettings,
      },
      '../mysql-models/InventoryReconciliationCase': {
        findOne: async () => pendingReconciliation,
      },
    },
  };
};

const input = {
  companyId: 7,
  warehouseId: 3,
  productId: 12,
  productBatchId: 44,
  quantityDelta: 2,
  movementType: 'PURCHASE',
  referenceType: 'PurchaseBill',
  referenceId: 91,
  transaction: { LOCK: { UPDATE: 'UPDATE' } },
};

test('receives batch stock into a company warehouse and updates compatibility totals', async () => {
  const batch = mutableRecord({ id: 44, companyId: 7, availableQuantity: 5, quantity: 5 });
  const product = mutableRecord({ id: 12, stockQuantity: 10, baseUnit: 'PCS' });
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch,
    product,
    balance: null,
  });
  const adjust = loadService(dependencies.stubs);

  const result = await adjust(input);

  assert.equal(result.balance.availableQuantity, 2);
  assert.equal(batch.availableQuantity, 7);
  assert.equal(batch.quantity, 7);
  assert.equal(product.stockQuantity, 12);
  assert.equal(dependencies.movements.length, 1);
  assert.equal(dependencies.movements[0].companyId, 7);
  assert.equal(dependencies.movements[0].quantity, 2);
  assert.equal(dependencies.movements[0].referenceId, '91');
});

test('creates a zero-stock company product record for its first warehouse receipt', async () => {
  const batch = mutableRecord({ id: 44, companyId: 7, availableQuantity: 0, quantity: 0 });
  const product = mutableRecord({ id: 12, stockQuantity: 0, baseUnit: 'PCS' });
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch,
    product,
    balance: null,
    companyProduct: null,
  });
  const adjust = loadService(dependencies.stubs);

  const result = await adjust(input);

  assert.equal(result.balance.availableQuantity, 2);
  assert.equal(product.stockQuantity, 2);
  assert.equal(batch.availableQuantity, 2);
});

test('rejects consumption beyond warehouse, batch, or aggregate available quantity', async () => {
  let updateCalls = 0;
  const balance = {
    availableQuantity: 1,
    update: async () => {
      updateCalls += 1;
    },
  };
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch: mutableRecord({ id: 44, companyId: 7, availableQuantity: 8, quantity: 8 }),
    product: mutableRecord({ id: 12, stockQuantity: 8, baseUnit: 'PCS' }),
    balance,
  });
  const adjust = loadService(dependencies.stubs);

  await assert.rejects(
    adjust({ ...input, quantityDelta: -2, movementType: 'SALE' }),
    { code: 'INVALID_WAREHOUSE_STOCK' }
  );
  assert.equal(updateCalls, 0);
  assert.equal(dependencies.movements.length, 0);
});

test('rejects a warehouse outside the authenticated company', async () => {
  const dependencies = makeDependencies({
    warehouse: null,
    batch: mutableRecord({ id: 44, companyId: 7, availableQuantity: 5, quantity: 5 }),
    product: mutableRecord({ id: 12, stockQuantity: 5, baseUnit: 'PCS' }),
    balance: null,
  });
  const adjust = loadService(dependencies.stubs);

  await assert.rejects(adjust(input), {
    code: 'INVALID_WAREHOUSE_STOCK',
    message: 'Warehouse does not belong to the authenticated company or is inactive',
  });
  assert.equal(dependencies.movements.length, 0);
});

test('keeps warehouse stock disabled until the company enables it', async () => {
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch: mutableRecord({ id: 44, companyId: 7, availableQuantity: 5, quantity: 5 }),
    product: mutableRecord({ id: 12, stockQuantity: 5, baseUnit: 'PCS' }),
    balance: null,
    inventorySettings: { warehouseStockEnabled: false },
  });
  const adjust = loadService(dependencies.stubs);

  await assert.rejects(adjust(input), { code: 'WAREHOUSE_INVENTORY_DISABLED' });
  assert.equal(dependencies.movements.length, 0);
});

test('blocks stock writes while legacy reconciliation is pending', async () => {
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch: mutableRecord({ id: 44, companyId: 7, availableQuantity: 5, quantity: 5 }),
    product: mutableRecord({ id: 12, stockQuantity: 5, baseUnit: 'PCS' }),
    balance: null,
    pendingReconciliation: { id: 1, status: 'PENDING' },
  });
  const adjust = loadService(dependencies.stubs);

  await assert.rejects(adjust(input), { code: 'INVENTORY_RECONCILIATION_REQUIRED' });
  assert.equal(dependencies.movements.length, 0);
});

test('condition stock adjustments do not change saleable warehouse or aggregate stock', async () => {
  const batch = mutableRecord({
    id: 44,
    companyId: 7,
    availableQuantity: 5,
    quantity: 5,
    damagedQuantity: 2,
  });
  const product = mutableRecord({ id: 12, stockQuantity: 10, baseUnit: 'PCS' });
  const balance = mutableRecord({
    availableQuantity: 3,
    damagedQuantity: 2,
  });
  const companyProduct = mutableRecord({ stockQuantity: 10 });
  const dependencies = makeDependencies({
    warehouse: { id: 3, companyId: 7, isActive: true },
    batch,
    product,
    balance,
    companyProduct,
  });
  const adjust = loadService(dependencies.stubs);

  await adjust({
    ...input,
    quantityDelta: -1,
    movementType: 'PURCHASE_RETURN',
    inventoryCondition: 'DAMAGED',
  });

  assert.equal(balance.availableQuantity, 3);
  assert.equal(balance.damagedQuantity, 1);
  assert.equal(batch.availableQuantity, 5);
  assert.equal(batch.damagedQuantity, 1);
  assert.equal(product.stockQuantity, 10);
  assert.equal(companyProduct.stockQuantity, 10);
  assert.equal(dependencies.movements[0].quantity, -1);
  assert.equal(dependencies.movements[0].movementType, 'PURCHASE_RETURN');
});
