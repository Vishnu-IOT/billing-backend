const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { login, getCurrentUser } = require('../mysql-controllers/usersController');
const { authenticateRequest } = require('../middleware/rbacAuth');
const router = express.Router();

const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: 'Too many login attempts. Try again later.',
  }),
});

router.post('/login-Auth', loginRateLimit, login);
router.get('/me', authenticateRequest, getCurrentUser);

module.exports = router;
