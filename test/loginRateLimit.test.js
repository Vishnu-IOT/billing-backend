'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const express = require('express');

const originalLoad = Module._load;
Module._load = function loadWithControllerStubs(request, parent, isMain) {
  const filename = String(parent?.filename || '').replace(/\\/g, '/');
  if (
    filename.endsWith('/routes/usersRoutes.js') &&
    request === '../mysql-controllers/usersController'
  ) {
    return {
      login: (req, res) => res.status(401).json({ success: false }),
      getCurrentUser: (req, res) => res.status(200).json({ success: true }),
    };
  }
  if (
    filename.endsWith('/routes/usersRoutes.js') &&
    request === '../middleware/rbacAuth'
  ) {
    return { authenticateRequest: (req, res, next) => next() };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let usersRoutes;
try {
  usersRoutes = require('../routes/usersRoutes');
} finally {
  Module._load = originalLoad;
}

test('limits only login POSTs and returns the specified 429 JSON response', async (t) => {
  const app = express();
  app.use('/api/users', usersRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/users`;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(`${baseUrl}/login-Auth`, { method: 'POST' });
    assert.equal(response.status, 401);
  }

  const limitedResponse = await fetch(`${baseUrl}/login-Auth`, { method: 'POST' });
  assert.equal(limitedResponse.status, 429);
  assert.deepEqual(await limitedResponse.json(), {
    success: false,
    message: 'Too many login attempts. Try again later.',
  });

  const currentUserResponse = await fetch(`${baseUrl}/me`);
  assert.equal(currentUserResponse.status, 200);
});
