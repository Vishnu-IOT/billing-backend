'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { allowedQzOrigins, validateQzOrigin } = require('../middleware/qzOrigin');

test('allows only exact configured QZ origins in production', () => {
  const origins = allowedQzOrigins({
    NODE_ENV: 'production',
    QZ_ALLOWED_ORIGINS: 'https://billflow.example, https://admin.billflow.example',
  });
  assert.deepEqual([...origins], [
    'https://billflow.example',
    'https://admin.billflow.example',
  ]);
  assert.equal(origins.has('*'), false);
  assert.equal(origins.has('https://billflow.example/path'), false);
});

test('allows local development origins only outside production', () => {
  assert.equal(
    allowedQzOrigins({ NODE_ENV: 'development' }).has('http://localhost:3000'),
    true,
  );
  assert.equal(
    allowedQzOrigins({ NODE_ENV: 'production' }).has('http://localhost:3000'),
    false,
  );
});

test('rejects disallowed QZ origins before reaching signing handlers', () => {
  let continued = false;
  let statusCode;
  const response = {
    status(code) {
      statusCode = code;
      return { json: (body) => body };
    },
  };
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    QZ_ALLOWED_ORIGINS: process.env.QZ_ALLOWED_ORIGINS,
  };
  process.env.NODE_ENV = 'production';
  delete process.env.QZ_ALLOWED_ORIGINS;
  try {
    validateQzOrigin({ get: () => 'https://untrusted.example' }, response, () => {
      continued = true;
    });
  } finally {
    if (previous.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.NODE_ENV;
    if (previous.QZ_ALLOWED_ORIGINS === undefined) delete process.env.QZ_ALLOWED_ORIGINS;
    else process.env.QZ_ALLOWED_ORIGINS = previous.QZ_ALLOWED_ORIGINS;
  }
  assert.equal(statusCode, 403);
  assert.equal(continued, false);
});

test('rejects HTTP origins in production even if explicitly configured', () => {
  let continued = false;
  let statusCode;
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    QZ_ALLOWED_ORIGINS: process.env.QZ_ALLOWED_ORIGINS,
  };
  process.env.NODE_ENV = 'production';
  process.env.QZ_ALLOWED_ORIGINS = 'http://billflow.example';
  try {
    validateQzOrigin({ get: () => 'http://billflow.example' }, {
      status(code) {
        statusCode = code;
        return { json: (body) => body };
      },
    }, () => {
      continued = true;
    });
  } finally {
    if (previous.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.NODE_ENV;
    if (previous.QZ_ALLOWED_ORIGINS === undefined) delete process.env.QZ_ALLOWED_ORIGINS;
    else process.env.QZ_ALLOWED_ORIGINS = previous.QZ_ALLOWED_ORIGINS;
  }
  assert.equal(statusCode, 403);
  assert.equal(continued, false);
});
