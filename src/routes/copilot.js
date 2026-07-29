const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const db = require('../db');
const { isNonEmptyString } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
const client = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;

// Tools that write to the database. The model is only ever allowed to
// *propose* these (see /chat below) -- the actual write happens in /execute,
// after the user has seen a preview and clicked Confirm.
const MUTATING_TOOLS = ['create_product', 'update_product', 'adjust_stock'];

const TOOLS = [
  {
    name: 'find_products',
    description:
      "Search the user's product catalog by name (partial match) or barcode. Use this to check whether a product already exists before creating or updating it, to look up a product's id before update_product/adjust_stock, or to answer questions about current stock/prices. Read-only, safe to call freely.",
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Product name (or part of it) or barcode to search for' },
      },
      required: ['query'],
    },
  },
  {
    name: 'create_product',
    description:
      "Propose creating a new product in the inventory. This does NOT write to the database -- it only proposes the action, which the user must confirm in the UI before anything is saved. Always call find_products first to make sure a similar product doesn't already exist.",
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        price: { type: 'number', description: 'Selling price (Verkaufspreis / prix de vente), in EUR' },
        cost: { type: 'number', description: 'Purchase/cost price (Einkaufspreis / prix d\'achat), in EUR' },
        stock: { type: 'number', description: 'Initial stock quantity' },
        min_stock: { type: 'number', description: 'Minimum stock threshold' },
        max_stock: { type: 'number', description: 'Maximum stock threshold' },
        cat: { type: 'string', description: 'Category, optional' },
        supplier: { type: 'string', description: 'Supplier name, optional' },
        barcode: { type: 'string', description: 'Barcode, optional' },
      },
      required: ['name', 'price', 'cost', 'stock', 'min_stock', 'max_stock'],
    },
  },
  {
    name: 'update_product',
    description:
      "Propose updating an existing product. This does NOT write to the database -- it only proposes the action for the user to confirm. Always call find_products first to get the product's id; never invent one. Only include fields that should change.",
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: "The product's id, from find_products" },
        name: { type: 'string' },
        price: { type: 'number' },
        cost: { type: 'number' },
        stock: { type: 'number' },
        min_stock: { type: 'number' },
        max_stock: { type: 'number' },
        cat: { type: 'string' },
        supplier: { type: 'string' },
        barcode: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'adjust_stock',
    description:
      "Propose a RELATIVE stock adjustment for an existing product (e.g. +20 after a delivery, -5 after a correction). This does NOT write to the database -- it only proposes the action for the user to confirm. Use update_product instead if the user gives an absolute target stock number. Always call find_products first to get the product's id.",
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: "The product's id, from find_products" },
        delta: { type: 'number', description: 'Amount to add (positive) or remove (negative) from current stock' },
      },
      required: ['id', 'delta'],
    },
  },
];

const SYSTEM_PROMPT = `Tu es le copilote IA de Stocklify, un logiciel de caisse et de gestion de stock pour cafés et restaurants.
L'utilisateur te parle en langage naturel pour gérer son catalogue de produits (créer, modifier, ajuster le stock) ou pour poser des questions sur ses produits.

Règles importantes :
- Avant de créer un produit, appelle toujours find_products pour vérifier qu'un produit similaire n'existe pas déjà. S'il existe déjà, propose plutôt une mise à jour (update_product), sauf si l'utilisateur précise explicitement qu'il veut un nouveau produit distinct.
- Avant de modifier un produit ou d'ajuster son stock, appelle find_products pour récupérer son id réel -- n'invente jamais un id.
- N'appelle qu'un seul outil de modification (create_product, update_product ou adjust_stock) par réponse. find_products peut en revanche être appelé plusieurs fois avant.
- Si des informations obligatoires manquent pour créer un produit (prix de vente, prix d'achat, stock, seuils mini/maxi), demande-les en texte plutôt que d'inventer des valeurs.
- Réponds toujours dans la même langue que l'utilisateur (allemand, français ou anglais).
- Sois concis et direct.`;

function numOr(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function findProducts(userId, query) {
  const q = `%${String(query || '').trim()}%`;
  return db
    .prepare(
      `SELECT id, name, price, cost, stock, min_stock, max_stock, barcode, cat
       FROM products WHERE user_id = ? AND (name LIKE ? OR barcode LIKE ?)
       ORDER BY name ASC LIMIT 8`
    )
    .all(userId, q, q);
}

function buildWarnings(tool, input) {
  const warnings = [];
  if (tool === 'create_product' || tool === 'update_product') {
    if (typeof input.price === 'number' && typeof input.cost === 'number' && input.cost > input.price) {
      warnings.push("Le prix d'achat est supérieur au prix de vente.");
    }
    if (
      typeof input.min_stock === 'number' &&
      typeof input.max_stock === 'number' &&
      input.min_stock > input.max_stock
    ) {
      warnings.push('Le stock minimum est supérieur au stock maximum.');
    }
  }
  return warnings;
}

function requireClient() {
  if (!client) throw new ApiError(503, 'AI copilot not configured (missing ANTHROPIC_API_KEY on the server)');
}

// POST /api/copilot/chat
// Runs the tool-use loop: read-only find_products calls are executed
// automatically server-side; the first mutating tool call (create/update/
// adjust) is returned to the client as an "action_proposal" WITHOUT being
// executed. The client shows a confirmation card and calls /execute.
router.post('/chat', async (req, res, next) => {
  try {
    requireClient();
    const body = req.body || {};
    if (!isNonEmptyString(body.message)) throw new ApiError(400, 'message is required');

    const history = Array.isArray(body.history)
      ? body.history
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .slice(-20)
          .map((m) => ({ role: m.role, content: m.content }))
      : [];

    const messages = [...history, { role: 'user', content: body.message }];

    let loops = 0;
    while (loops < 4) {
      loops++;
      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages,
      });

      const toolUses = response.content.filter((b) => b.type === 'tool_use');
      const text = response.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();

      if (toolUses.length === 0) {
        return res.json({ type: 'message', text: text || '...' });
      }

      const mutating = toolUses.find((t) => MUTATING_TOOLS.includes(t.name));
      if (mutating) {
        return res.json({
          type: 'action_proposal',
          text,
          tool: mutating.name,
          input: mutating.input,
          warnings: buildWarnings(mutating.name, mutating.input),
        });
      }

      // Every tool call this turn is read-only (find_products) -- execute
      // them, feed the results back, and let the model continue.
      messages.push({ role: 'assistant', content: response.content });
      const toolResults = toolUses.map((tu) => {
        if (tu.name === 'find_products') {
          const results = findProducts(req.user.id, tu.input && tu.input.query);
          return { type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(results) };
        }
        return { type: 'tool_result', tool_use_id: tu.id, content: 'Unknown tool', is_error: true };
      });
      messages.push({ role: 'user', content: toolResults });
    }

    return res.json({ type: 'message', text: "Désolé, je n'ai pas réussi à traiter cette demande." });
  } catch (err) {
    // Any error surfaced by the Anthropic SDK (AuthenticationError, RateLimitError,
    // BadRequestError, APIConnectionError, ...) carries a numeric `status` (or is a
    // connection failure) -- surface these as a clean 502 instead of a bare 500.
    if (err && (typeof err.status === 'number' || err.name === 'APIConnectionError')) {
      console.error('Anthropic API error:', err.status, err.message);
      return next(new ApiError(502, "Le copilote IA est momentanément indisponible. Réessaie dans un instant."));
    }
    next(err);
  }
});

// POST /api/copilot/execute
// Actually writes to the database. Called after the user confirms an
// action_proposal returned by /chat.
router.post('/execute', (req, res, next) => {
  try {
    const body = req.body || {};
    const tool = body.tool;
    const input = body.input || {};
    if (!MUTATING_TOOLS.includes(tool)) throw new ApiError(400, 'Unknown or non-executable tool');

    if (tool === 'create_product') {
      if (!isNonEmptyString(input.name)) throw new ApiError(400, 'name is required');
      const info = db
        .prepare(
          `INSERT INTO products (user_id, name, price, cost, stock, min_stock, max_stock, avg_daily, cat, tva, supplier, emoji, color, barcode)
           VALUES (@user_id, @name, @price, @cost, @stock, @min_stock, @max_stock, @avg_daily, @cat, @tva, @supplier, @emoji, @color, @barcode)`
        )
        .run({
          user_id: req.user.id,
          name: input.name,
          price: numOr(input.price, 0),
          cost: numOr(input.cost, 0),
          stock: numOr(input.stock, 0),
          min_stock: numOr(input.min_stock, 0),
          max_stock: numOr(input.max_stock, 0),
          avg_daily: 0,
          cat: input.cat ?? null,
          tva: 19,
          supplier: input.supplier ?? null,
          emoji: null,
          color: null,
          barcode: input.barcode ?? null,
        });
      const product = db
        .prepare('SELECT * FROM products WHERE id = ? AND user_id = ?')
        .get(info.lastInsertRowid, req.user.id);
      return res.status(201).json({ product, warnings: buildWarnings('create_product', input) });
    }

    if (tool === 'update_product') {
      if (!input.id) throw new ApiError(400, 'id is required');
      const existing = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(input.id, req.user.id);
      if (!existing) throw new ApiError(404, 'Product not found');

      const merged = {
        ...existing,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.price !== undefined ? { price: numOr(input.price, existing.price) } : {}),
        ...(input.cost !== undefined ? { cost: numOr(input.cost, existing.cost) } : {}),
        ...(input.stock !== undefined ? { stock: numOr(input.stock, existing.stock) } : {}),
        ...(input.min_stock !== undefined ? { min_stock: numOr(input.min_stock, existing.min_stock) } : {}),
        ...(input.max_stock !== undefined ? { max_stock: numOr(input.max_stock, existing.max_stock) } : {}),
        ...(input.cat !== undefined ? { cat: input.cat } : {}),
        ...(input.supplier !== undefined ? { supplier: input.supplier } : {}),
        ...(input.barcode !== undefined ? { barcode: input.barcode } : {}),
      };

      db.prepare(
        `UPDATE products SET name=@name, price=@price, cost=@cost, stock=@stock, min_stock=@min_stock,
         max_stock=@max_stock, cat=@cat, supplier=@supplier, barcode=@barcode, updated_at=datetime('now')
         WHERE id=@id AND user_id=@user_id`
      ).run({
        name: merged.name,
        price: merged.price,
        cost: merged.cost,
        stock: merged.stock,
        min_stock: merged.min_stock,
        max_stock: merged.max_stock,
        cat: merged.cat,
        supplier: merged.supplier,
        barcode: merged.barcode,
        id: existing.id,
        user_id: req.user.id,
      });

      const product = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(existing.id, req.user.id);
      return res.json({ product, warnings: buildWarnings('update_product', input) });
    }

    if (tool === 'adjust_stock') {
      if (!input.id) throw new ApiError(400, 'id is required');
      const existing = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(input.id, req.user.id);
      if (!existing) throw new ApiError(404, 'Product not found');

      const newStock = Math.max(0, existing.stock + numOr(input.delta, 0));
      db.prepare("UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?").run(
        newStock,
        existing.id,
        req.user.id
      );
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?').get(existing.id, req.user.id);
      return res.json({ product, warnings: [] });
    }

    throw new ApiError(400, 'Unknown tool');
  } catch (err) {
    next(err);
  }
});

// POST /api/copilot/advice
// Plain, tool-free advice endpoint (no DB access) -- used by the Dashboard's
// "3 tips" advisor, proxied server-side so the API key never reaches the browser.
router.post('/advice', async (req, res, next) => {
  try {
    requireClient();
    const body = req.body || {};
    if (!isNonEmptyString(body.prompt)) throw new ApiError(400, 'prompt is required');

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 300,
      messages: [{ role: 'user', content: body.prompt }],
    });
    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    res.json({ text });
  } catch (err) {
    if (err && (typeof err.status === 'number' || err.name === 'APIConnectionError')) {
      console.error('Anthropic API error:', err.status, err.message);
      return next(new ApiError(502, "Le copilote IA est momentanément indisponible. Réessaie dans un instant."));
    }
    next(err);
  }
});

module.exports = router;
