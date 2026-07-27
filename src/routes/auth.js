const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { isNonEmptyString, isValidEmail } = require('../utils/validate');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
const SALT_ROUNDS = 10;
const TRIAL_DAYS = 14;

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

function setAuthCookie(res, token) {
  res.cookie('token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function publicUser(row) {
  if (!row) return null;
  const { password_hash, ...rest } = row;
  return rest;
}

// POST /api/auth/register
router.post('/register', (req, res, next) => {
  try {
    const { name, email, password, plan } = req.body || {};

    if (!isNonEmptyString(name)) throw new ApiError(400, 'name is required');
    if (!isValidEmail(email)) throw new ApiError(400, 'A valid email is required');
    if (typeof password !== 'string' || password.length < 8) {
      throw new ApiError(400, 'password must be at least 8 characters');
    }
    const allowedPlans = ['starter', 'pro', 'enterprise'];
    const finalPlan = allowedPlans.includes(plan) ? plan : 'starter';

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
    if (existing) throw new ApiError(409, 'An account with this email already exists');

    const passwordHash = bcrypt.hashSync(password, SALT_ROUNDS);

    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password_hash, plan) VALUES (?, ?, ?, ?)'
    );
    const info = insertUser.run(name.trim(), email.toLowerCase(), passwordHash, finalPlan);
    const userId = info.lastInsertRowid;

    const trialEnd = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, trial_end, stripe_customer_id)
       VALUES (?, ?, 'trial', ?, NULL)`
    ).run(userId, finalPlan, trialEnd);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const token = signToken(user);
    setAuthCookie(res, token);

    res.status(201).json({ user: publicUser(user), token });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!isValidEmail(email) || typeof password !== 'string' || password.length === 0) {
      throw new ApiError(400, 'email and password are required');
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
    if (!user) throw new ApiError(401, 'Invalid email or password');

    const ok = bcrypt.compareSync(password, user.password_hash);
    if (!ok) throw new ApiError(401, 'Invalid email or password');

    const token = signToken(user);
    setAuthCookie(res, token);

    res.json({ user: publicUser(user), token });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res, next) => {
  try {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!user) throw new ApiError(404, 'User not found');
    const subscription = db.prepare('SELECT * FROM subscriptions WHERE user_id = ?').get(user.id);
    res.json({ user: publicUser(user), subscription: subscription || null });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
