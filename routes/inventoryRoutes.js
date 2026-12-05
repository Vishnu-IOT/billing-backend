const express = require('express');
const router = express.Router();
const {
  getProductPackConfigurations,
  saveProductPackConfiguration,
  getPackingOrders,
  completePackingOrder,
  cancelPackingOrder,
  getCompanyProductSettings,
  saveCompanyProductSettings,
  getProductInventoryBatches,
} = require('../mysql-controllers/productPackingController');
const {
  getWarehouses,
  createWarehouse,
  updateWarehouse,
  deleteWarehouse,
} = require('../mysql-controllers/warehouseController');

const {
  getStockLedger,
  getReorderAlerts,
  getTransfers,
  createTransfer,
  receiveTransfer,
} = require('../mysql-controllers/inventoryController');
const {
  getWarehouseInventoryStatus,
  getWarehouseStockBalances,
  getPendingInventoryReconciliation,
  resolveInventoryReconciliation,
  listStockAdjustments,
  createStockAdjustment,
  setWarehouseStockEnabled,
} = require('../mysql-controllers/warehouseInventoryController');
const {
  getProductionRecipes,
  createProductionRecipe,
  listProductionOrders,
  createProductionOrder,
  startProductionOrder,
  completeProductionOrder,
  cancelProductionOrder,
} = require('../mysql-controllers/productionController');

// Product-based raw-material packing
router.get('/product-settings', getCompanyProductSettings);
router.put('/product-settings/:productId', saveCompanyProductSettings);
router.get('/batches', getProductInventoryBatches);
router.get('/pack-configurations', getProductPackConfigurations);
router.post('/pack-configurations', saveProductPackConfiguration);
router.get('/packing/orders', getPackingOrders);
router.post('/packing/orders', completePackingOrder);
router.post('/packing/orders/:id/cancel', cancelPackingOrder);

// Warehouses
router.get('/warehouses', getWarehouses);
router.post('/warehouses', createWarehouse);
router.put('/warehouses/:id', updateWarehouse);
router.delete('/warehouses/:id', deleteWarehouse);

// Stock Ledger & Alerts
router.get('/ledger', getStockLedger);
router.get('/reorder-alerts', getReorderAlerts);

// Stock Transfers
router.get('/transfers', getTransfers);
router.post('/transfers', createTransfer);
router.post('/transfers/:id/receive', receiveTransfer);

// Company warehouse balances and controlled legacy-stock reconciliation
router.get('/warehouse-stock/status', getWarehouseInventoryStatus);
router.get('/warehouse-stock/balances', getWarehouseStockBalances);
router.get('/warehouse-stock/reconciliation', getPendingInventoryReconciliation);
router.post(
  '/warehouse-stock/reconciliation/:id/approve',
  resolveInventoryReconciliation
);
router.get('/warehouse-stock/adjustments', listStockAdjustments);
router.post('/warehouse-stock/adjustments', createStockAdjustment);
router.get('/warehouse-stock/settings', getWarehouseInventoryStatus);
router.put('/warehouse-stock/settings', setWarehouseStockEnabled);

// Production recipes and warehouse-backed production orders
router.get('/production/recipes', getProductionRecipes);
router.post('/production/recipes', createProductionRecipe);
router.get('/production/orders', listProductionOrders);
router.post('/production/orders', createProductionOrder);
router.post('/production/orders/:id/start', startProductionOrder);
router.post('/production/orders/:id/complete', completeProductionOrder);
router.post('/production/orders/:id/cancel', cancelProductionOrder);

module.exports = router;
