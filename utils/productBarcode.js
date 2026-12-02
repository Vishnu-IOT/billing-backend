'use strict';

const crypto = require('crypto');
const { Op } = require('sequelize');

const BARCODE_SPACE = 100_000_000_000_000n;

const normalizeProductBarcode = (value) => {
  const barcode = String(value ?? '').trim();
  if (!barcode) return null;
  if (barcode.length > 255) {
    throw Object.assign(new Error('Barcode must be 255 characters or fewer'), {
      status: 400,
    });
  }
  return barcode;
};

const createProductBarcode = () => {
  const randomValue = BigInt(`0x${crypto.randomBytes(7).toString('hex')}`);
  return (randomValue % BARCODE_SPACE).toString().padStart(14, '0');
};

const findAvailableProductBarcode = async ({
  Product,
  ProductVariant,
  transaction,
  createCandidate = createProductBarcode,
  maxAttempts = 10,
}) => {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const barcode = createCandidate();
    const existing = await Product.findOne({
      where: {
        [Op.or]: [{ barcode }, { barcodeUniqueValue: barcode }],
      },
      transaction,
    });
    const existingVariant = ProductVariant
      ? await ProductVariant.findOne({ where: { barcode }, transaction })
      : null;
    if (!existing && !existingVariant) return barcode;
  }

  throw Object.assign(
    new Error('Could not generate a unique barcode. Please try again.'),
    { status: 503 },
  );
};

const getProductBarcodeFields = async (
  Product,
  value,
  { ProductVariant, transaction, excludeProductId } = {},
) => {
  const barcode = normalizeProductBarcode(value);
  if (!barcode) {
    return { barcode: null, barcodeUniqueValue: null };
  }

  const where = {
    [Op.or]: [{ barcode }, { barcodeUniqueValue: barcode }],
  };
  if (excludeProductId !== undefined && excludeProductId !== null) {
    where.id = { [Op.ne]: excludeProductId };
  }

  const existing = await Product.findOne({
    where,
    transaction,
    ...(transaction?.LOCK?.UPDATE && { lock: transaction.LOCK.UPDATE }),
  });
  const existingVariant = ProductVariant
    ? await ProductVariant.findOne({ where: { barcode }, transaction })
    : null;
  if (existing || existingVariant) {
    throw Object.assign(new Error('This barcode is already assigned to another product'), {
      status: 409,
    });
  }

  return { barcode, barcodeUniqueValue: barcode };
};

module.exports = {
  createProductBarcode,
  findAvailableProductBarcode,
  getProductBarcodeFields,
  normalizeProductBarcode,
};
