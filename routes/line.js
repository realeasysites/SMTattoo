// Expo walk-in line: the digital version of Selena's paper sign-up sheet.
// Clients scan the QR code at the booth, add their name, number and a photo of the flash
// they picked. Selena sees the line in order, taps once to text "it's your turn", and can
// skip anyone who isn't around (they go to the bottom, like her sheet says).
// Walk-in entries are short-lived: they're deleted 3 days after they sign up.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { db, DATA_DIR, getSettings, setSetting } = require('../db');
const { requireLogin, ownerOnly } = require('../lib/auth');
const { clean, phoneDigits, fmtPhone, esc, upload, savePhoto, removePhoto } = require('../lib/util');

const router = express.Router();
const VIEWS = path.join(__dirname, '..', 'views', 'site');
const siteUrl = (req) => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

function cleanup() {
  const old = db.prepare("SELECT file FROM walkins WHERE created_at < datetime('now','-3 days')").all();
  old.forEach((r) => removePhoto('refs', r.file));
  if (old.length) db.prepare("DELETE FROM walkins WHERE created_at < datetime('now','-3 days')").run();
}
cleanup();
setInterval(cleanup, 60 * 60 * 1000).unref();

const waiting = () => db.prepare("SELECT * FROM walkins WHERE status IN ('waiting','called') ORDER BY pos").all();
const spotOf = (id) => { const w = waiting(); const i = w.findIndex((x) => x.id === id); return i < 0 ? null : i + 1; };

// ---------- public ----------
router.get('/line', (req, res) => {
  let html = fs.readFileSync(path.join(VIEWS, 'line.html'), 'utf8');
  const s = getSettings();
  html = html.replace(/\{\{event\}\}/g, esc(s.line_event || 'the expo')).replace('{{open}}', s.line_open === '1' ? 'open' : 'closed');
  res.set('Cache-Control', 'no-cache').type('html').send(html);
});
router.get('/line/qr.svg', async (req, res) => {
  const svg = await QRCode.toString(siteUrl(req) + '/line', { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(svg);
});
// Printable booth sign: her rules + the QR code.
router.get('/line/sign', (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(fs.readFileSync(path.join(VIEWS, 'line-sign.html'), 'utf8').replace(/\{\{url\}\}/g, esc(siteUrl(req).replace(/^https?:\/\//, '') + '/line')));
});

const hits = new Map();
router.post('/api/line', (req, res, next) => upload.single('photo')(req, res, (err) => err ? res.status(400).json({ error: 'That photo didn\'t upload. Try a screenshot or a smaller photo.' }) : next()), async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true });
  if (getSettings().line_open !== '1') return res.status(409).json({ error: 'The walk-in list is closed right now.' });
  const now = Date.now(), list = (hits.get(req.ip) || []).filter((t) => now - t < 3600000);
  if (list.length >= 6) return res.status(429).json({ error: 'Too many sign-ups from this phone.' });
  list.push(now); hits.set(req.ip, list);
  const name = clean(b.name, 60), phone = phoneDigits(b.phone), design = clean(b.design, 200);
  if (!name) return res.status(400).json({ error: 'Add your name.' });
  if (phone.length !== 10) return res.status(400).json({ error: 'Add a 10-digit cell number so I can text you.' });
  if (!req.file && !design) return res.status(400).json({ error: 'Add a photo of the design you picked (or describe it).' });
  // Already in line? Don't add them twice.
  const dup = db.prepare("SELECT * FROM walkins WHERE phone = ? AND status IN ('waiting','called')").get(phone);
  if (dup) return res.json({ ok: true, id: dup.id, token: dup.token, spot: spotOf(dup.id), again: true });
  let file = null;
  if (req.file) { try { file = (await savePhoto(req.file.buffer, 'refs', 1400)).file; } catch (e) { return res.status(400).json({ error: 'That photo couldn\'t be read. Try a screenshot.' }); } }
  const pos = (db.prepare('SELECT COALESCE(MAX(pos),0) m FROM walkins').get().m || 0) + 1;
  const token = crypto.randomBytes(12).toString('base64url');
  const id = db.prepare('INSERT INTO walkins (token, name, phone, design, file, pos) VALUES (?,?,?,?,?,?)').run(token, name, phone, design, file, pos).lastInsertRowid;
  res.json({ ok: true, id, token, spot: spotOf(id) });
});
router.get('/api/line/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const w = db.prepare('SELECT * FROM walkins WHERE id = ? AND token = ?').get(Number(req.query.id), String(req.query.t || ''));
  if (!w) return res.json({ status: 'gone' });
  res.json({ status: w.status, spot: spotOf(w.id), name: w.name });
});
router.post('/api/line/me/leave', express.json(), (req, res) => {
  const b = req.body || {};
  db.prepare("UPDATE walkins SET status = 'left' WHERE id = ? AND token = ? AND status IN ('waiting','called')").run(Number(b.id), String(b.t || ''));
  res.json({ ok: true });
});

// ---------- dashboard ----------
router.use('/api/admin/line', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, requireLogin, express.json());
function shape(w, req, s) {
  const out = { ...w, photo: w.file ? `/api/admin/line/photo/${w.id}` : null };
  delete out.token; delete out.file;
  if (req.role !== 'owner') { delete out.phone; return out; }
  out.phone_fmt = fmtPhone(w.phone);
  out.turn_text = String(s.line_turn_text || '').replace(/\{first\}/g, w.name.split(' ')[0]);
  return out;
}
router.get('/api/admin/line', (req, res) => {
  const s = getSettings();
  const line = waiting().map((w) => shape(w, req, s));
  const finished = db.prepare("SELECT * FROM walkins WHERE status IN ('done','left') ORDER BY id DESC LIMIT 60").all().map((w) => shape(w, req, s));
  res.json({ open: s.line_open === '1', event: s.line_event, turn_text: s.line_turn_text, line, finished });
});
router.put('/api/admin/line/settings', ownerOnly, (req, res) => {
  const b = req.body || {};
  if (b.open !== undefined) setSetting('line_open', b.open ? '1' : '0');
  if (b.event !== undefined) setSetting('line_event', clean(b.event, 80));
  if (b.turn_text !== undefined) setSetting('line_turn_text', clean(b.turn_text, 400));
  res.json({ ok: true });
});
router.get('/api/admin/line/photo/:id', (req, res) => {
  const w = db.prepare('SELECT file FROM walkins WHERE id = ?').get(Number(req.params.id));
  if (!w || !w.file) return res.status(404).end();
  res.sendFile(path.join(DATA_DIR, 'uploads', 'refs', w.file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});
router.post('/api/admin/line/:id/call', ownerOnly, (req, res) => {
  db.prepare("UPDATE walkins SET status = 'called', called_at = datetime('now') WHERE id = ? AND status IN ('waiting','called')").run(Number(req.params.id));
  res.json({ ok: true });
});
// Skip = straight to the bottom of the list (her rule for anyone not paying attention).
router.post('/api/admin/line/:id/skip', (req, res) => {
  const pos = (db.prepare('SELECT COALESCE(MAX(pos),0) m FROM walkins').get().m || 0) + 1;
  db.prepare("UPDATE walkins SET status = 'waiting', pos = ?, skips = skips + 1, called_at = NULL WHERE id = ? AND status IN ('waiting','called')").run(pos, Number(req.params.id));
  res.json({ ok: true });
});
router.post('/api/admin/line/:id/done', (req, res) => {
  db.prepare("UPDATE walkins SET status = 'done' WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});
router.post('/api/admin/line/:id/back', (req, res) => {
  const top = (db.prepare("SELECT COALESCE(MIN(pos),1) m FROM walkins WHERE status IN ('waiting','called')").get().m || 1) - 1;
  db.prepare("UPDATE walkins SET status = 'waiting', pos = ? WHERE id = ?").run(top, Number(req.params.id));
  res.json({ ok: true });
});
router.post('/api/admin/line/clear', ownerOnly, (req, res) => {
  db.prepare('SELECT file FROM walkins').all().forEach((r) => removePhoto('refs', r.file));
  db.prepare('DELETE FROM walkins').run();
  res.json({ ok: true });
});

module.exports = router;
