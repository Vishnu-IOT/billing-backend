'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const policyPath = path.resolve(__dirname, '../utils/companyProductPolicy.js');

test('company product policy blocks inactive, raw, and explicitly non-saleable products', async () => {
  let setting = null;
  const originalLoad = Module._load;
  delete require.cache[policyPath];
  Module._load = function loadCompanyProduct(request, parent, isMain) {
    if (
      request === '../mysql-models/CompanyProductInventory' &&
      parent?.filename === policyPath
    ) {
      return { findOne: async () => setting };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const { assertProductCanBeSold } = require('../utils/companyProductPolicy');
    const request = { companyId: 7, productId: 12, transaction: {} };

    await assertProductCanBeSold(request);
    setting = { isActive: true, allowDirectSale: true, inventoryType: 'MERCHANDISE' };
    await assertProductCanBeSold(request);

    for (const blockedSetting of [
      { isActive: false, allowDirectSale: true, inventoryType: 'MERCHANDISE' },
      { isActive: true, allowDirectSale: false, inventoryType: 'FINISHED_GOOD' },
      { isActive: true, allowDirectSale: true, inventoryType: 'RAW_MATERIAL' },
    ]) {
      setting = blockedSetting;
      await assert.rejects(
        assertProductCanBeSold(request),
        (error) => error.status === 409 && error.code === 'PRODUCT_NOT_SELLABLE',
      );
    }
  } finally {
    Module._load = originalLoad;
    delete require.cache[policyPath];
  }
});
