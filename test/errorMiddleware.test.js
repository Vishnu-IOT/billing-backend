'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { errorHandler } = require('../middleware/errorMiddleware');

const invokeErrorHandler = (error, statusCode, nodeEnv) => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;
  const loggedErrors = [];
  const response = {
    statusCode,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  process.env.NODE_ENV = nodeEnv;
  console.error = (...args) => loggedErrors.push(args);
  try {
    errorHandler(error, {}, response, () => {});
  } finally {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    console.error = originalConsoleError;
  }

  return { response, loggedErrors };
};

test('production 5xx responses hide error details and log the original error', () => {
  const error = new Error('database connection details');
  const { response, loggedErrors } = invokeErrorHandler(error, 500, 'production');

  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.body, {
    message: 'Internal server error',
    stack: null,
  });
  assert.deepEqual(loggedErrors, [[error]]);
});

test('production 4xx responses preserve the message without exposing a stack', () => {
  const error = new Error('Invalid request');
  const { response, loggedErrors } = invokeErrorHandler(error, 400, 'production');

  assert.equal(response.statusCode, 400);
  assert.deepEqual(response.body, {
    message: 'Invalid request',
    stack: null,
  });
  assert.deepEqual(loggedErrors, [[error]]);
});

test('non-production responses preserve the message and stack', () => {
  const error = new Error('Unexpected failure');
  const { response, loggedErrors } = invokeErrorHandler(error, 500, 'development');

  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.body, {
    message: 'Unexpected failure',
    stack: error.stack,
  });
  assert.deepEqual(loggedErrors, [[error]]);
});
