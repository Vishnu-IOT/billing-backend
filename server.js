const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const helmet = require('helmet');
const { errorHandler } = require('./middleware/errorMiddleware');
const { authenticateRequest } = require('./middleware/rbacAuth');
const { authorizeApiRequest } = require('./middleware/authorizeApiRequest');
require('./mysql-models/modelfk');

// Load env vars
dotenv.config();

// Connect to database
// await connectDB();

const app = express();

// Middleware
app.use(helmet());

if (process.env.ALLOWED_ORIGINS === undefined) {
  if (process.env.NODE_ENV === 'production') {
    console.warn('ALLOWED_ORIGINS is unset in production; CORS is permissive.');
  }
  app.use(cors());
} else {
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.use(cors({ origin: allowedOrigins }));
}

const trustProxyValue = (process.env.TRUST_PROXY || '').trim();
if (trustProxyValue) {
  const normalizedTrustProxyValue = trustProxyValue.toLowerCase();
  const trustProxySetting = normalizedTrustProxyValue === 'true'
    ? true
    : normalizedTrustProxyValue === 'false'
      ? false
      : /^\d+$/.test(trustProxyValue)
        ? Number(trustProxyValue)
        : trustProxyValue;
  app.set('trust proxy', trustProxySetting);
}

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// Routes
app.use('/api/users', require('./routes/usersRoutes'));
app.use('/api/roles', require('./routes/rolesRoutes'));
app.use('/api/permissions', require('./routes/permissionsRoutes'));
app.use('/api', authenticateRequest, authorizeApiRequest);
app.use('/api/parties', require('./routes/partyRoutes'));
app.use('/api/customers', require('./routes/customerRoutes'));
app.use('/api/loyalty', require('./routes/loyaltyRoutes'));
app.use('/api/qz', require('./routes/qzRoutes'));
app.use('/api/products', require('./routes/productRoutes'));
app.use('/api/sales', require('./routes/salesRoutes'));
app.use('/api/quick-sales', require('./routes/quickSalesRoutes'));
app.use('/api/promotions', require('./routes/promotionRoutes'));
app.use('/api/purchase', require('./routes/purchaseRoutes'));
app.use('/api/purchase-returns', require('./routes/purchaseReturnRoutes'));
app.use('/api/category', require('./routes/categoryRoutes'));
app.use('/api/company', require('./routes/companyRoutes'));
app.use('/api/dashboard', require('./routes/dashboardRoutes'));
app.use('/api/documents', require('./routes/documentRoutes'));
app.use('/api/compliance', require('./routes/complianceRoutes'));
app.use('/api/expenses', require('./routes/expenseRoutes'));
app.use('/api/analytics', require('./routes/analyticsRoutes'));
app.use('/api/inventory', require('./routes/inventoryRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/owners', require('./routes/ownerRoutes'));
app.use('/api/settings', require('./routes/settingsRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/pos', require('./routes/posRoutes'));
app.use('/api/accounting', require('./routes/accountingRoutes'));
app.use('/api/brands', require('./routes/brandRoutes'));
app.use('/api/variants', require('./routes/variantRoutes'));
app.use('/api/audit-logs', require('./routes/auditRoutes'));
app.use('/api/app-settings', require('./routes/appSettingsRoutes'));
app.use('/api/reports', require('./routes/reportsRoutes'));


app.get('/', (req, res) => {
  res.send('API is working for Sales Website');
});

app.get('/new', (req, res) => {
  res.send('API is working on new platform!');
});

// Error Middleware
app.use(errorHandler);

const PORT = process.env.PORT || 5001;

app.listen(PORT, '0.0.0.0', () =>
  console.log(`Server started on port ${PORT}`)
);
