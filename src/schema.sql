-- SmartStock Pro backend schema
-- Runs automatically on server start (see src/db.js). Idempotent via IF NOT EXISTS.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,               -- business name
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  plan          TEXT NOT NULL DEFAULT 'starter', -- starter | pro | enterprise
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  plan                TEXT NOT NULL DEFAULT 'starter',
  status              TEXT NOT NULL DEFAULT 'trial', -- trial | active | expired
  trial_end           TEXT,
  stripe_customer_id  TEXT,                    -- stub for future Stripe integration
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  price       REAL NOT NULL DEFAULT 0,
  cost        REAL NOT NULL DEFAULT 0,
  stock       REAL NOT NULL DEFAULT 0,
  min_stock   REAL NOT NULL DEFAULT 0,
  max_stock   REAL NOT NULL DEFAULT 0,
  avg_daily   REAL NOT NULL DEFAULT 0,
  cat         TEXT,                            -- category
  tva         REAL NOT NULL DEFAULT 19,         -- VAT rate, %
  supplier    TEXT,
  emoji       TEXT,
  color       TEXT,
  barcode     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id);

CREATE TABLE IF NOT EXISTS customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_name  TEXT NOT NULL,
  last_name   TEXT,
  phone       TEXT,
  email       TEXT,
  visits      INTEGER NOT NULL DEFAULT 0,
  total_spent REAL NOT NULL DEFAULT 0,
  points      INTEGER NOT NULL DEFAULT 0,
  last_visit  TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);

-- Per-product daily aggregated sales
CREATE TABLE IF NOT EXISTS sales_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,                   -- YYYY-MM-DD
  qty         REAL NOT NULL DEFAULT 0,
  revenue     REAL NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product_id, date)
);
CREATE INDEX IF NOT EXISTS idx_sales_history_user_date ON sales_history(user_id, date);

-- Daily aggregated totals (all products combined) per business day
CREATE TABLE IF NOT EXISTS sales_totals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,                   -- YYYY-MM-DD
  revenue     REAL NOT NULL DEFAULT 0,
  tickets     INTEGER NOT NULL DEFAULT 0,
  tva         REAL NOT NULL DEFAULT 0,
  UNIQUE(user_id, date)
);
CREATE INDEX IF NOT EXISTS idx_sales_totals_user_date ON sales_totals(user_id, date);

CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  category    TEXT,
  assignee    TEXT,
  priority    TEXT NOT NULL DEFAULT 'normal',  -- low | normal | high
  done        INTEGER NOT NULL DEFAULT 0,       -- 0/1
  time        TEXT,                             -- free-form (e.g. "09:00" or a date)
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);

CREATE TABLE IF NOT EXISTS bons (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  number          TEXT NOT NULL,                -- e.g. BON-2026-001, unique per user
  type            TEXT NOT NULL DEFAULT 'delivery', -- delivery | invoice | quote ...
  status          TEXT NOT NULL DEFAULT 'draft',     -- draft | sent | paid | cancelled
  client_name     TEXT,
  client_address  TEXT,
  client_phone    TEXT,
  client_email    TEXT,
  discount        REAL NOT NULL DEFAULT 0,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, number)
);
CREATE INDEX IF NOT EXISTS idx_bons_user ON bons(user_id);

CREATE TABLE IF NOT EXISTS bon_lines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  bon_id      INTEGER NOT NULL REFERENCES bons(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  qty         REAL NOT NULL DEFAULT 1,
  unit        TEXT,
  price       REAL NOT NULL DEFAULT 0,
  tva         REAL NOT NULL DEFAULT 19
);
CREATE INDEX IF NOT EXISTS idx_bon_lines_bon ON bon_lines(bon_id);

CREATE TABLE IF NOT EXISTS employees (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  role        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_employees_user ON employees(user_id);

-- Ausgaben: business expenses (rent, supplies, utilities, etc.) so Berichte can
-- show a real net profit (revenue - cost of goods - expenses) instead of just
-- revenue. Deliberately simple — no receipts/attachments in v1.
CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label       TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Sonstiges', -- Miete | Wareneinkauf | Personal | Nebenkosten | Marketing | Sonstiges
  amount      REAL NOT NULL DEFAULT 0,
  date        TEXT NOT NULL,                      -- YYYY-MM-DD
  supplier    TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, date);

-- Zeiterfassung: simple employee clock-in/clock-out log. Deliberately does NOT
-- require per-employee authentication (Stocklify has none yet) — "employee" is
-- just the name string already used elsewhere (tasks.assignee, employees.name).
-- One owner-scoped log; clocking in/out is done from the owner's device.
CREATE TABLE IF NOT EXISTS time_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee    TEXT NOT NULL,
  clock_in    TEXT NOT NULL,                      -- ISO datetime
  clock_out   TEXT,                                -- ISO datetime, NULL while active
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_time_entries_user ON time_entries(user_id, clock_in);

-- Frische: freshness/expiry tracking for perishable deliveries (MHD/DLC)
CREATE TABLE IF NOT EXISTS freshness_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product       TEXT NOT NULL,
  qty           TEXT,                            -- free-form, e.g. "20 L", "5 kg"
  storage       TEXT NOT NULL DEFAULT 'frigo',    -- ambiant | frigo | congelateur
  expires_at    TEXT NOT NULL,                    -- MHD/DLC, YYYY-MM-DD
  delivered_at  TEXT NOT NULL,                    -- YYYY-MM-DD
  lot           TEXT,
  supplier      TEXT,
  temp          TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_freshness_items_user ON freshness_items(user_id);
