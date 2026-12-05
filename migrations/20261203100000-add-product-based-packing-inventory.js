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
  const expected = fields.map((field) => field.toLowerCase());
  const exists = indexes.some((index) => {
    const actual = (index.fields || []).map((field) =>
      String(field.attribute || field.name).toLowerCase()
    );
    return Boolean(index.unique) === unique &&
      actual.length === expected.length &&
      actual.every((field, position) => field === expected[position]);
  });
  if (!exists) {
    await queryInterface.addIndex(table, fields, { name, unique });
  }
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const tables = await tableNames(queryInterface);
    const required = [
      'companies',
      'products',
      'product_batches',
      'company_product_inventory',
      'stock_movements',
      'inventory_reconciliation_cases',
      'inventory_reconciliation_items',
    ];
    const missing = required.filter((table) => !tables.has(table));
    if (missing.length) {
      throw new Error(`Product inventory migration requires tables: ${missing.join(', ')}`);
    }

    await addColumnIfMissing(queryInterface, 'product_batches', 'reconciliationStatus', {
      type: Sequelize.ENUM('PENDING', 'VERIFIED', 'ARCHIVED'),
      allowNull: false,
      defaultValue: 'PENDING',
    });
    await addColumnIfMissing(queryInterface, 'company_product_inventory', 'isActive', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    });
    await addColumnIfMissing(
      queryInterface,
      'inventory_reconciliation_cases',
      'physicalCountQuantity',
      { type: Sequelize.DECIMAL(15, 6), allowNull: true }
    );
    await addColumnIfMissing(
      queryInterface,
      'inventory_reconciliation_items',
      'physicalCountQuantity',
      { type: Sequelize.DECIMAL(15, 6), allowNull: true }
    );

    const timestamps = {
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    };
    const sourceBatch = {
      model: 'product_batches',
      key: 'id',
    };

    await createTableIfMissing(queryInterface, tables, 'product_pack_configurations', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      companyId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'companies', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      rawMaterialProductId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      finishedProductId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      rawQuantityPerPack: { type: Sequelize.DECIMAL(15, 6), allowNull: false },
      isActive: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps,
    });
    await ensureIndex(
      queryInterface,
      'product_pack_configurations',
      ['companyId', 'finishedProductId'],
      'product_pack_configurations_company_finished_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'product_pack_configurations',
      ['companyId', 'rawMaterialProductId', 'isActive'],
      'product_pack_configurations_company_raw_active_idx'
    );

    await createTableIfMissing(queryInterface, tables, 'packing_orders', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      companyId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'companies', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      packingNumber: { type: Sequelize.STRING(60), allowNull: false },
      idempotencyKey: { type: Sequelize.STRING(120), allowNull: false, unique: true },
      sourceProductBatchId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: sourceBatch,
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      status: {
        type: Sequelize.ENUM('COMPLETED', 'CANCELLED'),
        allowNull: false,
        defaultValue: 'COMPLETED',
      },
      productionDate: { type: Sequelize.DATE, allowNull: false },
      wastageQuantity: {
        type: Sequelize.DECIMAL(15, 6),
        allowNull: false,
        defaultValue: 0,
      },
      consumedQuantity: { type: Sequelize.DECIMAL(15, 6), allowNull: false },
      notes: { type: Sequelize.TEXT, allowNull: true },
      createdBy: { type: Sequelize.INTEGER, allowNull: true },
      completedAt: { type: Sequelize.DATE, allowNull: false },
      ...timestamps,
    });
    await ensureIndex(
      queryInterface,
      'packing_orders',
      ['companyId', 'packingNumber'],
      'packing_orders_company_number_uq',
      true
    );
    await ensureIndex(
      queryInterface,
      'packing_orders',
      ['companyId', 'productionDate'],
      'packing_orders_company_date_idx'
    );

    await createTableIfMissing(queryInterface, tables, 'packing_order_outputs', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      packingOrderId: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'packing_orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      productId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      productBatchId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        unique: true,
        references: sourceBatch,
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      quantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      quantityUnit: {
        type: Sequelize.ENUM('PCS', 'KG'),
        allowNull: false,
      },
      ...timestamps,
    });
    await ensureIndex(
      queryInterface,
      'packing_order_outputs',
      ['packingOrderId', 'productId'],
      'packing_order_outputs_order_product_idx'
    );

    await createTableIfMissing(queryInterface, tables, 'inventory_movements', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      companyId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'companies', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      productId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'products', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      productBatchId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: sourceBatch,
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      movementType: {
        type: Sequelize.ENUM(
          'PURCHASE_RECEIPT',
          'PACKING_CONSUMPTION',
          'PACKING_OUTPUT',
          'SALE',
          'PURCHASE_RETURN',
          'SALES_RETURN',
          'ADJUSTMENT',
          'OPENING_BALANCE',
          'REVERSAL'
        ),
        allowNull: false,
      },
      quantityDelta: { type: Sequelize.DECIMAL(15, 6), allowNull: false },
      quantityUnit: { type: Sequelize.ENUM('PCS', 'KG'), allowNull: false },
      referenceType: { type: Sequelize.STRING(40), allowNull: false },
      referenceId: { type: Sequelize.STRING(80), allowNull: false },
      referenceLineId: { type: Sequelize.BIGINT, allowNull: true },
      idempotencyKey: { type: Sequelize.STRING(120), allowNull: false, unique: true },
      reversalOfMovementId: {
        type: Sequelize.BIGINT,
        allowNull: true,
        references: { model: 'inventory_movements', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      reason: { type: Sequelize.TEXT, allowNull: true },
      performedBy: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
    });
    await ensureIndex(
      queryInterface,
      'inventory_movements',
      ['companyId', 'productId', 'createdAt', 'id'],
      'inventory_movements_company_product_created_idx'
    );
    await ensureIndex(
      queryInterface,
      'inventory_movements',
      ['productBatchId', 'createdAt', 'id'],
      'inventory_movements_batch_created_idx'
    );
    await ensureIndex(
      queryInterface,
      'inventory_movements',
      ['referenceType', 'referenceId'],
      'inventory_movements_reference_idx'
    );

    await createTableIfMissing(queryInterface, tables, 'legacy_stock_movements_archive', {
      sourceMovementId: { type: Sequelize.BIGINT, primaryKey: true },
      companyId: { type: Sequelize.INTEGER, allowNull: true },
      legacyWarehouseId: { type: Sequelize.INTEGER, allowNull: true },
      productId: { type: Sequelize.INTEGER, allowNull: false },
      legacyBatchId: { type: Sequelize.INTEGER, allowNull: true },
      movementType: { type: Sequelize.STRING(40), allowNull: false },
      quantity: { type: Sequelize.DECIMAL(15, 3), allowNull: false },
      quantityUnit: { type: Sequelize.STRING(20), allowNull: true },
      referenceType: { type: Sequelize.STRING(255), allowNull: true },
      referenceId: { type: Sequelize.STRING(255), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      performedBy: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await ensureIndex(
      queryInterface,
      'legacy_stock_movements_archive',
      ['productId', 'createdAt', 'sourceMovementId'],
      'legacy_stock_movement_archive_product_created_idx'
    );
    await queryInterface.sequelize.query(
      `INSERT IGNORE INTO legacy_stock_movements_archive
         (sourceMovementId, companyId, legacyWarehouseId, productId, legacyBatchId,
          movementType, quantity, quantityUnit, referenceType, referenceId, notes,
          performedBy, createdAt, updatedAt)
       SELECT id, companyId, warehouseId, productId, batchId, movementType, quantity,
              quantityUnit, referenceType, referenceId, notes, performedBy, createdAt, updatedAt
       FROM stock_movements`
    );
  },

  async down(queryInterface) {
    const tables = await tableNames(queryInterface);
    const protectedTables = [
      'inventory_movements',
      'packing_order_outputs',
      'packing_orders',
      'product_pack_configurations',
      'legacy_stock_movements_archive',
    ].filter((table) => tables.has(table));
    if (protectedTables.length) {
      throw new Error(
        'This migration creates inventory history; rollback is disabled to prevent data loss. ' +
        `Archive or explicitly migrate these tables first: ${protectedTables.join(', ')}`
      );
    }
  },
};
