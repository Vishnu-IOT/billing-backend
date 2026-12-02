'use strict';

const express = require('express');
const { getSigningConfig, signRequest } = require('../mysql-controllers/qzSigningController');
const { validateQzOrigin } = require('../middleware/qzOrigin');

const router = express.Router();

router.get('/signing-config', validateQzOrigin, getSigningConfig);
router.post('/sign', validateQzOrigin, signRequest);

module.exports = router;
