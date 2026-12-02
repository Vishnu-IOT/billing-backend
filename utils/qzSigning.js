'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const normalizePem = (value) => String(value || '').replace(/\\n/g, '\n').trim();
const BACKEND_ROOT = path.resolve(__dirname, '..');

const readPemSetting = (environment, name, label) => {
  const inlineValue = normalizePem(environment[name]);
  const pathValue = normalizePem(environment[`${name}_PATH`]);
  if (inlineValue && pathValue) {
    throw new Error(`Configure ${name} using either its value or its _PATH variable, not both.`);
  }
  if (!pathValue) return inlineValue;

  const filePath = path.isAbsolute(pathValue)
    ? pathValue
    : path.resolve(BACKEND_ROOT, pathValue);
  try {
    return normalizePem(fs.readFileSync(filePath, 'utf8'));
  } catch {
    const error = new Error(`Could not read the configured ${label} file.`);
    error.statusCode = 500;
    throw error;
  }
};

const getQzSigningConfig = (environment = process.env) => {
  const certificate = readPemSetting(environment, 'QZ_CERTIFICATE', 'QZ certificate');
  const privateKey = readPemSetting(environment, 'QZ_PRIVATE_KEY', 'QZ private key');
  if (Boolean(certificate) !== Boolean(privateKey)) {
    throw new Error(
      'Configure both the QZ certificate and private key, using file paths or inline values.',
    );
  }
  return {
    configured: Boolean(certificate && privateKey),
    certificate,
    privateKey,
  };
};

const signQzRequest = (request, privateKey) => {
  if (typeof request !== 'string' || request.length === 0 || request.length > 20000) {
    const error = new Error('QZ signing request must be a non-empty string under 20 KB.');
    error.statusCode = 400;
    throw error;
  }
  if (typeof privateKey !== 'string' || !privateKey.trim()) {
    const error = new Error('QZ Tray signing is not configured on the server.');
    error.statusCode = 503;
    throw error;
  }

  try {
    return crypto
      .sign('RSA-SHA512', Buffer.from(request, 'utf8'), crypto.createPrivateKey(privateKey))
      .toString('base64');
  } catch (cause) {
    const error = new Error('The configured QZ Tray private key could not sign the request.');
    error.statusCode = 500;
    error.cause = cause;
    throw error;
  }
};

module.exports = { getQzSigningConfig, signQzRequest };
