const express = require('express');
const db = require('../db');
const { isNonEmptyString, isNumber, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const WRITABLE_FIELDS = [
  'name', 'price', 'cost', 'stock', 'min_stock', 'max_stock',
  'avg_daily', 'cat', 'tva', 'supplier', 'emoji', 'color',
];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(id, userId);
}

// GET /api/products
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM products WHERE user_id = ? ORDER BY name ASC')
    .all(req.user.id);
  res.json({ products: rows });
});

// GET /api/products/:id
router.get('/:id', (req, res, next) => {
  try {
    const row = getOwned(req.params.id, req.user.id);
    if (!row) throw new ApiError(404, 'Product not found');
    res.json({ product: row });
  } catch (err) {
    next(err);
  }
});

// POST /api/products
router.post('/', (req, res, next) => {
  try {
    const body = req.body || {};
    if (!isNonEmptyString(body.name)) throw new ApiError(400, 'name is required');
    if (body.price !== undefined && !isNumber(body.price)) throw new ApiError(400, 'price must be a number');

    const data = pick(body, WRITABLE_FIELDS);
    const info = db.prepare(
      `INSERT INTO products (user_id, name, price, cost, stock, min_stock, max_stock, avg_daily, cat, tva, supplier, emoji, color)
       VALUES (@user_id, @name, @price, @cost, @stock, @min_stock, @max_stock, @avg_daily, @cat, @tva, @supplier, @emoji, @color)`
    ).run({
      user_id: req.user.id,
      name: data.name,
      price: data.price ?? 0,
      cost: data.cost ?? 0,
      stock: data.stock ?? 0,
      min_stock: data.min_stock ?? 0,
      max_stock: data.max_stock ?? 0,
      avg_daily: data.avg_daily ?? 0,
      cat: data.cat ?? null,
      tva: data.tva ?? 19,
      supplier: data.supplier ?? null,
      emoji: data.emoji ?? null,
      color: data.color ?? null,
    });

    const product = getOwned(info.lastInsertRowid, req.user.id);
    res.status(201).json({ product });
  } catch (err) {
    next(err);
  }
});

// PUT /api/products/:id
router.put('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Product not found');

    const data = pick(req.body || {}, WRITABLE_FIELDS);
    if (data.name !== undefined && !isNonEmptyString(data.name)) {
      throw new ApiError(400, 'name cannot be empty');
    }
    const merged = { ...existing, ...data };

    db.prepare(
      `UPDATE products SET name=@name, price=@price, cost=@cost, stock=@stock, min_stock=@min_stock,
       max_stock=@max_stock, avg_daily=@avg_daily, cat=@cat, tva=@tva, supplier=@supplier,
       emoji=@emoji, color=@color, updated_at=datetime('now')
       WHERE id=@id AND user_id=@user_id`
    ).run({ ...merged, id: existing.id, user_id: req.user.id });

    res.json({ product: getOwned(existing.id, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/products/:id
router.delete('/:id', (req, res, next) => {
  try {
    const existing = getOwned(req.params.id, req.user.id);
    if (!existing) throw new ApiError(404, 'Product not found');
    db.prepare('DELETE FROM products WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
