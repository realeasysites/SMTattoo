// Password-only dashboard login with two roles, checked on the server for every request:
//   owner  (ADMIN_PASSWORD) : everything
//   staff  (STAFF_PASSWORD) : schedule + tattoo projects, but no client phone/email,
//                             no money/settings, and can't cancel, deny or delete.
// The role is inside the signed cookie, so it can't be changed in the browser.
const crypto = require('crypto');

const COOKIE = 'smt_admin';
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30; // 30 days, so she isn't logging in every visit on her phone

function secret() {
  return process.env.SESSION_SECRET || crypto.createHash('sha256').update('smt:' + (process.env.ADMIN_PASSWORD || '') + ':' + (process.env.STAFF_PASSWORD || '')).digest('hex');
}
const sign = (v) => crypto.createHmac('sha256', secret()).update(v).digest('base64url');
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
// Returns 'owner', 'staff' or null.
function roleForPassword(pw) {
  pw = pw || '';
  const owner = process.env.ADMIN_PASSWORD, staff = process.env.STAFF_PASSWORD;
  if (owner && safeEqual(pw, owner)) return 'owner';
  if (staff && staff !== owner && safeEqual(pw, staff)) return 'staff';
  return null;
}
function readCookie(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}
function roleOf(req) {
  if (!process.env.ADMIN_PASSWORD) return null;
  const c = readCookie(req);
  if (!c) return null;
  const [role, exp, sig] = c.split('.');
  if (!role || !exp || !sig || Date.now() > Number(exp)) return null;
  if (!safeEqual(sig, sign(role + '.' + exp))) return null;
  if (role === 'staff' && !process.env.STAFF_PASSWORD) return null; // staff login removed: old cookies stop working
  return role === 'owner' || role === 'staff' ? role : null;
}
function setSession(res, req, role) {
  const exp = String(Date.now() + MAX_AGE_MS);
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${role}.${exp}.${sign(role + '.' + exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_MS / 1000}${secure ? '; Secure' : ''}`);
}
function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function requireLogin(req, res, next) {
  const role = roleOf(req);
  if (role) { req.role = role; return next(); }
  if (req.originalUrl.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in' });
  return res.redirect('/admin/login');
}
function ownerOnly(req, res, next) {
  if (req.role === 'owner') return next();
  return res.status(403).json({ error: 'Only Selena can do that.' });
}

module.exports = { roleForPassword, roleOf, setSession, clearSession, requireLogin, ownerOnly };
