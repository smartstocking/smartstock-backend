const express = require('express');
const db = require('../db');
const { isNonEmptyString } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM time_entries WHERE id = ? AND user_id = ?').get(id, userId);
}

// GET /api/time-entries?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/', (req, res) => {
  const { from, to } = req.query;
  let rows;
  if (from && to) {
    rows = db
      .prepare(
        `SELECT * FROM time_entries WHERE user_id = ? AND date(clock_in) >= ? AND date(clock_in) <= ?
         ORDER BY clock_in DESC`
      )
      .all(req.user.id, from, to);
  } else {
    rows = db.prepare('SELECT * FROM time_entries WHERE user_id = ? ORDER BY clock_in DESC').all(req.user.id);
  }
  res.json({ timeEntries: rows });
});

// POST /api/time-entries/clock-in  { employee, note? }
router.post('/clock-in', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.employee)) throw new ApiError(400, 'employee is required');

    const open = db
      .prepare('SELECT * FROM time_entries WHERE user_id = ? AND employee = ? AND clock_out IS NULL')
      .get(req.user.id, body.employee.trim());
    if (open) throw new ApiError(409, 'Employee already clocked in');

    const info = db
      .prepare(
        `INSERT INTO time_entries (user_id, employee, clock_in, note)
         VALUES (@user_id, @employee, @clock_in, @note)`
      )
      .run({
        user_id: req.user.id,
        employee: body.employee.trim(),
        clock_in: new Date().toISOString(),
        note: body.note ?? null,
      });

    const row = getOwned(info.lastInsertRowid, req.user.id);
    res.status(201).json({ timeEntry: row });
  } catch (err) {
    next(err);
  }
});

// POST /api/time-entries/:id/clock-out
router.post('/:id/clock-out', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Time entry not found');
    if (existing.clock_out) throw new ApiError(409, 'Already clocked out');

    db.prepare('UPDATE time_entries SET clock_out = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      existing.id,
      req.user.id
    );

    const row = getOwned(existing.id, req.user.id);
    res.json({ timeEntry: row });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/time-entries/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Time entry not found');
    db.prepare('DELETE FROM time_entries WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
