'use strict';

const CompanyProductInventory = require('../mysql-models/CompanyProductInventory');

const assertProductCanBeSold = async ({ companyId, productId, transaction }) => {
  const setting = await CompanyProductInventory.findOne({
    where: { companyId, productId },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (
    setting &&
    (
      !setting.isActive ||
      !setting.allowDirectSale ||
      setting.inventoryType === 'RAW_MATERIAL'
    )
  ) {
    throw Object.assign(
      new Error(
        setting.isActive
          ? 'This product is configured as non-saleable inventory'
          : 'This product is inactive for this company'
      ),
      { status: 409, code: 'PRODUCT_NOT_SELLABLE' }
    );
  }
};

module.exports = { assertProductCanBeSold };
