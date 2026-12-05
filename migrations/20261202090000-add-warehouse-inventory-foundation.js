'use strict';

const tableNames = async (queryInterface) =>
  new Set(
    (await queryInterface.showAllTables()).map((table) =>
      String(typeof table === 'string' ? table : table.tableName).toLowerCase()
    )
  );

const hasColumn = (columns, name) =>
  Object.keys(columns).some((column) => column.toLowerCase() === name.toLowerCase());

const addColumnIfMissing = async (queryInterface, table, column, definition) => {
  const columns = await queryInterface.describeTable(table);
  if (!hasColumn(columns, column)) {
    await queryInterface.addColumn(table, column, definition);
  }
};

const createTableIfMissing = async (queryInterface, tables, name, columns) => {
  if (!tables.has(name.toLowerCase())) {
    await queryInterface.createTable(name, columns);
    tables.add(name.toLowerCase());
  }
};

const ensureIndex = async (queryInterface, table, fields, name, unique = false) => {
  const indexes = await queryInterface.showIndex(table);
  const fieldNames = fields.map((field) => field.toLowerCase());
  const exists = indexes.some((index) => {
    const indexedFields = (index.fields || []).map((field) =>
      String(field.attribute || field.name).toLowerCase()
    );
    return Boolean(index.unique) === unique &&
      indexedFields.length === fieldNames.length &&
      indexedFields.every((field, index) => field === fieldNames[index]);
  });
  if (!exists) {
    await queryInterface.addIndex(table, fields, { name, unique });
  }
};

const addForeignKeyIfMissing = async (
  queryInterface,
  table,
  column,
  referencedTable,
  name,
  onDelete = 'RESTRICT'
) => {
  const constraints = await queryInterface.getForeignKeyReferencesForTable(table);
  const exists = constraints.some((constraint) =>
    String(constraint.columnName || '').toLowerCase() === column.toLowerCase() &&
    String(constraint.referencedTableName || constraint.referencedTable || '').toLowerCase() ===
      referencedTable.toLowerCase()
  );
  if (!exists) {
    await queryInterface.addConstraint(table, {
      fields: [column],
      type: 'foreign key',
      name,
      references: { table: referencedTable, field: 'id' },
      onUpdate: 'CASCADE',
      onDelete,
    });
  }
};

const assertRequiredColumns = async (queryInterface, table, requiredColumns) => {
  const columns = await queryInterface.describeTable(table);
  const missing = requiredColumns.filter((column) => !hasColumn(columns, column));
  if (missing.length) {
    throw new Error(
      `Existing ${table} table is missing required columns: ${missing.join(', ')}. ` +
      'Review the schema manually; this migration did not replace or recreate the table.'
    );
  }
};

const createLegacySnapshots = async (queryInterface, Sequelize) => {
  const productColumns = await queryInterface.describeTable('products');
  const batchColumns = await queryInterface.describeTable('product_batches');
  if (!hasColumn(productColumns, 'stockQuantity') || !hasColumn(batchColumns, 'availableQuantity')) {
    throw new Error(
      'Cannot snapshot legacy inventory because products.stockQuantity or ' +
      'product_batches.availableQuantity is missing.'
    );
  }

  const [products] = await queryInterface.sequelize.query(
    `SELECT
       p.id AS productId,
       COALESCE(p.stockQuantity, 0) AS legacyAggregateQuantity,
       COALESCE(batchTotals.batchQuantity, 0) AS legacyBatchQuantity,
       GREATEST(COALESCE(p.stockQuantity, 0) - COALESCE(batchTotals.batchQuantity, 0), 0)
         AS legacyUnbatchedQuantity,
       GREATEST(COALESCE(batchTotals.batchQuantity, 0) - COALESCE(p.stockQuantity, 0), 0)
         AS legacyBatchExcessQuantity
     FROM products p
     LEFT JOIN (
       SELECT productId, SUM(availableQuantity) AS batchQuantity
       FROM product_batches
       GROUP BY productId
     ) batchTotals ON batchTotals.productId = p.id
     WHERE COALESCE(p.stockQuantity, 0) <> 0
        OR COALESCE(batchTotals.batchQuantity, 0) <> 0`
  );
  const [existingCases] = await queryInterface.sequelize.query(
    'SELECT snapshotKey FROM inventory_reconciliation_cases'
  );
  const existingKeys = new Set(existingCases.map((row) => row.snapshotKey));
  const now = new Date();
  const newCases = products
    .filter((row) => !existingKeys.has(`LEGACY_PRODUCT:${row.productId}`))
    .map((row) => ({
      snapshotKey: `LEGACY_PRODUCT:${row.productId}`,
      companyId: null,
      productId: row.productId,
      legacyAggregateQuantity: row.legacyAggregateQuantity,
      legacyBatchQuantity: row.legacyBatchQuantity,
      legacyUnbatchedQuantity: row.legacyUnbatchedQuantity,
      legacyBatchExcessQuantity: row.legacyBatchExcessQuantity,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    }));
  if (newCases.length) {
    await queryInterface.bulkInsert('inventory_reconciliation_cases', newCases);
  }

  const [batchItems] = await queryInterface.sequelize.query(
    `SELECT
       c.id AS reconciliationCaseId,
       b.id AS productBatchId,
       b.companyId AS legacyCompanyId,
       b.availableQuantity AS legacyAvailableQuantity,
       b.quantity AS legacyQuantity
     FROM product_batches b
     JOIN inventory_reconciliation_cases c
       ON c.snapshotKey = CONCAT('LEGACY_PRODUCT:', b.productId)
     LEFT JOIN inventory_reconciliation_items i
       ON i.reconciliationCaseId = c.id AND i.productBatchId = b.id
     WHERE i.id IS NULL`
  );
  if (batchItems.length) {
    await queryInterface.bulkInsert(
      'inventory_reconciliation_items',
      batchItems.map((row) => ({
        ...row,
        createdAt: now,
        updatedAt: now,
      }))
    );
  }
};

module.exports = {
  async up(queryInterface, Sequelize) {
    let tables = await tableNames(queryInterface);
    const requiredLegacyTables = [
      'companies',
      'products',
      'product_batches',
      'warehouses',
      'stock_movements',
      'stock_adjustments',
      'stock_transfers',
      'stock_transfer_items',
    ];
    const missingTables = requiredLegacyTables.filter((table) => !tables.has(table));
    if (missingTables.length) {
      throw new Error(
        `Cannot add warehouse inventory foundation; required tables are missing: ${missingTables.join(', ')}`
      );
    }

    await addColumnIfMissing(queryInterface, 'warehouses', 'companyId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'stock_movements', 'companyId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    const stockMovementColumns = await queryInterface.describeTable('stock_movements');
    if (hasColumn(stockMovementColumns, 'movementType')) {
      await queryInterface.changeColumn('stock_movements', 'movementType', {
        type: Sequelize.ENUM(
          'SALE',
          'PURCHASE',
          'TRANSFER_IN',
          'TRANSFER_OUT',
          'ADJUSTMENT',
          'RETURN',
          'PURCHASE_RETURN',
          'PRODUCTION_CONSUME',
          'PRODUCTION_OUTPUT',
        ),
        allowNull: false,
      });
    }
    await addColumnIfMissing(queryInterface, 'stock_transfers', 'companyId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'stock_transfer_items', 'productBatchId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'stock_adjustments', 'warehouseId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'stock_adjustments', 'productBatchId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    if (tables.has('quick_sale_aliases')) {
      await addColumnIfMissing(queryInterface, 'quick_sale_aliases', 'linkedWarehouseId', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
    }
    const adjustmentColumns = await queryInterface.describeTable('stock_adjustments');
    if (!hasColumn(adjustmentColumns, 'quantity')) {
      throw new Error(
        'Cannot add warehouse adjustments; stock_adjustments.quantity is missing'
      );
    }
    const adjustmentQuantityType = String(adjustmentColumns.quantity.type || '');
    const adjustmentQuantityPrecision = adjustmentQuantityType.match(
      /decimal\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/i
    );
    if (!adjustmentQuantityPrecision) {
      throw new Error(
        `Cannot safely widen stock_adjustments.quantity from ${adjustmentQuantityType}`
      );
    }
    const precision = Number(adjustmentQuantityPrecision[1]);
    const scale = Number(adjustmentQuantityPrecision[2]);
    if (scale < 3 || precision - scale < 12) {
      await queryInterface.changeColumn('stock_adjustments', 'quantity', {
        type: Sequelize.DECIMAL(15, 3),
        allowNull: false,
      });
    }

    const bigId = () => ({
      type: Sequelize.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    });
    const timestamps = {
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    };

    await createTableIfMissing(queryInterface, tables, 'warehouse_stock_balances', {
      id: bigId(),
      companyId: { type: Sequelize.INTEGER, allowNull: false },
      warehouseId: { type: Sequelize.INTEGER, allowNull: false },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      productBatchId: { type: Sequelize.INTEGER, allowNull: true },
      stockKey: { type: Sequelize.STRING(80), allowNull: false },
      availableQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      reservedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      damagedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      expiredQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'company_product_inventory', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      companyId: { type: Sequelize.INTEGER, allowNull: false },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      inventoryType: {
        type: Sequelize.ENUM('MERCHANDISE', 'RAW_MATERIAL', 'FINISHED_GOOD'),
        allowNull: false,
        defaultValue: 'MERCHANDISE',
      },
      stockQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      allowDirectSale: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'company_inventory_settings', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      companyId: { type: Sequelize.INTEGER, allowNull: false },
      warehouseStockEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      reconciledAt: { type: Sequelize.DATE, allowNull: true },
      reconciledBy: { type: Sequelize.INTEGER, allowNull: true },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'inventory_reconciliation_cases', {
      id: bigId(),
      snapshotKey: { type: Sequelize.STRING(80), allowNull: false },
      companyId: { type: Sequelize.INTEGER, allowNull: true },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      legacyAggregateQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      legacyBatchQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      legacyUnbatchedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      legacyBatchExcessQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      status: {
        type: Sequelize.ENUM('PENDING', 'RESOLVED', 'IGNORED'),
        allowNull: false,
        defaultValue: 'PENDING',
      },
      resolutionNotes: { type: Sequelize.TEXT, allowNull: true },
      resolvedBy: { type: Sequelize.INTEGER, allowNull: true },
      resolvedAt: { type: Sequelize.DATE, allowNull: true },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'inventory_reconciliation_items', {
      id: bigId(),
      reconciliationCaseId: { type: Sequelize.BIGINT, allowNull: false },
      productBatchId: { type: Sequelize.INTEGER, allowNull: false },
      legacyCompanyId: { type: Sequelize.INTEGER, allowNull: true },
      legacyAvailableQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      legacyQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'production_recipes', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      companyId: { type: Sequelize.INTEGER, allowNull: false },
      name: { type: Sequelize.STRING(160), allowNull: false },
      finishedProductId: { type: Sequelize.INTEGER, allowNull: false },
      yieldQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      yieldUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      status: {
        type: Sequelize.ENUM('DRAFT', 'ACTIVE', 'ARCHIVED'),
        allowNull: false,
        defaultValue: 'DRAFT',
      },
      notes: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'production_recipe_items', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      recipeId: { type: Sequelize.INTEGER, allowNull: false },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      quantityPerYield: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      itemOrder: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'production_orders', {
      id: bigId(),
      orderNumber: { type: Sequelize.STRING(60), allowNull: false, unique: true },
      companyId: { type: Sequelize.INTEGER, allowNull: false },
      warehouseId: { type: Sequelize.INTEGER, allowNull: false },
      recipeId: { type: Sequelize.INTEGER, allowNull: true },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      status: {
        type: Sequelize.ENUM('DRAFT', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'),
        allowNull: false,
        defaultValue: 'DRAFT',
      },
      plannedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      actualQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: true },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      productionDate: { type: Sequelize.DATE, allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      createdBy: { type: Sequelize.INTEGER, allowNull: true },
      completedAt: { type: Sequelize.DATE, allowNull: true },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'production_order_inputs', {
      id: bigId(),
      productionOrderId: { type: Sequelize.BIGINT, allowNull: false },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      productBatchId: { type: Sequelize.INTEGER, allowNull: true },
      plannedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      consumedQuantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false, defaultValue: 0 },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      ...timestamps,
    });
    await createTableIfMissing(queryInterface, tables, 'production_order_outputs', {
      id: bigId(),
      productionOrderId: { type: Sequelize.BIGINT, allowNull: false },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      productBatchId: { type: Sequelize.INTEGER, allowNull: true },
      quantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
        defaultValue: 'PCS',
      },
      ...timestamps,
    });

    const requiredColumns = {
      warehouse_stock_balances: [
        'companyId', 'warehouseId', 'productId', 'productBatchId', 'stockKey', 'availableQuantity',
        'reservedQuantity', 'damagedQuantity', 'expiredQuantity', 'quantityUnit',
      ],
      company_product_inventory: [
        'companyId', 'productId', 'inventoryType', 'stockQuantity', 'allowDirectSale',
      ],
      company_inventory_settings: ['companyId', 'warehouseStockEnabled', 'reconciledAt'],
      inventory_reconciliation_cases: [
        'snapshotKey', 'productId', 'legacyAggregateQuantity', 'legacyBatchQuantity',
        'legacyUnbatchedQuantity', 'legacyBatchExcessQuantity', 'status',
      ],
      inventory_reconciliation_items: [
        'reconciliationCaseId', 'productBatchId', 'legacyAvailableQuantity', 'legacyQuantity',
      ],
      production_recipes: ['companyId', 'name', 'finishedProductId', 'yieldQuantity', 'status'],
      production_recipe_items: ['recipeId', 'productId', 'quantityPerYield', 'quantityUnit'],
      production_orders: [
        'orderNumber', 'companyId', 'warehouseId', 'productId', 'plannedQuantity', 'status',
      ],
      production_order_inputs: [
        'productionOrderId', 'productId', 'plannedQuantity', 'consumedQuantity',
      ],
      production_order_outputs: ['productionOrderId', 'productId', 'quantity'],
    };
    for (const [table, columns] of Object.entries(requiredColumns)) {
      await assertRequiredColumns(queryInterface, table, columns);
    }

    await ensureIndex(
      queryInterface,
      'warehouse_stock_balances',
      ['companyId', 'warehouseId', 'productId', 'stockKey'],
      'warehouse_stock_balances_scope_key_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'company_inventory_settings',
      ['companyId'],
      'company_inventory_settings_company_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'company_product_inventory',
      ['companyId', 'productId'],
      'company_product_inventory_company_product_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'inventory_reconciliation_cases',
      ['snapshotKey'],
      'inventory_reconciliation_cases_snapshot_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'inventory_reconciliation_items',
      ['reconciliationCaseId', 'productBatchId'],
      'inventory_reconciliation_items_case_batch_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'production_recipes',
      ['companyId', 'name', 'version'],
      'production_recipes_company_name_version_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'production_recipe_items',
      ['recipeId', 'productId'],
      'production_recipe_items_recipe_product_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'production_orders',
      ['companyId', 'status'],
      'production_orders_company_status_idx'
    );
    await ensureIndex(
      queryInterface,
      'production_orders',
      ['companyId', 'warehouseId'],
      'production_orders_company_warehouse_idx'
    );
    for (const [table, fields, name] of [
      ['warehouses', ['companyId'], 'warehouses_company_idx'],
      ['stock_movements', ['companyId', 'warehouseId'], 'stock_movements_company_warehouse_idx'],
      ['stock_transfers', ['companyId'], 'stock_transfers_company_idx'],
      ['stock_transfer_items', ['productBatchId'], 'stock_transfer_items_batch_idx'],
      ['stock_adjustments', ['warehouseId'], 'stock_adjustments_warehouse_idx'],
      ['stock_adjustments', ['productBatchId'], 'stock_adjustments_batch_idx'],
    ]) {
      await ensureIndex(queryInterface, table, fields, name);
    }

    const foreignKeys = [
      ['company_inventory_settings', 'companyId', 'companies', 'company_inventory_settings_company_fk'],
      ['company_product_inventory', 'companyId', 'companies', 'company_product_inventory_company_fk'],
      ['company_product_inventory', 'productId', 'products', 'company_product_inventory_product_fk'],
      ['warehouse_stock_balances', 'companyId', 'companies', 'warehouse_stock_balances_company_fk'],
      ['warehouse_stock_balances', 'warehouseId', 'warehouses', 'warehouse_stock_balances_warehouse_fk'],
      ['warehouse_stock_balances', 'productId', 'products', 'warehouse_stock_balances_product_fk'],
      ['warehouse_stock_balances', 'productBatchId', 'product_batches', 'warehouse_stock_balances_batch_fk', 'SET NULL'],
      ['inventory_reconciliation_cases', 'companyId', 'companies', 'inventory_reconciliation_cases_company_fk'],
      ['inventory_reconciliation_cases', 'productId', 'products', 'inventory_reconciliation_cases_product_fk'],
      ['inventory_reconciliation_items', 'reconciliationCaseId', 'inventory_reconciliation_cases', 'inventory_reconciliation_items_case_fk'],
      ['inventory_reconciliation_items', 'productBatchId', 'product_batches', 'inventory_reconciliation_items_batch_fk'],
      ['production_recipes', 'companyId', 'companies', 'production_recipes_company_fk'],
      ['production_recipes', 'finishedProductId', 'products', 'production_recipes_product_fk'],
      ['production_recipe_items', 'recipeId', 'production_recipes', 'production_recipe_items_recipe_fk'],
      ['production_recipe_items', 'productId', 'products', 'production_recipe_items_product_fk'],
      ['production_orders', 'companyId', 'companies', 'production_orders_company_fk'],
      ['production_orders', 'warehouseId', 'warehouses', 'production_orders_warehouse_fk'],
      ['production_orders', 'recipeId', 'production_recipes', 'production_orders_recipe_fk', 'SET NULL'],
      ['production_orders', 'productId', 'products', 'production_orders_product_fk'],
      ['production_order_inputs', 'productionOrderId', 'production_orders', 'production_order_inputs_order_fk', 'CASCADE'],
      ['production_order_inputs', 'productId', 'products', 'production_order_inputs_product_fk'],
      ['production_order_inputs', 'productBatchId', 'product_batches', 'production_order_inputs_batch_fk', 'SET NULL'],
      ['production_order_outputs', 'productionOrderId', 'production_orders', 'production_order_outputs_order_fk', 'CASCADE'],
      ['production_order_outputs', 'productId', 'products', 'production_order_outputs_product_fk'],
      ['production_order_outputs', 'productBatchId', 'product_batches', 'production_order_outputs_batch_fk', 'SET NULL'],
    ];
    for (const [table, column, referencedTable, name, onDelete] of foreignKeys) {
      await addForeignKeyIfMissing(
        queryInterface,
        table,
        column,
        referencedTable,
        name,
        onDelete || 'RESTRICT'
      );
    }

    tables = await tableNames(queryInterface);
    if (tables.has('warehouses')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'warehouses',
        'companyId',
        'companies',
        'warehouses_company_fk',
        'SET NULL'
      );
    }
    if (tables.has('stock_movements')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'stock_movements',
        'companyId',
        'companies',
        'stock_movements_company_fk',
        'SET NULL'
      );
    }
    if (tables.has('stock_transfers')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'stock_transfers',
        'companyId',
        'companies',
        'stock_transfers_company_fk',
        'SET NULL'
      );
    }
    if (tables.has('stock_transfer_items')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'stock_transfer_items',
        'productBatchId',
        'product_batches',
        'stock_transfer_items_batch_fk',
        'SET NULL'
      );
    }
    if (tables.has('stock_adjustments')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'stock_adjustments',
        'warehouseId',
        'warehouses',
        'stock_adjustments_warehouse_fk',
        'SET NULL'
      );
      await addForeignKeyIfMissing(
        queryInterface,
        'stock_adjustments',
        'productBatchId',
        'product_batches',
        'stock_adjustments_batch_fk',
        'SET NULL'
      );
    }
    if (tables.has('quick_sale_aliases')) {
      await addForeignKeyIfMissing(
        queryInterface,
        'quick_sale_aliases',
        'linkedWarehouseId',
        'warehouses',
        'quick_sale_aliases_warehouse_fk',
        'RESTRICT'
      );
    }

    await createLegacySnapshots(queryInterface, Sequelize);
  },

  async down() {
    throw new Error(
      'This inventory migration snapshots legacy quantities and is intentionally irreversible; ' +
      'review and archive reconciliation data before any manual rollback.'
    );
  },
};
