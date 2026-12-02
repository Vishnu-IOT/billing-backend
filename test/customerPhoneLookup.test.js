'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const { Op } = require('sequelize');

const originalLoad = Module._load;
let lookupResult = null;
let lookupOptions = null;
let searchResults = [];
let searchOptions = null;
const Customer = {
  async findOne(options) {
    lookupOptions = options;
    return lookupResult;
  },
  async findAll(options) {
    searchOptions = options;
    return searchResults;
  },
};

Module._load = function loadWithCustomerStub(request, parent, isMain) {
  if (
    request === '../mysql-models/Customer' &&
    String(parent?.filename || '').replace(/\\/g, '/').endsWith('/mysql-controllers/customerController.js')
  ) {
    return Customer;
  }
  return originalLoad.call(this, request, parent, isMain);
};

let controller;
try {
  controller = require('../mysql-controllers/customerController');
} finally {
  Module._load = originalLoad;
}

function responseStub() {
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

test('looks up the phone number only within the authenticated company', async () => {
  lookupResult = { id: 21, companyId: 5, name: 'Existing Customer', phone: '9876543210' };
  const res = responseStub();

  await controller.getCustomerByPhone(
    { query: { phone: '9876543210' }, user: { companyId: 5 } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data, lookupResult);
  assert.deepEqual(lookupOptions.where, { phone: '9876543210', companyId: 5 });
});

test('returns no customer for an unknown phone and rejects invalid phone input', async () => {
  lookupResult = null;
  const notFound = responseStub();
  await controller.getCustomerByPhone(
    { query: { phone: '9876543210' }, user: { companyId: 5 } },
    notFound,
  );
  assert.deepEqual(notFound.body, { success: true, data: null });

  lookupOptions = null;
  const invalid = responseStub();
  await controller.getCustomerByPhone(
    { query: { phone: '123' }, user: { companyId: 5 } },
    invalid,
  );
  assert.equal(invalid.statusCode, 400);
  assert.equal(lookupOptions, null);
});

test('searches normalized phone prefixes only within the authenticated company', async () => {
  const first = { id: 21, companyId: 5, name: 'Ravi', phone: '9876543210' };
  searchResults = [first, { ...first, id: 22 }];
  const res = responseStub();

  await controller.searchCustomersByPhonePrefix(
    { query: { prefix: ' 98-7 ' }, user: { companyId: 5 } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(searchOptions.where, {
    companyId: 5,
    phone: { [Op.like]: '987%' },
  });
  assert.deepEqual(res.body.data, [first]);
  assert.equal(searchOptions.limit, 20);
});

test('returns no suggestions for an empty prefix and rejects overly long prefixes', async () => {
  searchOptions = null;
  const empty = responseStub();
  await controller.searchCustomersByPhonePrefix(
    { query: { prefix: ' - ' }, user: { companyId: 5 } },
    empty,
  );
  assert.deepEqual(empty.body, { success: true, data: [] });
  assert.equal(searchOptions, null);

  const invalid = responseStub();
  await controller.searchCustomersByPhonePrefix(
    { query: { prefix: '12345678901' }, user: { companyId: 5 } },
    invalid,
  );
  assert.equal(invalid.statusCode, 400);

  const missingCompany = responseStub();
  await controller.searchCustomersByPhonePrefix(
    { query: { prefix: '9' }, user: {} },
    missingCompany,
  );
  assert.equal(missingCompany.statusCode, 403);
});
