'use strict';

const DEVELOPMENT_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

const allowedQzOrigins = (environment = process.env) => {
  const configured = String(environment.QZ_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const origins = new Set(configured);
  if (environment.NODE_ENV !== 'production') {
    DEVELOPMENT_ORIGINS.forEach((origin) => origins.add(origin));
  }
  return origins;
};

const validateQzOrigin = (req, res, next) => {
  const origin = req.get('origin');
  const allowed = allowedQzOrigins();
  console.log('QZ Origin Validation:', { origin, allowed: Array.from(allowed) });
  if (typeof origin === 'string' && allowed.has(origin)) {
    try {
      const parsed = new URL(origin);
      if (
        parsed.origin === origin &&
        (process.env.NODE_ENV !== 'production' || parsed.protocol === 'https:')
      ) {
        return next();
      }
    } catch {
      // Reject malformed origins below.
    }
  }
  return res.status(403).json({
    success: false,
    message: 'This origin is not allowed to use QZ Tray barcode printing.',
  });
};

module.exports = { allowedQzOrigins, validateQzOrigin };
