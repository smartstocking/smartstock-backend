const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.cwd(), process.env.DB_PATH)
  : path.join(__dirname, '..', 'data', 'smartstock.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// Run schema (idempotent, safe to run on every boot).
const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Safety-net migration: CREATE TABLE IF NOT EXISTS in schema.sql does nothing
// for a `products` table that already exists on the live deployed DB, so new
// columns added there need an explicit ALTER TABLE guarded by a column check.
const productColumns = db.prepare('PRAGMA table_info(products)').all();
const hasBarcodeColumn = productColumns.some((col) => col.name === 'barcode');
if (!hasBarcodeColumn) {
  db.exec('ALTER TABLE products ADD COLUMN barcode TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_products_user_barcode ON products(user_id, barcode)');

// node's built-in node:sqlite (DatabaseSync) has no db.transaction() helper
// like better-sqlite3 does, so this shim reproduces the same call shape
// (`db.transaction(fn)(...args)`) used throughout the routes: wraps fn in
// BEGIN/COMMIT, rolls back on error.
db.transaction = (fn) => (...args) => {
  db.exec('BEGIN');
  try {
    const result = fn(...args);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
};

module.exports = db;
