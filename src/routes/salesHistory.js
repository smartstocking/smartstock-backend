const express = require('express');
const db = require('../db');
const { isNumber } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function requireDate(v, field) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) {
    throw new ApiError(400, `${field} must be a YYYY-MM-DD date string`);
  }
}

// GET /api/sales-history?from=YYYY-MM-DD&to=YYYY-MM-DD&productId=1
// Per-product daily sales entries.
router.get('/', (req, res, next) => {
  try {
    const { from, to, productId } = req.query;
    let sql = 'SELECT * FROM sales_history WHERE user_id = ?';
    const params = [req.user.id];
    if (from) { requireDate(from, 'from'); sql += ' AND date >= ?'; params.push(from); }
    if (to) { requireDate(to, 'to'); sql += ' AND date <= ?'; params.push(to); }
    if (productId) { sql += ' AND product_id = ?'; params.push(productId); }
    sql += ' ORDER BY date DESC';
    const rows = db.prepare(sql).all(...params);
    res.json({ salesHistory: rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/sales-history
// Upserts a per-product daily aggregate: { date, productId, qty, revenue }
router.post('/', (req, res, next) => {
  try {
    const { date, productId, qty, revenue } = req.body || {};
    requireDate(date, 'date');
    if (!productId) throw new ApiError(400, 'productId is required');
    if (!isNumber(qty)) throw new ApiError(400, 'qty must be a number');
    if (!isNumber(revenue)) throw new ApiError(400, 'revenue must be a number');

    const product = db
      .prepare('SELECT id FROM products WHERE id = ? AND user_id = ?')
      .get(productId, req.user.id);
    if (!product) throw new ApiError(404, 'Product not found');

    db.prepare(
      `INSERT INTO sales_history (user_id, product_id, date, qty, revenue)
       VALUES (@user_id, @product_id, @date, @qty, @revenue)
       ON CONFLICT(user_id, product_id, date)
       DO UPDATE SET qty = excluded.qty, revenue = excluded.revenue`
    ).run({ user_id: req.user.id, product_id: productId, date, qty, revenue });

    const row = db
      .prepare('SELECT * FROM sales_history WHERE user_id = ? AND product_id = ? AND date = ?')
      .get(req.user.id, productId, date);
    res.status(201).json({ entry: row });
  } catch (err) {
    next(err);
  }
});

// GET /api/sales-history/totals?from=&to=
// Daily aggregated totals across all products (revenue, tickets, tva).
router.get('/totals', (req, res, next) => {
  try {
    const { from, to } = req.query;
    let sql = 'SELECT * FROM sales_totals WHERE user_id = ?';
    const params = [req.user.id];
    if (from) { requireDate(from, 'from'); sql += ' AND date >= ?'; params.push(from); }
    if (to) { requireDate(to, 'to'); sql += ' AND date <= ?'; params.push(to); }
    sql += ' ORDER BY date DESC';
    const rows = db.prepare(sql).all(...params);
    res.json({ totals: rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/sales-history/totals
// Upserts the daily total: { date, revenue, tickets, tva }
router.post('/totals', (req, res, next) => {
  try {
    const { date, revenue, tickets, tva } = req.body || {};
    requireDate(date, 'date');
    if (!isNumber(revenue)) throw new ApiError(400, 'revenue must be a number');
    if (tickets !== undefined && !isNumber(tickets)) throw new ApiError(400, 'tickets must be a number');
    if (tva !== undefined && !isNumber(tva)) throw new ApiError(400, 'tva must be a number');

    db.prepare(
      `INSERT INTO sales_totals (user_id, date, revenue, tickets, tva)
       VALUES (@user_id, @date, @revenue, @tickets, @tva)
       ON CONFLICT(user_id, date)
       DO UPDATE SET revenue = excluded.revenue, tickets = excluded.tickets, tva = excluded.tva`
    ).run({
      user_id: req.user.id,
      date,
      revenue,
      tickets: tickets ?? 0,
      tva: tva ?? 0,
    });

    const row = db
      .prepare('SELECT * FROM sales_totals WHERE user_id = ? AND date = ?')
      .get(req.user.id, date);
    res.status(201).json({ total: row });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
