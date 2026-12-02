'use strict';

const { getQzSigningConfig, signQzRequest } = require('../utils/qzSigning');

const getSigningConfig = (req, res, next) => {
  try {
    const { configured, certificate } = getQzSigningConfig();
    return res.json({
      success: true,
      data: { configured, certificate: configured ? certificate : null },
    });
  } catch (error) {
    return next(error);
  }
};

const signRequest = (req, res, next) => {
  try {
    const { configured, privateKey } = getQzSigningConfig();
    if (!configured) {
      return res.status(503).json({
        success: false,
        message: 'QZ Tray production signing is not configured on the server.',
      });
    }
    const signature = signQzRequest(req.body?.request, privateKey);
    return res.json({ success: true, data: { signature } });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return next(error);
  }
};

module.exports = { getSigningConfig, signRequest };
