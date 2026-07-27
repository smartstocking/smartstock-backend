 # SmartStock Pro — Backend Scaffold

A working Node.js/Express + SQLite backend that replaces the `localStorage`/`sessionStorage`
layer in the SmartStock Pro React prototype. Zero external DB setup: data lives in a single
SQLite file created automatically on first run.

## Stack

- **Express** — HTTP API
- **node:sqlite** (`DatabaseSync`) — SQLite driver built into Node.js itself (Node ≥ 22.5),
  no native module to compile and no separate DB server to install. It's still an
  "experimental" Node API (prints a harmless warning on boot) but is fully synchronous and
  stable enough for this use case. `db.js` adds a small `db.transaction(fn)` shim on top since
  `node:sqlite` doesn't ship that helper the way `better-sqlite3` does.
- **bcryptjs** — password hashing (pure JS, no native build step)
- **jsonwebtoken** — stateless auth tokens
- **cookie-parser**, **cors**, **dotenv**

## Running it

Requires **Node.js 22.5 or newer** (for built-in `node:sqlite`). Check with `node -v`.

> If a `node_modules/` folder was already shipped alongside this project, delete it first so a
> clean install picks up the current, smaller dependency list:
> ```bash
> cd smartstock-backend
> rm -rf node_modules
> ```

```bash
cd smartstock-backend
cp .env.example .env      # then edit JWT_SECRET at minimum (generate one: openssl rand -hex 32)
npm install
npm run dev                # node --watch, or: npm start
```

This has been tested end-to-end (register → login → session check → create product →
create a "bon" with auto-incrementing number → wrong-password rejection) and works correctly.

The server listens on `http://localhost:4000` by default. On first boot it creates
`data/smartstock.db` and runs `src/schema.sql` automatically (safe to run on every boot —
all statements are `CREATE TABLE IF NOT EXISTS`).

Health check: `GET /api/health` → `{ "ok": true }`

## How auth works

- `POST /api/auth/register` and `POST /api/auth/login` issue a JWT (7 day expiry by default,
  configurable via `JWT_EXPIRES_IN`) and set it as an **httpOnly cookie** (`token`), so a
  browser-based frontend doesn't need to touch the token directly — just send requests with
  `credentials: 'include'`.
- The same token is also returned in the JSON response body, so non-browser clients (curl,
  mobile apps, Postman) can send it as `Authorization: Bearer <token>` instead. The
  `requireAuth` middleware (`src/middleware/auth.js`) accepts either.
- `POST /api/auth/logout` clears the cookie.
- Every route except `/api/auth/*` and `/api/health` requires a valid token and scopes all
  reads/writes to `req.user.id` (taken from the JWT `sub` claim) — one business's data is
  never visible to another's.
- Passwords are hashed with bcrypt(js), 10 salt rounds, never stored or returned in plaintext.

## Data model

See `src/schema.sql` for the full DDL. Tables: `users`, `subscriptions`, `products`,
`customers`, `sales_history` (per-product daily aggregates), `sales_totals` (daily totals:
revenue/tickets/tva), `tasks`, `bons` + `bon_lines`, `employees`. Everything except `users`
carries a `user_id` foreign key with `ON DELETE CASCADE`.

## API reference

All non-auth endpoints require the auth header/cookie described above. Examples below use a
cookie jar; swap `-b cookies.txt -c cookies.txt` for `-H "Authorization: Bearer $TOKEN"` if
you'd rather use bearer tokens.

### Auth

```bash
# Register
curl -c cookies.txt -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Cafe Sonnenschein","email":"owner@cafe.de","password":"SuperSecret123","plan":"pro"}'

# Login
curl -c cookies.txt -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"owner@cafe.de","password":"SuperSecret123"}'

# Who am I (includes subscription row)
curl -b cookies.txt http://localhost:4000/api/auth/me

# Logout
curl -b cookies.txt -X POST http://localhost:4000/api/auth/logout
```

### Products

```bash
curl -b cookies.txt http://localhost:4000/api/products
curl -b cookies.txt -X POST http://localhost:4000/api/products \
  -H "Content-Type: application/json" \
  -d '{"name":"Cappuccino","price":3.5,"cost":0.9,"stock":50,"min_stock":10,"max_stock":100,"cat":"Getraenke","tva":19,"emoji":"☕"}'
curl -b cookies.txt http://localhost:4000/api/products/1
curl -b cookies.txt -X PUT http://localhost:4000/api/products/1 -H "Content-Type: application/json" -d '{"stock":45}'
curl -b cookies.txt -X DELETE http://localhost:4000/api/products/1
```

### Customers (loyalty/CRM)

```bash
curl -b cookies.txt -X POST http://localhost:4000/api/customers \
  -H "Content-Type: application/json" \
  -d '{"first_name":"Anna","last_name":"Muster","phone":"+49 170 1234567","points":10}'
curl -b cookies.txt http://localhost:4000/api/customers
```

### Tasks

```bash
curl -b cookies.txt -X POST http://localhost:4000/api/tasks \
  -H "Content-Type: application/json" \
  -d '{"title":"Kaffeemaschine entkalken","category":"maintenance","priority":"high"}'
curl -b cookies.txt -X PUT http://localhost:4000/api/tasks/1 -H "Content-Type: application/json" -d '{"done":true}'
```

### Bons (delivery notes / invoices)

Numbers auto-increment per user per calendar year, e.g. `BON-2026-001`, `BON-2026-002`.

```bash
curl -b cookies.txt -X POST http://localhost:4000/api/bons \
  -H "Content-Type: application/json" \
  -d '{
        "type":"delivery",
        "client_name":"Hotel Alpen",
        "lines":[{"description":"Kaffeebohnen 1kg","qty":5,"unit":"kg","price":18.5,"tva":19}]
      }'
curl -b cookies.txt http://localhost:4000/api/bons
curl -b cookies.txt http://localhost:4000/api/bons/1
```

### Sales history

```bash
# Record/update one product's aggregated sales for a day (upsert)
curl -b cookies.txt -X POST http://localhost:4000/api/sales-history \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-07-27","productId":1,"qty":12,"revenue":42.0}'

curl -b cookies.txt "http://localhost:4000/api/sales-history?from=2026-07-01&to=2026-07-31"

# Record/update the day's overall total (upsert)
curl -b cookies.txt -X POST http://localhost:4000/api/sales-history/totals \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-07-27","revenue":530.4,"tickets":64,"tva":84.7}'

curl -b cookies.txt "http://localhost:4000/api/sales-history/totals?from=2026-07-01&to=2026-07-31"
```

### Employees

```bash
curl -b cookies.txt -X POST http://localhost:4000/api/employees -H "Content-Type: application/json" -d '{"name":"Lukas","role":"barista"}'
curl -b cookies.txt http://localhost:4000/api/employees
```

### Billing (stub only — see below)

```bash
curl -b cookies.txt -X POST http://localhost:4000/api/billing/create-checkout-session \
  -H "Content-Type: application/json" -d '{"plan":"pro"}'
# -> 501 { "error": "Not implemented", "todo": "..." }
```

## What's real vs. stubbed

**Fully working:**
- Registration/login/logout/me with bcrypt-hashed passwords and JWT auth (cookie or bearer)
- SQLite schema + auto-migration on boot, all data scoped per `user_id`
- Full CRUD for products, customers, tasks, bons (with line items + auto-numbering), employees
- Sales history recording/querying (per-product + daily totals, upsert semantics)
- Input validation and 400/401/404/409 error responses (not just happy-path)
- 14-day trial subscription auto-created on registration

**Stubbed / TODO (intentionally, per spec):**
- `subscriptions.stripe_customer_id` — column exists, nothing populates it yet
- `POST /api/billing/create-checkout-session` and `POST /api/billing/webhook` — both return
  `501 Not Implemented` with a `todo` field describing exactly what to wire up
  (`src/routes/billing.js`)
- No email sending (welcome emails, password reset) — not in the original prototype's scope
  either
- No rate limiting / brute-force protection on login — add before going live

## Next steps to go live

1. **Stripe integration.** Install `stripe`, fill in `STRIPE_SECRET_KEY` /
   `STRIPE_WEBHOOK_SECRET` in `.env`, and implement the two stubbed routes in
   `src/routes/billing.js`. Note the webhook route needs the *raw* request body for signature
   verification — mount it with `express.raw({ type: 'application/json' })` before the global
   `express.json()` middleware if you move it. On `checkout.session.completed` /
   `customer.subscription.updated`, update the `subscriptions` row (`status`, `plan`,
   `stripe_customer_id`).
2. **Move off SQLite to Postgres once you have concurrent writers / multiple app instances.**
   better-sqlite3 is synchronous and single-process; fine for one Node process serving a
   handful of cafés, but won't scale horizontally. The SQL in `schema.sql` is close to
   Postgres-compatible already (mainly swap `AUTOINCREMENT` → `SERIAL`/`IDENTITY`,
   `datetime('now')` → `now()`), and swap `better-sqlite3` for `pg` + a lightweight query
   wrapper (or an ORM like Drizzle/Prisma if the schema keeps growing).
3. **Deploy.** This is a stateless Express app plus one SQLite file — Railway, Render, or
   Fly.io all work well:
   - Railway/Render: attach a persistent volume for `data/smartstock.db` (SQLite needs a real
     disk, not ephemeral container storage) or switch to Postgres at that point.
   - Fly.io: use a Fly Volume mounted at `/app/data`.
   - Set `JWT_SECRET`, `CORS_ORIGIN` (your real frontend origin), and the Stripe keys as
     platform env vars — never commit `.env`.
4. **Connect the existing React prototype.** In `SmartStock-Pro.jsx`, the `Store` object's
   methods currently read/write `localStorage`/`sessionStorage` directly. Replace each method
   with a `fetch()` call to the matching endpoint above, e.g.:
   ```js
   // before
   login(email, password) {
     const users = JSON.parse(localStorage.getItem('users') || '[]');
     const user = users.find(u => u.email === email && u.password === password);
     ...
   }
   // after
   async login(email, password) {
     const res = await fetch('/api/auth/login', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       credentials: 'include', // send/receive the httpOnly cookie
       body: JSON.stringify({ email, password }),
     });
     if (!res.ok) throw new Error((await res.json()).error);
     return (await res.json()).user;
   }
   ```
   Do this incrementally, one `Store` method at a time (auth first, then products, then the
   rest), and keep a feature flag/env var to point the app at `http://localhost:4000` in dev
   vs. your deployed API URL in production.
5. **Harden auth** before real users touch it: rate-limit `/api/auth/login`, add password
   strength rules beyond the 8-char minimum, consider refresh tokens if you want shorter JWT
   lifetimes, and add a `helmet()` middleware pass.

## Project layout

```
smartstock-backend/
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── data/                    # smartstock.db created here on first run (gitignored)
└── src/
    ├── server.js            # app entrypoint, route mounting
    ├── db.js                # opens the sqlite file, runs schema.sql
    ├── schema.sql            # full DDL, all tables + indexes
    ├── middleware/
    │   ├── auth.js           # requireAuth (JWT cookie or bearer)
    │   └── errorHandler.js   # central error handler + ApiError helper
    ├── routes/
    │   ├── auth.js
    │   ├── products.js
    │   ├── customers.js
    │   ├── tasks.js
    │   ├── bons.js
    │   ├── salesHistory.js
    │   ├── employees.js
    │   └── billing.js        # stubs only, see above
    └── utils/
        └── validate.js        # small hand-rolled validation helpers
```
