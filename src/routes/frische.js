const express = require('express');
const db = require('../db');
const { isNonEmptyString, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

// Freshness/expiry tracking (MHD/DLC) for perishable deliveries.
const WRITABLE_FIELDS = ['product', 'qty', 'storage', 'expiresAt', 'deliveredAt', 'lot', 'supplier', 'temp', 'notes'];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM freshness_items WHERE id = ? AND user_id = ?').get(id, userId);
}

function rowToApi(row) {
  return {
    id: row.id,
    product: row.product,
    qty: row.qty,
    storage: row.storage,
    expiresAt: row.expires_at,
    deliveredAt: row.delivered_at,
    lot: row.lot,
    supplier: row.supplier,
    temp: row.temp,
    notes: row.notes,
  };
}

// GET /api/freshness
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM freshness_items WHERE user_id = ? ORDER BY expires_at ASC')
    .all(req.user.id);
  res.json({ items: rows.map(rowToApi) });
});

// POST /api/freshness
router.post('/', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.product)) throw new ApiError(400, 'product is required');
    if (!isNonEmptyString(body.expiresAt)) throw new ApiError(400, 'expiresAt is required');

    const data = pick(body, WRITABLE_FIELDS);
    const info = db.prepare(
      `INSERT INTO freshness_items (user_id, product, qty, storage, expires_at, delivered_at, lot, supplier, temp, notes)
       VALUES (@user_id, @product, @qty, @storage, @expires_at, @delivered_at, @lot, @supplier, @temp, @notes)`
    ).run({
      user_id: req.user.id,
      product: data.product.trim(),
      qty: data.qty ?? null,
      storage: data.storage ?? 'frigo',
      expires_at: data.expiresAt,
      delivered_at: data.deliveredAt || new Date().toISOString().slice(0, 10),
      lot: data.lot ?? null,
      supplier: data.supplier ?? null,
      temp: data.temp ?? null,
      notes: data.notes ?? null,
    });

    const row = getOwned(info.lastInsertRowid, req.user.id);
    res.status(201).json({ item: rowToApi(row) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/freshness/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Item not found');
    db.prepare('DELETE FROM freshness_items WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
