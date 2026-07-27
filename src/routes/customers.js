const express = require('express');
const db = require('../db');
const { isNonEmptyString, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const WRITABLE_FIELDS = [
  'first_name', 'last_name', 'phone', 'email', 'visits',
  'total_spent', 'points', 'last_visit', 'notes',
];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM customers WHERE id = ? AND user_id = ?').get(id, userId);
}

// GET /api/customers
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM customers WHERE user_id = ? ORDER BY last_name, first_name ASC')
    .all(req.user.id);
  res.json({ customers: rows });
});

// GET /api/customers/:id
router.get('/:id', (req, res, next) => {
  try {
    const row = getOwned(req.params.id, req.user.id);
    if (!row) throw new ApiError(404, 'Customer not found');
    res.json({ customer: row });
  } catch (err) {
    next(err);
  }
});

// POST /api/customers
router.post('/', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.first_name)) throw new ApiError(400, 'first_name is required');

    const data = pick(body, WRITABLE_FIELDS);
    const info = db.prepare(
      `INSERT INTO customers (user_id, first_name, last_name, phone, email, visits, total_spent, points, last_visit, notes)
       VALUES (@user_id, @first_name, @last_name, @phone, @email, @visits, @total_spent, @points, @last_visit, @notes)`
    ).run({
      user_id: req.user.id,
      first_name: data.first_name,
      last_name: data.last_name ?? null,
      phone: data.phone ?? null,
      email: data.email ?? null,
      visits: data.visits ?? 0,
      total_spent: data.total_spent ?? 0,
      points: data.points ?? 0,
      last_visit: data.last_visit ?? null,
      notes: data.notes ?? null,
    });

    res.status(201).json({ customer: getOwned(info.lastInsertRowid, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// PUT /api/customers/:id
router.put('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Customer not found');

    const data = pick(req.body || {}, WRITABLE_FIELDS);
    if (data.first_name !== undefined && !isNonEmptyString(data.first_name)) {
      throw new ApiError(400, 'first_name cannot be empty');
    }
    const merged = { ...existing, ...data };

    db.prepare(
      `UPDATE customers SET first_name=@first_name, last_name=@last_name, phone=@phone, email=@email,
       visits=@visits, total_spent=@total_spent, points=@points, last_visit=@last_visit, notes=@notes,
       updated_at=datetime('now')
       WHERE id=@id AND user_id=@user_id`
    ).run({ ...merged, id: existing.id, user_id: req.user.id });

    res.json({ customer: getOwned(existing.id, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/customers/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Customer not found');
    db.prepare('DELETE FROM customers WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
