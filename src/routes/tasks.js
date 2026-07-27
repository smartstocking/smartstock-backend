const express = require('express');
const db = require('../db');
const { isNonEmptyString, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const WRITABLE_FIELDS = ['title', 'category', 'assignee', 'priority', 'done', 'time'];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId);
}

// GET /api/tasks
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY done ASC, created_at DESC')
    .all(req.user.id);
  res.json({ tasks: rows.map((t) => ({ ...t, done: !!t.done })) });
});

// POST /api/tasks
router.post('/', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.title)) throw new ApiError(400, 'title is required');

    const data = pick(body, WRITABLE_FIELDS);
    const info = db.prepare(
      `INSERT INTO tasks (user_id, title, category, assignee, priority, done, time)
       VALUES (@user_id, @title, @category, @assignee, @priority, @done, @time)`
    ).run({
      user_id: req.user.id,
      title: data.title,
      category: data.category ?? null,
      assignee: data.assignee ?? null,
      priority: data.priority ?? 'normal',
      done: data.done ? 1 : 0,
      time: data.time ?? null,
    });

    const row = getOwned(info.lastInsertRowid, req.user.id);
    res.status(201).json({ task: { ...row, done: !!row.done } });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tasks/:id
router.put('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Task not found');

    const data = pick(req.body || {}, WRITABLE_FIELDS);
    if (data.title !== undefined && !isNonEmptyString(data.title)) {
      throw new ApiError(400, 'title cannot be empty');
    }
    const merged = { ...existing, ...data, done: data.done !== undefined ? (data.done ? 1 : 0) : existing.done };

    db.prepare(
      `UPDATE tasks SET title=@title, category=@category, assignee=@assignee, priority=@priority,
       done=@done, time=@time, updated_at=datetime('now')
       WHERE id=@id AND user_id=@user_id`
    ).run({ ...merged, id: existing.id, user_id: req.user.id });

    const row = getOwned(existing.id, req.user.id);
    res.json({ task: { ...row, done: !!row.done } });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/tasks/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Task not found');
    db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
