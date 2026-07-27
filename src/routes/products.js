const express = require('express');
const db = require('../db');
const { isNonEmptyString, isNumber, pick } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const WRITABLE_FIELDS = [
  'name', 'price', 'cost', 'stock', 'min_stock', 'max_stock',
  'avg_daily', 'cat', 'tva', 'supplier', 'emoji', 'color', 'barcode',
];

function getOwned(id, userId) {
  return db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(id, userId);
}

// Basic SSRF guard for the scrape-url endpoint below: reject obviously
// internal-looking hostnames. Not bulletproof (no DNS-rebinding protection),
// but this route sits behind requireAuth with no untrusted public write
// access, so a courtesy guard is sufficient here rather than a hard boundary.
function isBlockedHostname(hostname) {
  const h = (hostname || '').toLowerCase();
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '') return true;
  if (/^127\./.test(h)) return true; // loopback
  if (/^10\./.test(h)) return true; // private
  if (/^192\.168\./.test(h)) return true; // private
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true; // private 172.16.0.0/12
  return false;
}

// Unescape the small set of HTML entities that show up in page titles.
function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

const SCRAPE_MAX_BYTES = 2 * 1024 * 1024; // don't buffer more than ~2MB of HTML
const SCRAPE_TIMEOUT_MS = 8000;
const SCRAPE_USER_AGENT = 'SmartStockBot/1.0 (+https://smartstock-backend-q8lh.onrender.com)';

// Fetches `url` and returns up to SCRAPE_MAX_BYTES of decoded HTML, reading
// the stream incrementally and cancelling once the cap is hit rather than
// buffering an arbitrarily large response into memory.
async function fetchHtmlCapped(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
    redirect: 'follow',
    headers: {
      'User-Agent': SCRAPE_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
    },
  });

  if (!res.ok) {
    throw new Error(`Upstream responded with HTTP ${res.status}`);
  }

  if (!res.body) {
    return await res.text();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let html = '';
  let bytesRead = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.length;
      html += decoder.decode(value, { stream: true });
      if (bytesRead >= SCRAPE_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    html += decoder.decode(); // flush any pending multi-byte sequence
  }
  return html;
}

function extractMeta(html, property) {
  // meta tags can have property/content in either order
  const re1 = new RegExp(`<meta[^>]*property=["']${property}["'][^>]*content=["']([^"']*)["'][^>]*>`, 'i');
  const re2 = new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*property=["']${property}["'][^>]*>`, 'i');
  const match = html.match(re1) || html.match(re2);
  return match ? match[1] : null;
}

function extractTitle(html) {
  const og = extractMeta(html, 'og:title');
  if (og) return decodeHtmlEntities(og.trim());
  const match = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return match ? decodeHtmlEntities(match[1].trim()) : null;
}

function extractImage(html) {
  const og = extractMeta(html, 'og:image');
  return og ? og.trim() : null;
}

function parsePrice(raw) {
  if (raw === null || raw === undefined) return null;
  const normalized = String(raw).trim().replace(',', '.').replace(/[^\d.]/g, '');
  if (!normalized) return null;
  const n = parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

// Best-effort price extraction: structured meta tags first, then a raw-text
// regex scan for a currency-looking number near a euro sign. The regex
// fallback is inherently unreliable (first plausible match wins) -- it's
// meant to pre-fill a form field the user can correct, not to be authoritative.
function extractPrice(html) {
  const metaPrice = extractMeta(html, 'product:price:amount') || extractMeta(html, 'og:price:amount');
  const fromMeta = parsePrice(metaPrice);
  if (fromMeta !== null) return fromMeta;

  const fallbackPatterns = [/(\d+[.,]\d{2})\s*€/, /€\s*(\d+[.,]\d{2})/];
  for (const re of fallbackPatterns) {
    const match = html.match(re);
    if (match) {
      const price = parsePrice(match[1]);
      if (price !== null) return price;
    }
  }
  return null;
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
      `INSERT INTO products (user_id, name, price, cost, stock, min_stock, max_stock, avg_daily, cat, tva, supplier, emoji, color, barcode)
       VALUES (@user_id, @name, @price, @cost, @stock, @min_stock, @max_stock, @avg_daily, @cat, @tva, @supplier, @emoji, @color, @barcode)`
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
      barcode: data.barcode ?? null,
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
       emoji=@emoji, color=@color, barcode=@barcode, updated_at=datetime('now')
       WHERE id=@id AND user_id=@user_id`
    ).run({ ...merged, id: existing.id, user_id: req.user.id });

    res.json({ product: getOwned(existing.id, req.user.id) });
  } catch (err) {
    next(err);
  }
});

// POST /api/products/scrape-url
// Fetches a supplier product page server-side (avoids browser CORS) and
// best-effort extracts title/image/price to pre-fill the add-product form.
// A failed scrape is an expected outcome, not an error: this always responds
// 200 with all-null fields plus a `note` rather than a 4xx/5xx, so the
// frontend can render "couldn't read that page" instead of a hard failure.
router.post('/scrape-url', async (req, res, next) => {
  try {
    const rawUrl = (req.body && req.body.url) || '';
    if (!isNonEmptyString(rawUrl)) throw new ApiError(400, 'url is required');

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (err) {
      throw new ApiError(400, 'Invalid URL');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ApiError(400, 'Invalid URL');
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new ApiError(400, 'Invalid URL');
    }

    const sourceUrl = parsed.toString();

    try {
      const html = await fetchHtmlCapped(sourceUrl);
      const title = extractTitle(html);
      const image = extractImage(html);
      const price = extractPrice(html);
      return res.json({ title, image, price, sourceUrl });
    } catch (fetchErr) {
      return res.status(200).json({
        title: null,
        image: null,
        price: null,
        sourceUrl,
        note: "Couldn't read that page automatically — fill in the details manually.",
      });
    }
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
