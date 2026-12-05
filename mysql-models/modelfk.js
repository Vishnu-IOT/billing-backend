const Category = require('./Category');
const Product = require('./Product');
const Party = require('./Party');
const Sale = require('./SalesBill');
const SalesItem = require('./Sales-Items');
const SalesReturn = require('./SalesReturn');
const QuickSaleAlias = require('./QuickSaleAlias');
const QuickSaleSaleItem = require('./QuickSaleSaleItem');
const QuickSaleReturn = require('./QuickSaleReturn');
const QuickSaleAuditEvent = require('./QuickSaleAuditEvent');
const Purchase = require('./PurchaseBill');
const PurchaseItem = require('./Purchase-Items');
const PurchaseReturn = require('./PurchaseReturn');
const PurchaseReturnItem = require('./PurchaseReturnItem');
const PurchaseReturnCreditApplication = require('./PurchaseReturnCreditApplication');
const Company = require('./Company');
const CompanyFinancials = require('./Company_Financials');
const InvoiceSettings = require('./Invoice_Settings');
const Customer = require('./Customer');
const User = require('./Users');
const Owner = require('./Owner');
const Document = require('./Document');
const DocumentItem = require('./DocumentItem');
const Expense = require('./Expense');
const StockAdjustment = require('./StockAdjustment');
const ProductBatch = require('./ProductBatch');
const Warehouse = require('./Warehouse');
const EInvoice = require('./EInvoice');
const EWayBill = require('./EWayBill');
const NotificationTemplate = require('./NotificationTemplate');
const PaymentIn = require('./PaymentIn');
const PaymentOut = require('./PaymentOut');
const POSShift = require('./POSShift');
const POSCounter = require('./POSCounter');
const HoldBill = require('./HoldBill');
const LoyaltyGift = require('./LoyaltyGift');
const LoyaltyRedemption = require('./LoyaltyRedemption');
const LoyaltyTransaction = require('./LoyaltyTransaction');
const PromotionalOffer = require('./PromotionalOffer');
const PromotionalCampaign = require('./PromotionalCampaign');
const CampaignProduct = require('./CampaignProduct');
const PromotionApplication = require('./PromotionApplication');
const Role = require('./Role');
const Permission = require('./Permission');
const RolePermission = require('./RolePermission');

User.belongsTo(Role, { foreignKey: 'roleId', as: 'assignedRole' });
Role.hasMany(User, { foreignKey: 'roleId', as: 'users' });
Role.belongsToMany(Permission, {
  through: RolePermission,
  foreignKey: 'roleId',
  otherKey: 'permissionId',
  as: 'permissions',
});
Permission.belongsToMany(Role, {
  through: RolePermission,
  foreignKey: 'permissionId',
  otherKey: 'roleId',
  as: 'roles',
});
RolePermission.belongsTo(Role, { foreignKey: 'roleId' });
RolePermission.belongsTo(Permission, { foreignKey: 'permissionId' });

// Category → Product
Category.hasMany(Product, {
  foreignKey: 'categoryId',
  onDelete: 'CASCADE',
});

Product.belongsTo(Category, {
  foreignKey: 'categoryId',
});

// Party → Sale
Party.hasMany(Sale, {
  foreignKey: 'partyId',
});

Sale.belongsTo(Party, {
  foreignKey: 'partyId',
});

// Customer → Sale
Customer.hasMany(Sale, {
  foreignKey: 'customerId',
});

Sale.belongsTo(Customer, {
  foreignKey: 'customerId',
});

Sale.hasMany(PromotionApplication, {
  foreignKey: 'saleId',
  as: 'promotionApplications',
  onDelete: 'CASCADE',
});

PromotionApplication.belongsTo(Sale, {
  foreignKey: 'saleId',
});

// User → Sale
User.hasMany(Sale, {
  foreignKey: 'userId',
});

Sale.belongsTo(User, {
  foreignKey: 'userId',
});

// Party → Purchase
Party.hasMany(Purchase, {
  foreignKey: 'partyId',
});

Purchase.belongsTo(Party, {
  foreignKey: 'partyId',
});

// Sale → SalesItem
Sale.hasMany(SalesItem, {
  foreignKey: 'saleId',
  onDelete: 'CASCADE',
});
Sale.hasMany(SalesReturn, { foreignKey: 'saleId', as: 'SalesReturns' });
SalesReturn.belongsTo(Sale, { foreignKey: 'saleId' });
SalesReturn.belongsTo(SalesItem, { foreignKey: 'saleItemId', as: 'saleItem' });

Sale.hasMany(QuickSaleSaleItem, {
  foreignKey: 'saleId',
  as: 'QuickSaleItems',
  onDelete: 'CASCADE',
});
QuickSaleSaleItem.belongsTo(Sale, { foreignKey: 'saleId' });
QuickSaleAlias.hasMany(QuickSaleSaleItem, {
  foreignKey: 'quickSaleAliasId',
  as: 'saleItems',
});
QuickSaleSaleItem.belongsTo(QuickSaleAlias, {
  foreignKey: 'quickSaleAliasId',
  as: 'alias',
});
QuickSaleAlias.belongsTo(Product, {
  foreignKey: 'linkedProductId',
  as: 'linkedProduct',
});
QuickSaleAlias.belongsTo(ProductBatch, {
  foreignKey: 'linkedProductBatchId',
  as: 'linkedBatch',
});
Product.hasMany(QuickSaleAlias, {
  foreignKey: 'linkedProductId',
  as: 'quickSaleAliases',
});
Sale.hasMany(QuickSaleReturn, { foreignKey: 'saleId', as: 'QuickSaleReturns' });
QuickSaleReturn.belongsTo(Sale, { foreignKey: 'saleId' });
QuickSaleSaleItem.hasMany(QuickSaleReturn, {
  foreignKey: 'quickSaleSaleItemId',
  as: 'returns',
});
QuickSaleReturn.belongsTo(QuickSaleSaleItem, {
  foreignKey: 'quickSaleSaleItemId',
  as: 'saleItem',
});
QuickSaleAlias.hasMany(QuickSaleAuditEvent, {
  foreignKey: 'quickSaleAliasId',
  as: 'auditEvents',
});
QuickSaleAuditEvent.belongsTo(QuickSaleAlias, { foreignKey: 'quickSaleAliasId' });
QuickSaleAuditEvent.belongsTo(User, {
  foreignKey: 'actorUserId',
  as: 'actor',
});

SalesItem.belongsTo(Sale, {
  foreignKey: 'saleId',
});

ProductBatch.hasMany(SalesItem, {
  foreignKey: 'productBatchId',
});

SalesItem.belongsTo(ProductBatch, {
  foreignKey: 'productBatchId',
});

// Purchase → PurchaseItem
Purchase.hasMany(PurchaseItem, {
  foreignKey: 'purchaseId',
  onDelete: 'CASCADE',
});

PurchaseItem.belongsTo(Purchase, {
  foreignKey: 'purchaseId',
});

ProductBatch.hasMany(PurchaseItem, {
  foreignKey: 'productBatchId',
});

PurchaseItem.belongsTo(ProductBatch, {
  foreignKey: 'productBatchId',
});

Purchase.hasMany(PurchaseReturn, {
  foreignKey: 'purchaseId',
  as: 'purchaseReturns',
});
PurchaseReturn.belongsTo(Purchase, { foreignKey: 'purchaseId' });
Party.hasMany(PurchaseReturn, { foreignKey: 'supplierId' });
PurchaseReturn.belongsTo(Party, { foreignKey: 'supplierId' });
PurchaseReturn.belongsTo(User, { foreignKey: 'createdBy', as: 'createdByUser' });
PurchaseReturn.belongsTo(User, { foreignKey: 'cancelledBy', as: 'cancelledByUser' });
PurchaseReturn.hasMany(PurchaseReturnItem, {
  foreignKey: 'purchaseReturnId',
  as: 'items',
  onDelete: 'RESTRICT',
});
PurchaseReturnItem.belongsTo(PurchaseReturn, {
  foreignKey: 'purchaseReturnId',
  as: 'purchaseReturn',
});
PurchaseReturnItem.belongsTo(PurchaseItem, { foreignKey: 'purchaseItemId' });
PurchaseItem.hasMany(PurchaseReturnItem, { foreignKey: 'purchaseItemId' });
PurchaseReturnItem.belongsTo(Product, { foreignKey: 'productId' });
PurchaseReturnItem.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });
PurchaseReturnItem.belongsTo(Purchase, { foreignKey: 'purchaseId' });
PurchaseReturn.hasMany(PurchaseReturnCreditApplication, {
  foreignKey: 'purchaseReturnId',
  as: 'creditApplications',
});
PurchaseReturnCreditApplication.belongsTo(PurchaseReturn, {
  foreignKey: 'purchaseReturnId',
  as: 'purchaseReturn',
});
PurchaseReturnCreditApplication.belongsTo(Purchase, { foreignKey: 'purchaseId' });

// Product → SalesItem
Product.hasMany(SalesItem, {
  foreignKey: 'productId',
});

SalesItem.belongsTo(Product, {
  foreignKey: 'productId',
});

// Product → PurchaseItem
Product.hasMany(PurchaseItem, {
  foreignKey: 'productId',
});

PurchaseItem.belongsTo(Product, {
  foreignKey: 'productId',
});

// Document → DocumentItem
Document.hasMany(DocumentItem, {
  foreignKey: 'documentId',
  as: 'items',
  onDelete: 'CASCADE',
});

DocumentItem.belongsTo(Document, {
  foreignKey: 'documentId',
});

// DocumentItem → Product
DocumentItem.belongsTo(Product, {
  foreignKey: 'productId',
});

Product.hasMany(DocumentItem, {
  foreignKey: 'productId',
});

// Party → Document
Party.hasMany(Document, {
  foreignKey: 'partyId',
});

Document.belongsTo(Party, {
  foreignKey: 'partyId',
});

// Product → ProductBatch
Product.hasMany(ProductBatch, {
  foreignKey: 'productId',
  as: 'batches',
  onDelete: 'CASCADE',
});

ProductBatch.belongsTo(Product, {
  foreignKey: 'productId',
});

// Promotions
Product.hasMany(PromotionalOffer, {
  foreignKey: 'productId',
  as: 'promotionalOffers',
  onDelete: 'CASCADE',
});

PromotionalOffer.belongsTo(Product, {
  foreignKey: 'productId',
});
PromotionalOffer.belongsTo(Product, {
  foreignKey: 'giftProductId',
  as: 'giftProduct',
});
PromotionalOffer.belongsTo(ProductBatch, {
  foreignKey: 'batchId',
  as: 'batch',
});

Category.hasMany(PromotionalOffer, {
  foreignKey: 'categoryId',
  as: 'promotionalOffers',
  onDelete: 'CASCADE',
});

PromotionalOffer.belongsTo(Category, {
  foreignKey: 'categoryId',
});

PromotionalCampaign.hasMany(CampaignProduct, {
  foreignKey: 'campaignId',
  as: 'products',
  onDelete: 'CASCADE',
});

CampaignProduct.belongsTo(PromotionalCampaign, {
  foreignKey: 'campaignId',
  as: 'campaign',
});

CampaignProduct.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
CampaignProduct.belongsTo(Product, { foreignKey: 'giftProductId', as: 'giftProduct' });
CampaignProduct.belongsTo(Category, { foreignKey: 'categoryId', as: 'category' });
CampaignProduct.belongsTo(ProductBatch, { foreignKey: 'batchId', as: 'batch' });

PromotionalCampaign.hasMany(PromotionApplication, {
  foreignKey: 'campaignId',
  as: 'applications',
});

PromotionalOffer.hasMany(PromotionApplication, {
  foreignKey: 'offerId',
  as: 'applications',
});

// Product → StockAdjustment
Product.hasMany(StockAdjustment, {
  foreignKey: 'productId',
  onDelete: 'CASCADE',
});

StockAdjustment.belongsTo(Product, {
  foreignKey: 'productId',
});
Warehouse.hasMany(StockAdjustment, { foreignKey: 'warehouseId' });
StockAdjustment.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
ProductBatch.hasMany(StockAdjustment, { foreignKey: 'productBatchId' });
StockAdjustment.belongsTo(ProductBatch, {
  foreignKey: 'productBatchId',
  as: 'batch',
});

// Sale → EInvoice
Sale.hasOne(EInvoice, {
  foreignKey: 'saleId',
  onDelete: 'CASCADE',
});

EInvoice.belongsTo(Sale, {
  foreignKey: 'saleId',
});

// Sale → EWayBill
Sale.hasOne(EWayBill, {
  foreignKey: 'saleId',
  onDelete: 'CASCADE',
});

EWayBill.belongsTo(Sale, {
  foreignKey: 'saleId',
});

// Sale → PaymentIn
Sale.hasMany(PaymentIn, {
  foreignKey: 'saleId',
  as: 'payments',
});

PaymentIn.belongsTo(Sale, {
  foreignKey: 'saleId',
});

// Party → PaymentIn
Party.hasMany(PaymentIn, {
  foreignKey: 'partyId',
});

PaymentIn.belongsTo(Party, {
  foreignKey: 'partyId',
});

// Purchase → PaymentOut
Purchase.hasMany(PaymentOut, {
  foreignKey: 'purchaseId',
  as: 'payments',
});

PaymentOut.belongsTo(Purchase, {
  foreignKey: 'purchaseId',
});

// Party → PaymentOut
Party.hasMany(PaymentOut, {
  foreignKey: 'partyId',
});

PaymentOut.belongsTo(Party, {
  foreignKey: 'partyId',
});

// ✅ Company ↔ CompanyFinancials (One-to-One)
Company.hasOne(CompanyFinancials, {
  foreignKey: 'companyId',
  as: 'financials',
  onDelete: 'CASCADE',
});

CompanyFinancials.belongsTo(Company, {
  foreignKey: 'companyId',
  as: 'company',
});

// ✅ Company ↔ Users
User.belongsTo(Company, {
  foreignKey: 'companyId',
  as: 'company',
});

Company.hasMany(User, {
  foreignKey: 'companyId',
  as: 'users',
});

// ✅ Company ↔ InvoiceSettings (One-to-One)
Company.hasOne(InvoiceSettings, {
  foreignKey: 'companyId',
  as: 'invoiceSettings',
  onDelete: 'CASCADE',
});

InvoiceSettings.belongsTo(Company, {
  foreignKey: 'companyId',
  as: 'company',
});

const StockMovement = require('./StockMovement');
const StockTransfer = require('./StockTransfer');
const StockTransferItem = require('./StockTransferItem');
const WarehouseStockBalance = require('./WarehouseStockBalance');
const CompanyProductInventory = require('./CompanyProductInventory');
const CompanyInventorySettings = require('./CompanyInventorySettings');
const InventoryReconciliationCase = require('./InventoryReconciliationCase');
const InventoryReconciliationItem = require('./InventoryReconciliationItem');
const ProductionRecipe = require('./ProductionRecipe');
const ProductionRecipeItem = require('./ProductionRecipeItem');
const ProductionOrder = require('./ProductionOrder');
const ProductionOrderInput = require('./ProductionOrderInput');
const ProductionOrderOutput = require('./ProductionOrderOutput');
const ProductPackConfiguration = require('./ProductPackConfiguration');
const PackingOrder = require('./PackingOrder');
const PackingOrderOutput = require('./PackingOrderOutput');
const InventoryMovement = require('./InventoryMovement');

// Warehouse associations
Warehouse.hasMany(StockMovement, { foreignKey: 'warehouseId' });
StockMovement.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
Company.hasMany(Warehouse, { foreignKey: 'companyId', as: 'warehouses' });
Warehouse.belongsTo(Company, { foreignKey: 'companyId', as: 'company' });

Product.hasMany(StockMovement, { foreignKey: 'productId' });
StockMovement.belongsTo(Product, { foreignKey: 'productId' });
Company.hasMany(StockMovement, { foreignKey: 'companyId' });
StockMovement.belongsTo(Company, { foreignKey: 'companyId' });

Warehouse.hasMany(StockTransfer, { foreignKey: 'fromWarehouseId', as: 'OutgoingTransfers' });
Warehouse.hasMany(StockTransfer, { foreignKey: 'toWarehouseId', as: 'IncomingTransfers' });
StockTransfer.belongsTo(Warehouse, { foreignKey: 'fromWarehouseId', as: 'FromWarehouse' });
StockTransfer.belongsTo(Warehouse, { foreignKey: 'toWarehouseId', as: 'ToWarehouse' });

StockTransfer.hasMany(StockTransferItem, { foreignKey: 'stockTransferId', as: 'items', onDelete: 'CASCADE' });
StockTransferItem.belongsTo(StockTransfer, { foreignKey: 'stockTransferId' });

Product.hasMany(StockTransferItem, { foreignKey: 'productId' });
StockTransferItem.belongsTo(Product, { foreignKey: 'productId' });
ProductBatch.hasMany(StockTransferItem, { foreignKey: 'productBatchId' });
StockTransferItem.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });
Company.hasMany(StockTransfer, { foreignKey: 'companyId' });
StockTransfer.belongsTo(Company, { foreignKey: 'companyId' });

Company.hasMany(WarehouseStockBalance, { foreignKey: 'companyId' });
WarehouseStockBalance.belongsTo(Company, { foreignKey: 'companyId' });
Warehouse.hasMany(WarehouseStockBalance, { foreignKey: 'warehouseId' });
WarehouseStockBalance.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
Product.hasMany(WarehouseStockBalance, { foreignKey: 'productId' });
WarehouseStockBalance.belongsTo(Product, { foreignKey: 'productId' });
ProductBatch.hasMany(WarehouseStockBalance, { foreignKey: 'productBatchId' });
WarehouseStockBalance.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });
Company.hasMany(CompanyProductInventory, { foreignKey: 'companyId' });
CompanyProductInventory.belongsTo(Company, { foreignKey: 'companyId' });
Product.hasMany(CompanyProductInventory, { foreignKey: 'productId' });
CompanyProductInventory.belongsTo(Product, { foreignKey: 'productId' });
Company.hasOne(CompanyInventorySettings, {
  foreignKey: 'companyId',
  as: 'inventorySettings',
});
CompanyInventorySettings.belongsTo(Company, { foreignKey: 'companyId' });

Product.hasMany(InventoryReconciliationCase, { foreignKey: 'productId' });
InventoryReconciliationCase.belongsTo(Product, { foreignKey: 'productId' });
InventoryReconciliationCase.hasMany(InventoryReconciliationItem, {
  foreignKey: 'reconciliationCaseId',
  as: 'items',
  onDelete: 'RESTRICT',
});
InventoryReconciliationItem.belongsTo(InventoryReconciliationCase, {
  foreignKey: 'reconciliationCaseId',
  as: 'reconciliationCase',
});
ProductBatch.hasMany(InventoryReconciliationItem, { foreignKey: 'productBatchId' });
InventoryReconciliationItem.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });

Company.hasMany(ProductionRecipe, { foreignKey: 'companyId' });
ProductionRecipe.belongsTo(Company, { foreignKey: 'companyId' });
Product.hasMany(ProductionRecipe, { foreignKey: 'finishedProductId' });
ProductionRecipe.belongsTo(Product, { foreignKey: 'finishedProductId', as: 'finishedProduct' });
ProductionRecipe.hasMany(ProductionRecipeItem, {
  foreignKey: 'recipeId',
  as: 'items',
  onDelete: 'CASCADE',
});
ProductionRecipeItem.belongsTo(ProductionRecipe, { foreignKey: 'recipeId', as: 'recipe' });
Product.hasMany(ProductionRecipeItem, { foreignKey: 'productId' });
ProductionRecipeItem.belongsTo(Product, { foreignKey: 'productId' });

Company.hasMany(ProductionOrder, { foreignKey: 'companyId' });
ProductionOrder.belongsTo(Company, { foreignKey: 'companyId' });
Warehouse.hasMany(ProductionOrder, { foreignKey: 'warehouseId' });
ProductionOrder.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
ProductionRecipe.hasMany(ProductionOrder, { foreignKey: 'recipeId' });
ProductionOrder.belongsTo(ProductionRecipe, { foreignKey: 'recipeId' });
Product.hasMany(ProductionOrder, { foreignKey: 'productId' });
ProductionOrder.belongsTo(Product, { foreignKey: 'productId' });
ProductionOrder.hasMany(ProductionOrderInput, {
  foreignKey: 'productionOrderId',
  as: 'inputs',
  onDelete: 'CASCADE',
});
ProductionOrderInput.belongsTo(ProductionOrder, { foreignKey: 'productionOrderId' });
ProductionOrder.hasMany(ProductionOrderOutput, {
  foreignKey: 'productionOrderId',
  as: 'outputs',
  onDelete: 'CASCADE',
});
ProductionOrderOutput.belongsTo(ProductionOrder, { foreignKey: 'productionOrderId' });
Product.hasMany(ProductionOrderInput, { foreignKey: 'productId' });
ProductionOrderInput.belongsTo(Product, { foreignKey: 'productId' });
ProductBatch.hasMany(ProductionOrderInput, { foreignKey: 'productBatchId' });
ProductionOrderInput.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });
Product.hasMany(ProductionOrderOutput, { foreignKey: 'productId' });
ProductionOrderOutput.belongsTo(Product, { foreignKey: 'productId' });
ProductBatch.hasMany(ProductionOrderOutput, { foreignKey: 'productBatchId' });
ProductionOrderOutput.belongsTo(ProductBatch, { foreignKey: 'productBatchId' });

Company.hasMany(ProductPackConfiguration, { foreignKey: 'companyId' });
ProductPackConfiguration.belongsTo(Company, { foreignKey: 'companyId' });
Product.hasMany(ProductPackConfiguration, {
  foreignKey: 'rawMaterialProductId',
  as: 'rawPackConfigurations',
});
ProductPackConfiguration.belongsTo(Product, {
  foreignKey: 'rawMaterialProductId',
  as: 'rawMaterialProduct',
});
Product.hasMany(ProductPackConfiguration, {
  foreignKey: 'finishedProductId',
  as: 'finishedPackConfigurations',
});
ProductPackConfiguration.belongsTo(Product, {
  foreignKey: 'finishedProductId',
  as: 'finishedProduct',
});

Company.hasMany(PackingOrder, { foreignKey: 'companyId' });
PackingOrder.belongsTo(Company, { foreignKey: 'companyId' });
ProductBatch.hasMany(PackingOrder, {
  foreignKey: 'sourceProductBatchId',
  as: 'packingOrders',
});
PackingOrder.belongsTo(ProductBatch, {
  foreignKey: 'sourceProductBatchId',
  as: 'sourceBatch',
});
PackingOrder.hasMany(PackingOrderOutput, {
  foreignKey: 'packingOrderId',
  as: 'outputs',
  onDelete: 'RESTRICT',
});
PackingOrderOutput.belongsTo(PackingOrder, { foreignKey: 'packingOrderId' });
Product.hasMany(PackingOrderOutput, { foreignKey: 'productId' });
PackingOrderOutput.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
ProductBatch.hasOne(PackingOrderOutput, { foreignKey: 'productBatchId' });
PackingOrderOutput.belongsTo(ProductBatch, { foreignKey: 'productBatchId', as: 'batch' });

Company.hasMany(InventoryMovement, { foreignKey: 'companyId' });
InventoryMovement.belongsTo(Company, { foreignKey: 'companyId' });
Product.hasMany(InventoryMovement, { foreignKey: 'productId' });
InventoryMovement.belongsTo(Product, { foreignKey: 'productId', as: 'product' });
ProductBatch.hasMany(InventoryMovement, { foreignKey: 'productBatchId' });
InventoryMovement.belongsTo(ProductBatch, { foreignKey: 'productBatchId', as: 'batch' });

Warehouse.hasMany(Sale, { foreignKey: 'warehouseId' });
Sale.belongsTo(Warehouse, { foreignKey: 'warehouseId' });

Warehouse.hasMany(Purchase, { foreignKey: 'warehouseId' });
Purchase.belongsTo(Warehouse, { foreignKey: 'warehouseId' });

const Account = require('./Account');
const JournalEntry = require('./JournalEntry');
const JournalLine = require('./JournalLine');

// Accounting relations
JournalEntry.hasMany(JournalLine, { foreignKey: 'journalEntryId', as: 'lines', onDelete: 'CASCADE' });
JournalLine.belongsTo(JournalEntry, { foreignKey: 'journalEntryId' });

Account.hasMany(JournalLine, { foreignKey: 'accountId' });
JournalLine.belongsTo(Account, { foreignKey: 'accountId', as: 'Account' });

Party.hasMany(JournalLine, { foreignKey: 'partyId' });
JournalLine.belongsTo(Party, { foreignKey: 'partyId', as: 'Party' });

const Brand = require('./Brand');
const ProductVariant = require('./ProductVariant');
const AuditLog = require('./AuditLog');

Customer.hasMany(LoyaltyRedemption, { foreignKey: 'customerId', as: 'loyaltyRedemptions' });
LoyaltyRedemption.belongsTo(Customer, { foreignKey: 'customerId', as: 'customer' });
LoyaltyRedemption.belongsTo(LoyaltyGift, { foreignKey: 'giftId', as: 'gift' });
LoyaltyRedemption.belongsTo(User, { foreignKey: 'performedBy', as: 'performedByUser' });
Customer.hasMany(LoyaltyTransaction, { foreignKey: 'customerId', as: 'loyaltyTransactions' });
LoyaltyTransaction.belongsTo(Customer, { foreignKey: 'customerId', as: 'customer' });
LoyaltyTransaction.belongsTo(LoyaltyRedemption, {
  foreignKey: 'redemptionId',
  as: 'redemption',
});
LoyaltyTransaction.belongsTo(User, { foreignKey: 'performedBy', as: 'performedByUser' });
Sale.hasMany(LoyaltyTransaction, { foreignKey: 'saleId', as: 'loyaltyTransactions' });
LoyaltyTransaction.belongsTo(Sale, { foreignKey: 'saleId', as: 'sale' });

Brand.hasMany(Product, { foreignKey: 'brandId' });
Product.belongsTo(Brand, { foreignKey: 'brandId' });

Product.hasMany(ProductVariant, { foreignKey: 'productId', as: 'variants', onDelete: 'CASCADE' });
ProductVariant.belongsTo(Product, { foreignKey: 'productId' });

User.hasMany(AuditLog, { foreignKey: 'userId' });
AuditLog.belongsTo(User, { foreignKey: 'userId' });

module.exports = {
  Category,
  Product,
  Party,
  Customer,
  Sale,
  SalesItem,
  Purchase,
  PurchaseItem,
  Company,
  CompanyFinancials,
  InvoiceSettings,
  User,
  Owner,
  Document,
  DocumentItem,
  Expense,
  StockAdjustment,
  ProductBatch,
  PromotionalOffer,
  PromotionalCampaign,
  CampaignProduct,
  EInvoice,
  EWayBill,
  NotificationTemplate,
  PaymentIn,
  PaymentOut,
  POSShift,
  POSCounter,
  HoldBill,
  LoyaltyGift,
  LoyaltyRedemption,
  LoyaltyTransaction,
  Warehouse,
  StockMovement,
  StockTransfer,
  StockTransferItem,
  WarehouseStockBalance,
  CompanyProductInventory,
  CompanyInventorySettings,
  InventoryReconciliationCase,
  InventoryReconciliationItem,
  ProductionRecipe,
  ProductionRecipeItem,
  ProductionOrder,
  ProductionOrderInput,
  ProductionOrderOutput,
  ProductPackConfiguration,
  PackingOrder,
  PackingOrderOutput,
  InventoryMovement,
  Account,
  JournalEntry,
  JournalLine,
  Brand,
  ProductVariant,
  AuditLog,
};
