const express = require('express');
const db = require('../db');
const { isNonEmptyString } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/employees
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM employees WHERE user_id = ? ORDER BY name ASC')
    .all(req.user.id);
  res.json({ employees: rows });
});

// POST /api/employees
router.post('/', (req, res, next) => {
  try {
    const { name, role } = req.body || {};
    if (!isNonEmptyString(name)) throw new ApiError(400, 'name is required');

    const info = db
      .prepare('INSERT INTO employees (user_id, name, role) VALUES (?, ?, ?)')
      .run(req.user.id, name.trim(), role ?? null);

    const row = db.prepare('SELECT * FROM employees WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ employee: row });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/employees/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = db
      .prepare('SELECT * FROM employees WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Employee not found');
    db.prepare('DELETE FROM employees WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
