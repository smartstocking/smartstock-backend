const express = require('express');
const db = require('../db');
const { isNonEmptyString, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const WRITABLE_FIELDS = ['label', 'category', 'amount', 'date', 'supplier', 'notes'];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ?').get(id, userId);
}

// GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/', (req, res) => {
  const { from, to } = req.query;
  let rows;
  if (from && to) {
    rows = db
      .prepare('SELECT * FROM expenses WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date DESC, id DESC')
      .all(req.user.id, from, to);
  } else {
    rows = db
      .prepare('SELECT * FROM expenses WHERE user_id = ? ORDER BY date DESC, id DESC')
      .all(req.user.id);
  }
  res.json({ expenses: rows });
});

// POST /api/expenses
router.post('/', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.label)) throw new ApiError(400, 'label is required');
    if (!isNonEmptyString(body.date)) throw new ApiError(400, 'date is required');
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, 'amount must be a non-negative number');

    const data = pick(body, WRITABLE_FIELDS);
    const info = db.prepare(
      `INSERT INTO expenses (user_id, label, category, amount, date, supplier, notes)
       VALUES (@user_id, @label, @category, @amount, @date, @supplier, @notes)`
    ).run({
      user_id: req.user.id,
      label: data.label.trim(),
      category: data.category || 'Sonstiges',
      amount,
      date: data.date,
      supplier: data.supplier ?? null,
      notes: data.notes ?? null,
    });

    const row = getOwned(info.lastInsertRowid, req.user.id);
    res.status(201).json({ expense: row });
  } catch (err) {
    next(err);
  }
});

// PUT /api/expenses/:id
router.put('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Expense not found');

    const data = pick(req.body || {}, WRITABLE_FIELDS);
    if (data.label !== undefined && !isNonEmptyString(data.label)) {
      throw new ApiError(400, 'label cannot be empty');
    }
    if (data.amount !== undefined) {
      const amount = Number(data.amount);
      if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, 'amount must be a non-negative number');
      data.amount = amount;
    }
    const merged = { ...existing, ...data };

    db.prepare(
      `UPDATE expenses SET label=@label, category=@category, amount=@amount, date=@date,
       supplier=@supplier, notes=@notes, updated_at=datetime('now')
       WHERE id=@id AND user_id=@user_id`
    ).run({ ...merged, id: existing.id, user_id: req.user.id });

    const row = getOwned(existing.id, req.user.id);
    res.json({ expense: row });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/expenses/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Expense not found');
    db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
