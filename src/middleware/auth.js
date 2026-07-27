const jwt = require('jsonwebtoken');

// Reads the JWT from the httpOnly cookie set on login/register, falling back
// to an `Authorization: Bearer <token>` header (handy for curl/Postman/mobile
// clients that don't want to deal with cookies).
function requireAuth(req, res, next) {
  const bearer = req.headers.authorization && req.headers.authorization.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : null;
  const token = (req.cookies && req.cookies.token) || bearer;

  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { id: payload.sub, email: payload.email };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

module.exports = { requireAuth };
