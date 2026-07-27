const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// ---------------------------------------------------------------------------
// STUBS ONLY. No real Stripe calls are made here. These routes exist so the
// shape of the billing API is obvious and the frontend can be wired up ahead
// of the actual Stripe integration.
//
// To make this real:
//   npm install stripe
//   const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
//
// See README.md "Next steps to go live" for the full checklist.
// ---------------------------------------------------------------------------

// POST /api/billing/create-checkout-session
// TODO: create a real Stripe Checkout Session for req.user's chosen plan,
// store the resulting stripe customer id on subscriptions.stripe_customer_id,
// and return the session URL for the frontend to redirect to.
router.post('/create-checkout-session', requireAuth, (req, res) => {
  const { plan } = req.body || {};
  res.status(501).json({
    error: 'Not implemented',
    todo: 'Wire up stripe.checkout.sessions.create() here and return { url }.',
    requested: { userId: req.user.id, plan: plan ?? null },
  });
});

// POST /api/billing/webhook
// TODO: verify the Stripe signature with stripe.webhooks.constructEvent()
// using STRIPE_WEBHOOK_SECRET, then handle events such as
// checkout.session.completed / customer.subscription.updated / .deleted to
// update the subscriptions table (status, plan, stripe_customer_id).
//
// NOTE: Stripe webhooks require the *raw* request body for signature
// verification -- if you wire this up for real, mount this route with
// express.raw({ type: 'application/json' }) BEFORE the global express.json()
// middleware in server.js, not after.
router.post('/webhook', (req, res) => {
  res.status(501).json({
    error: 'Not implemented',
    todo: 'Verify Stripe signature and update the subscriptions table.',
  });
});

module.exports = router;
