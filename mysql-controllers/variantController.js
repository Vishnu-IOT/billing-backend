const ProductVariant = require('../mysql-models/ProductVariant');
const CompanyInventorySettings = require('../mysql-models/CompanyInventorySettings');

const warehouseStockEnabledForRequest = async (req) => {
  const companyId = Number(req.user?.companyId);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    throw Object.assign(new Error('A valid authenticated company is required'), { status: 401 });
  }
  const settings = await CompanyInventorySettings.findOne({ where: { companyId } });
  return Boolean(settings?.warehouseStockEnabled);
};

const getVariantsByProduct = async (req, res) => {
  try {
    const { productId } = req.params;
    const variants = await ProductVariant.findAll({
      where: { productId },
      order: [['variantName', 'ASC']],
    });
    return res.status(200).json({ success: true, data: variants });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
};

const createVariant = async (req, res) => {
  try {
    const { productId, sku, barcode, variantName, attributes, price, stockQuantity } = req.body;
    if (!productId || !sku || !variantName || price === undefined) {
      return res.status(400).json({ message: 'Product ID, SKU, Variant Name, and Price are required' });
    }
    const initialStock = Number(stockQuantity ?? 0);
    if (!Number.isFinite(initialStock) || initialStock < 0) {
      return res.status(400).json({ message: 'Variant stock quantity must be a non-negative number' });
    }
    if (initialStock > 0 && await warehouseStockEnabledForRequest(req)) {
      return res.status(409).json({
        message: 'Variant stock is not integrated with warehouse inventory; use registered product stock instead',
      });
    }

    const variant = await ProductVariant.create({
      productId,
      sku,
      barcode,
      variantName,
      attributes: typeof attributes === 'string' ? attributes : JSON.stringify(attributes || {}),
      price: Number(price),
      stockQuantity: initialStock,
    });

    return res.status(201).json({ success: true, message: 'Product variant created', data: variant });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
};

const deleteVariant = async (req, res) => {
  try {
    if (await warehouseStockEnabledForRequest(req)) {
      return res.status(409).json({
        message: 'Variant deletion is disabled while warehouse stock is enabled',
      });
    }
    const { id } = req.params;
    const variant = await ProductVariant.findByPk(id);
    if (!variant) return res.status(404).json({ message: 'Variant not found' });

    await variant.destroy();
    return res.status(200).json({ success: true, message: 'Variant deleted' });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
};

module.exports = { getVariantsByProduct, createVariant, deleteVariant };
