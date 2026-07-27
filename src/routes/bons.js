const express = require('express');
const db = require('../db');
const { isNonEmptyString, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const HEADER_FIELDS = [
  'type', 'status', 'client_name', 'client_address', 'client_phone',
  'client_email', 'discount', 'notes',
];

function getBonWithLines(id, userId) {
  const bon = db.prepare('SELECT * FROM bons WHERE id = ? AND user_id = ?').get(id, userId);
  if (!bon) return null;
  const lines = db.prepare('SELECT * FROM bon_lines WHERE bon_id = ? ORDER BY id ASC').all(id);
  return { ...bon, lines };
}

// Generates the next number for this user/year, e.g. BON-2026-001.
// Simple count+1 per user+year -- good enough for a scaffold (not
// safe against high-concurrency double-submits, but fine for a
// single-café POS use case).
function nextBonNumber(userId, year) {
  const prefix = `BON-${year}-`;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM bons WHERE user_id = ? AND number LIKE ?`
    )
    .get(userId, `${prefix}%`);
  const seq = (row.n || 0) + 1;
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

function validateLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new ApiError(400, 'lines must be a non-empty array');
  }
  for (const line of lines) {
    if (!isNonEmptyString(line.description)) {
      throw new ApiError(400, 'each line requires a description');
    }
  }
}

// GET /api/bons
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM bons WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user.id);
  res.json({ bons: rows });
});

// GET /api/bons/:id
router.get('/:id', (req, res, next) => {
  try {
    const bon = getBonWithLines(req.params.id, req.user.id);
    if (!bon) throw new ApiError(404, 'Bon not found');
    res.json({ bon });
  } catch (err) {
    next(err);
  }
});

// POST /api/bons
router.post('/', (req, res, next) => {
  const body = req.body || {};
  try {
    validateLines(body.lines);
    const header = pick(body, HEADER_FIELDS);
    const year = new Date().getFullYear();

    const result = db.transaction(() => {
      const number = nextBonNumber(req.user.id, year);
      const info = db
        .prepare(
          `INSERT INTO bons (user_id, number, type, status, client_name, client_address,
           client_phone, client_email, discount, notes)
           VALUES (@user_id, @number, @type, @status, @client_name, @client_address,
           @client_phone, @client_email, @discount, @notes)`
        )
        .run({
          user_id: req.user.id,
          number,
          type: header.type ?? 'delivery',
          status: header.status ?? 'draft',
          client_name: header.client_name ?? null,
          client_address: header.client_address ?? null,
          client_phone: header.client_phone ?? null,
          client_email: header.client_email ?? null,
          discount: header.discount ?? 0,
          notes: header.notes ?? null,
        });

      const bonId = info.lastInsertRowid;
      const insertLine = db.prepare(
        `INSERT INTO bon_lines (bon_id, description, qty, unit, price, tva)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const line of body.lines) {
        insertLine.run(
          bonId,
          line.description,
          line.qty ?? 1,
          line.unit ?? null,
          line.price ?? 0,
          line.tva ?? 19
        );
      }
      return bonId;
    })();

    res.status(201).json({ bon: getBonWithLines(result, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// PUT /api/bons/:id (header fields + full line replacement if `lines` provided)
router.put('/:id', (req, res, next) => {
  try {
    const existing = db
      .prepare('SELECT * FROM bons WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Bon not found');

    const body = req.body || {};
    const header = pick(body, HEADER_FIELDS);
    const merged = { ...existing, ...header };

    db.transaction(() => {
      db.prepare(
        `UPDATE bons SET type=@type, status=@status, client_name=@client_name,
         client_address=@client_address, client_phone=@client_phone, client_email=@client_email,
         discount=@discount, notes=@notes, updated_at=datetime('now')
         WHERE id=@id AND user_id=@user_id`
      ).run({ ...merged, id: existing.id, user_id: req.user.id });

      if (body.lines !== undefined) {
        validateLines(body.lines);
        db.prepare('DELETE FROM bon_lines WHERE bon_id = ?').run(existing.id);
        const insertLine = db.prepare(
          `INSERT INTO bon_lines (bon_id, description, qty, unit, price, tva)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const line of body.lines) {
          insertLine.run(
            existing.id,
            line.description,
            line.qty ?? 1,
            line.unit ?? null,
            line.price ?? 0,
            line.tva ?? 19
          );
        }
      }
    })();

    res.json({ bon: getBonWithLines(existing.id, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/bons/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = db
      .prepare('SELECT * FROM bons WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Bon not found');
    db.prepare('DELETE FROM bons WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
