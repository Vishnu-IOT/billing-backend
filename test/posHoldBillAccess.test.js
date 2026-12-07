'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const heldBills = [
  {
    id: 101,
    companyId: 5,
    userId: 7,
    status: 'HELD',
    cartData: '[]',
    toJSON() {
      return { ...this };
    },
    async update(values) {
      Object.assign(this, values);
    },
  },
  {
    id: 102,
    companyId: 5,
    userId: 8,
    status: 'HELD',
    cartData: '[]',
    toJSON() {
      return { ...this };
    },
    async update(values) {
      Object.assign(this, values);
    },
  },
  {
    id: 103,
    companyId: 6,
    userId: 9,
    status: 'HELD',
    cartData: '[]',
    toJSON() {
      return { ...this };
    },
    async update(values) {
      Object.assign(this, values);
    },
  },
];

function installMock(modulePath, exports) {
  const resolvedPath = require.resolve(modulePath);
  require.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports,
  };
}

function matchesWhere(record, where) {
  return Object.entries(where).every(([key, value]) =>
    Number.isNaN(Number(value))
      ? record[key] === value
      : Number(record[key]) === Number(value)
  );
}

const HoldBill = {
  async findAll({ where }) {
    return heldBills.filter((bill) => matchesWhere(bill, where));
  },
  async findOne({ where }) {
    return heldBills.find((bill) => matchesWhere(bill, where)) || null;
  },
};

installMock('../config/sqldb', {});
installMock('../mysql-models/POSShift', {});
installMock('../mysql-models/HoldBill', HoldBill);
installMock('../mysql-models/SalesBill', {});
installMock('../mysql-models/Users', {});
installMock('../mysql-models/POSCounter', {});

const {
  getHoldCarts,
  resumeHoldCart,
  cancelHoldCart,
} = require('../mysql-controllers/posController');

function response() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function user(id, role = 'Staff', companyId = 5) {
  return { id, role, companyId };
}

test.beforeEach(() => {
  heldBills.forEach((bill) => {
    bill.status = 'HELD';
  });
});

test('staff list only their own active held bills; owners and admins see their company', async () => {
  const staffResponse = response();
  await getHoldCarts({ loyaltyUser: user(7) }, staffResponse);
  assert.deepEqual(staffResponse.body.data.map((bill) => bill.id), [101]);

  for (const role of ['Admin', 'Owner']) {
    const adminResponse = response();
    await getHoldCarts({ loyaltyUser: user(9, role) }, adminResponse);
    assert.deepEqual(adminResponse.body.data.map((bill) => bill.id), [101, 102]);
  }
});

test('staff cannot resume or cancel another cashier held bill', async () => {
  const resumeResponse = response();
  await resumeHoldCart(
    { loyaltyUser: user(7), params: { id: '102' } },
    resumeResponse
  );
  assert.equal(resumeResponse.statusCode, 404);
  assert.equal(heldBills[1].status, 'HELD');

  const cancelResponse = response();
  await cancelHoldCart(
    { loyaltyUser: user(7), params: { id: '102' } },
    cancelResponse
  );
  assert.equal(cancelResponse.statusCode, 404);
  assert.equal(heldBills[1].status, 'HELD');
});

test('admins can resume another staff held bill within their company', async () => {
  const adminResponse = response();
  await resumeHoldCart(
    { loyaltyUser: user(9, 'Admin'), params: { id: '102' } },
    adminResponse
  );

  assert.equal(adminResponse.statusCode, 200);
  assert.equal(heldBills[1].status, 'RESUMED');
});

test('admin access does not extend to another company', async () => {
  const adminResponse = response();
  await cancelHoldCart(
    { loyaltyUser: user(9, 'Admin'), params: { id: '103' } },
    adminResponse
  );

  assert.equal(adminResponse.statusCode, 404);
  assert.equal(heldBills[2].status, 'HELD');
});
