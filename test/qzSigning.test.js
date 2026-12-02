'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getQzSigningConfig, signQzRequest } = require('../utils/qzSigning');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

test('reads public certificate and private key only as a complete signing configuration', () => {
  assert.deepEqual(getQzSigningConfig({}), {
    configured: false,
    certificate: '',
    privateKey: '',
  });
  assert.throws(
    () => getQzSigningConfig({ QZ_CERTIFICATE: 'certificate-only' }),
    /Configure both the QZ certificate and private key/,
  );
  assert.throws(
    () => getQzSigningConfig({
      QZ_CERTIFICATE: 'inline certificate',
      QZ_CERTIFICATE_PATH: 'certificate.pem',
    }),
    /either its value or its _PATH variable, not both/,
  );
  assert.deepEqual(
    getQzSigningConfig({
      QZ_CERTIFICATE: 'certificate',
      QZ_PRIVATE_KEY: privateKey.replace(/\n/g, '\\n'),
    }),
    { configured: true, certificate: 'certificate', privateKey: privateKey.trimEnd() },
  );
});

test('loads certificate and private key from configured file paths', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'billflow-qz-signing-'));
  const certificatePath = path.join(directory, 'digital-certificate.txt');
  const privateKeyPath = path.join(directory, 'private-key.pem');
  try {
    fs.writeFileSync(certificatePath, 'test certificate\n', 'utf8');
    fs.writeFileSync(privateKeyPath, `${privateKey}\n`, 'utf8');
    assert.deepEqual(
      getQzSigningConfig({
        QZ_CERTIFICATE_PATH: certificatePath,
        QZ_PRIVATE_KEY_PATH: privateKeyPath,
      }),
      {
        configured: true,
        certificate: 'test certificate',
        privateKey: privateKey.trimEnd(),
      },
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('reports missing signing files without returning their server paths', () => {
  assert.throws(
    () => getQzSigningConfig({
      QZ_CERTIFICATE_PATH: path.join(os.tmpdir(), 'missing-qz-certificate.pem'),
      QZ_PRIVATE_KEY_PATH: path.join(os.tmpdir(), 'missing-qz-key.pem'),
    }),
    (error) => error.statusCode === 500 &&
      error.message === 'Could not read the configured QZ certificate file.' &&
      !error.message.includes(os.tmpdir()),
  );
});

test('signs the exact QZ request with RSA SHA-512 and returns base64', () => {
  const request = '{"call":"printers.find"}';
  const signature = signQzRequest(request, privateKey);
  assert.equal(
    crypto.verify(
      'RSA-SHA512',
      Buffer.from(request, 'utf8'),
      publicKey,
      Buffer.from(signature, 'base64'),
    ),
    true,
  );
});

test('rejects empty, oversized and unsigned requests', () => {
  assert.throws(() => signQzRequest('', privateKey), { statusCode: 400 });
  assert.throws(() => signQzRequest('x'.repeat(20001), privateKey), { statusCode: 400 });
  assert.throws(() => signQzRequest('request', ''), { statusCode: 503 });
});
