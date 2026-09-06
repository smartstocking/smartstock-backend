require('dotenv').config();

if (!process.env.JWT_SECRET) {
  console.error('Missing JWT_SECRET in environment. Copy .env.example to .env and set it.');
  process.exit(1);
}

const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');

require('./db'); // side effect: opens sqlite file and runs schema.sql

const { requireAuth } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const customerRoutes = require('./routes/customers');
const taskRoutes = require('./routes/tasks');
const bonRoutes = require('./routes/bons');
const salesHistoryRoutes = require('./routes/salesHistory');
const employeeRoutes = require('./routes/employees');
const expenseRoutes = require('./routes/expenses');
const timeEntryRoutes = require('./routes/timeEntries');
const billingRoutes = require('./routes/billing');
const frischeRoutes = require('./routes/frische');
const copilotRoutes = require('./routes/copilot');

const app = express();

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || true,
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'smartstock-backend' }));

// Public auth routes (register/login/logout are public, /me requires auth internally)
app.use('/api/auth', authRoutes);

// Billing: create-checkout-session requires auth (enforced inside the route),
// webhook must stay public since Stripe calls it directly.
app.use('/api/billing', billingRoutes);

// Everything below requires a valid JWT, scoped to req.user.id inside each route.
app.use('/api/products', requireAuth, productRoutes);
app.use('/api/customers', requireAuth, customerRoutes);
app.use('/api/tasks', requireAuth, taskRoutes);
app.use('/api/bons', requireAuth, bonRoutes);
app.use('/api/sales-history', requireAuth, salesHistoryRoutes);
app.use('/api/employees', requireAuth, employeeRoutes);
app.use('/api/expenses', requireAuth, expenseRoutes);
app.use('/api/time-entries', requireAuth, timeEntryRoutes);
app.use('/api/freshness', requireAuth, frischeRoutes);
app.use('/api/copilot', requireAuth, copilotRoutes);

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`SmartStock Pro backend listening on http://localhost:${PORT}`);
});
