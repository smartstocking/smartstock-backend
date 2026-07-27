// Minimal hand-rolled validation helpers. No external validation library on
// purpose -- this is a scaffold, keep the dependency surface small. Swap in
// zod/joi later if the schemas grow complex.

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isValidEmail(v) {
  return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function isNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) {
    if (obj[k] !== undefined) out[k] = obj[k];
  }
  return out;
}

module.exports = { isNonEmptyString, isValidEmail, isNumber, pick };
