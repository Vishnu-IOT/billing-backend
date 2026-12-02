'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const jwt = require('jsonwebtoken');

const state = {};
const resetState = () => {
  state.compareCalls = [];
  state.compareResult = false;
  state.hashCalls = [];
  state.findOneCalls = [];
  state.findOneResult = null;
  state.findByPkCalls = [];
  state.authenticatedUser = {
    id: 17,
    companyId: 1,
    is_active: true,
    role: 'Admin',
  };
  state.company = { id: 1, is_active: true };
  state.assignableRole = {
    id: 5,
    isSystem: true,
    systemKey: 'STAFF',
  };
  state.auditCalls = [];
  state.lastLoginAt = null;
  state.updateError = null;
  state.createdUser = {
    id: 23,
    get: () => ({
      id: 23,
      companyId: 1,
      name: 'Test User',
      email: 'test@example.com',
      password_hash: 'hashed-password',
    }),
  };
};
resetState();

const usersModel = {
  findOne: async (options) => {
    state.findOneCalls.push(options);
    return state.findOneResult;
  },
  findByPk: async (id) => {
    state.findByPkCalls.push(id);
    return state.authenticatedUser;
  },
  create: async (values) => {
    state.createdValues = values;
    return state.createdUser;
  },
  count: async () => 1,
};
const companyModel = {
  findByPk: async () => state.company,
};
const roleModel = {
  findOne: async () => state.assignableRole,
};
const bcryptStub = {
  compare: async (password, hash) => {
    state.compareCalls.push([password, hash]);
    return state.compareResult;
  },
  hash: async (password, cost) => {
    state.hashCalls.push([password, cost]);
    return 'hashed-password';
  },
};

const moduleStubs = new Map([
  [require.resolve('../mysql-models/Users'), usersModel],
  [require.resolve('../mysql-models/Company'), companyModel],
  [require.resolve('../mysql-models/Company_Financials'), {}],
  [require.resolve('../mysql-models/Role'), roleModel],
  [require.resolve('../mysql-models/RolePermission'), {}],
  [require.resolve('../mysql-models/Permission'), {}],
  [require.resolve('../config/sqldb'), {}],
  [
    require.resolve('../mysql-controllers/auditController'),
    { logAuditEvent: async (entry) => state.auditCalls.push(entry) },
  ],
  [
    require.resolve('../rbac/permissionCatalog'),
    { systemRoleDefinitions: { ADMIN: {}, STAFF: {}, PURCHASE_MANAGER: {} } },
  ],
  [
    require.resolve('../rbac/resolvePermissions'),
    {
      resolveUserAccess: async () => ({
        role: {
          id: 5,
          name: 'Staff',
          systemKey: 'STAFF',
        },
        permissions: [],
      }),
    },
  ],
  [require.resolve('bcryptjs'), bcryptStub],
]);
const originalModules = new Map();
for (const [filename, exports] of moduleStubs) {
  originalModules.set(filename, require.cache[filename]);
  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
  };
}

let usersController;
let companyController;
let rbacAuth;
let loyaltyAuth;
try {
  usersController = require('../mysql-controllers/usersController');
  companyController = require('../mysql-controllers/companyController');
  rbacAuth = require('../middleware/rbacAuth');
  loyaltyAuth = require('../middleware/loyaltyAuth');
} finally {
  for (const [filename, originalModule] of originalModules) {
    if (originalModule) require.cache[filename] = originalModule;
    else delete require.cache[filename];
  }
}

const makeResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const withEnvironment = async (values, callback) => {
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]])
  );
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await callback();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const makeLoginUser = () => ({
  id: 17,
  companyId: 1,
  email: 'test@example.com',
  name: 'Test User',
  role: 'Staff',
  password_hash: 'stored-hash',
  is_active: true,
  update: async (values) => {
    if (state.updateError) throw state.updateError;
    state.lastLoginAt = values.last_login_at;
  },
});

const loginSuccessfully = async (expiresIn) => {
  const user = makeLoginUser();
  state.findOneResult = user;
  state.compareResult = true;
  const response = makeResponse();
  await withEnvironment(
    {
      JWT_SECRET: crypto.randomBytes(32).toString('hex'),
      JWT_EXPIRES_IN: expiresIn,
    },
    async () => {
      await usersController.login(
        { body: { email: user.email, password: 'valid-password' } },
        response
      );
      const decoded = jwt.decode(response.body.token, { complete: true });
      assert.equal(decoded.header.alg, 'HS256');
      assert.equal(decoded.payload.exp - decoded.payload.iat, expiresIn === undefined ? 86400 : 600);
    }
  );
  return response;
};

test('login performs a dummy bcrypt comparison when the email is unknown', async () => {
  resetState();
  const response = makeResponse();

  await usersController.login(
    { body: { email: ' unknown@example.com ', password: 'provided-password' } },
    response
  );

  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.body, {
    success: false,
    message: 'Invalid credentials',
  });
  assert.equal(state.compareCalls.length, 1);
  assert.equal(state.compareCalls[0][0], 'provided-password');
  assert.match(state.compareCalls[0][1], /^\$2[aby]\$10\$/);
  assert.deepEqual(state.findOneCalls[0], {
    where: { email: ' unknown@example.com ' },
  });
});

test('login signs HS256 tokens with the configured expiration and records last login', async () => {
  resetState();
  const response = await loginSuccessfully('10m');

  assert.equal(response.statusCode, 200);
  assert.ok(state.lastLoginAt instanceof Date);
});

test('login uses the one-day expiration by default', async () => {
  resetState();
  const response = await loginSuccessfully(undefined);

  assert.equal(response.statusCode, 200);
});

test('a last-login timestamp failure is logged but does not block login', async () => {
  resetState();
  state.updateError = new Error('timestamp update failed');
  const originalConsoleError = console.error;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args);
  try {
    const response = await loginSuccessfully('10m');
    assert.equal(response.statusCode, 200);
    assert.equal(loggedErrors.length, 1);
    assert.equal(loggedErrors[0][1], state.updateError);
  } finally {
    console.error = originalConsoleError;
  }
});

test('RBAC and loyalty authentication reject tokens signed with HS384', async () => {
  resetState();
  const secret = crypto.randomBytes(32).toString('hex');
  const token = jwt.sign({ id: 17 }, secret, { algorithm: 'HS384', expiresIn: '1h' });

  await withEnvironment({ JWT_SECRET: secret }, async () => {
    for (const authenticate of [
      rbacAuth.authenticateRequest,
      loyaltyAuth.authenticateLoyaltyUser,
    ]) {
      const response = makeResponse();
      let nextCalled = false;
      await authenticate(
        { headers: { authorization: `Bearer ${token}` } },
        response,
        () => {
          nextCalled = true;
        }
      );
      assert.equal(response.statusCode, 401);
      assert.deepEqual(response.body, {
        success: false,
        message: 'Invalid or expired authentication token',
      });
      assert.equal(nextCalled, false);
    }
  });
});

test('user creation rejects passwords shorter than eight characters and accepts eight', async () => {
  resetState();
  const request = (password) => ({
    params: { companyId: '1' },
    user: { id: 17, companyId: 1 },
    isSystemAdministrator: true,
    ip: '127.0.0.1',
    body: {
      name: 'Test User',
      email: 'test@example.com',
      password,
      roleId: 5,
    },
  });

  const shortResponse = makeResponse();
  await companyController.addUser(request('1234567'), shortResponse);
  assert.equal(shortResponse.statusCode, 400);
  assert.equal(state.hashCalls.length, 0);

  const validResponse = makeResponse();
  await companyController.addUser(request('12345678'), validResponse);
  assert.equal(validResponse.statusCode, 201);
  assert.deepEqual(state.hashCalls, [['12345678', 10]]);
});
