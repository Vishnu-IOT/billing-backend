'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('quick_sale_aliases', 'linkedProductBatchId', {
      type: Sequelize.INTEGER,
      allowNull: true,
      references: { model: 'product_batches', key: 'id' },
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addColumn('quick_sale_aliases', 'linkedQuantity', {
      type: Sequelize.DECIMAL(15, 3),
      allowNull: false,
      defaultValue: 0,
    });
    await queryInterface.addIndex('quick_sale_aliases', ['linkedProductBatchId'], {
      name: 'quick_sale_aliases_batch_idx',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex(
      'quick_sale_aliases',
      'quick_sale_aliases_batch_idx',
    );
    await queryInterface.removeColumn('quick_sale_aliases', 'linkedQuantity');
    await queryInterface.removeColumn('quick_sale_aliases', 'linkedProductBatchId');
  },
};
