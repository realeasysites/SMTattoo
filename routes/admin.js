// Studio dashboard. Two logins (see lib/auth.js). Every owner-only action is checked here,
// on the server, and the staff login never receives client phone numbers or emails.
const path = require('path');
const fs = require('fs');
const express = require('express');
const { db, DATA_DIR, getSettings, setSetting, getHours, getAltHours, isAltWeek } = require('../db');
const { roleForPassword, roleOf, setSession, clearSession, requireLogin, ownerOnly } = require('../lib/auth');
const gcal = require('../lib/gcal');
const slots = require('../lib/slots');
const mailer = require('../lib/mailer');
const { clean, newCode, phoneDigits, fmtPhone, isDate, isTime, upload, savePhoto, removePhoto } = require('../lib/util');

const router = express.Router();
const VIEWS = path.join(__dirname, '..', 'views');
const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Robots-Tag', 'noindex'); next(); };
const siteUrl = () => (process.env.SITE_URL || '').replace(/\/$/, '');

// ---------- login ----------
const attempts = new Map();
router.get('/admin/login', noStore, (req, res) => {
  if (roleOf(req)) return res.redirect('/admin');
  res.sendFile(path.join(VIEWS, 'login.html'));
});
router.post('/admin/login', noStore, express.urlencoded({ extended: false }), (req, res) => {
  const now = Date.now();
  const list = (attempts.get(req.ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (list.length >= 10) return res.redirect('/admin/login?e=wait');
  if (!process.env.ADMIN_PASSWORD) return res.redirect('/admin/login?e=off');
  const role = roleForPassword(req.body && req.body.password);
  if (!role) { list.push(now); attempts.set(req.ip, list); return res.redirect('/admin/login?e=bad'); }
  attempts.delete(req.ip);
  setSession(res, req, role);
  res.redirect('/admin');
});
router.post('/admin/logout', (req, res) => { clearSession(res); res.redirect('/admin/login'); });
router.get(['/admin', '/admin/'], noStore, requireLogin, (req, res) => res.sendFile(path.join(VIEWS, 'admin.html')));

// ---------- everything below needs a login ----------
router.use('/api/admin', noStore, requireLogin, express.json({ limit: '60kb' }));
const isOwner = (req) => req.role === 'owner';

let calCheck = { at: 0, ok: false };
router.get('/api/admin/me', async (req, res) => {
  const s = getSettings();
  if (Date.now() - calCheck.at > 5 * 60000) { try { calCheck = { at: Date.now(), ok: gcal.enabled() && (await gcal.check()).ok }; } catch (e) { calCheck = { at: Date.now(), ok: false }; } }
  res.json({ role: req.role, staff_label: s.staff_label, calendar: calCheck.ok, calendar_key: gcal.enabled(), site: siteUrl() });
});

// ---------- tattoo projects (requests -> healed) ----------
const STAGES = ['requested', 'design', 'approved', 'scheduled', 'completed', 'healing', 'done', 'denied', 'cancelled'];
const OPEN = ['requested', 'design', 'approved', 'scheduled', 'completed', 'healing'];
function fill(text, p) {
  const s = getSettings();
  const when = p.appt_start ? formatWhen(p.appt_start) : '';
  return String(text || '')
    .replace(/\{first\}/g, p.first_name || '')
    .replace(/\{when\}/g, when)
    .replace(/\{where\}/g, p.location || `${s.studio_name}, ${s.studio_address}`)
    .replace(/\{site\}/g, siteUrl() || '');
}
function formatWhen(local) {
  const [d, hm] = local.split('T');
  const dt = new Date(d + 'T12:00:00Z');
  const day = dt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const [h, m] = hm.split(':').map(Number);
  return `${day} at ${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
}
function shape(p, req) {
  const files = db.prepare('SELECT id, kind, created_at FROM project_files WHERE project_id = ? ORDER BY id').all(p.id);
  const out = { ...p, files, when: p.appt_start ? formatWhen(p.appt_start) : '' };
  if (!isOwner(req)) { delete out.phone; delete out.email; return out; }
  const s = getSettings();
  out.phone_fmt = fmtPhone(p.phone);
  out.texts = { confirm: fill(s.confirm_text, p), aftercare: fill(s.aftercare_text, p), followup: fill(s.followup_text, p) };
  return out;
}
function followupDue() {
  return db.prepare(`SELECT * FROM projects WHERE stage IN ('completed','healing') AND followed_up_at IS NULL AND completed_at IS NOT NULL AND completed_at <= datetime('now','-28 days') ORDER BY completed_at`).all();
}

router.get('/api/admin/projects', (req, res) => {
  const view = String(req.query.view || 'open');
  let rows;
  if (view === 'followup') rows = followupDue();
  else if (view === 'upcoming') rows = db.prepare("SELECT * FROM projects WHERE stage = 'scheduled' ORDER BY appt_start").all();
  else if (STAGES.includes(view)) rows = db.prepare('SELECT * FROM projects WHERE stage = ? ORDER BY updated_at DESC LIMIT 500').all(view);
  else if (view === 'all') rows = db.prepare('SELECT * FROM projects ORDER BY created_at DESC LIMIT 500').all();
  else if (view === 'search') {
    const q = '%' + clean(req.query.q, 60) + '%';
    rows = db.prepare(`SELECT * FROM projects WHERE first_name || ' ' || last_name LIKE ? OR code LIKE ? ${isOwner(req) ? 'OR phone LIKE ?' : ''} ORDER BY created_at DESC LIMIT 200`).all(...(isOwner(req) ? [q, q, q] : [q, q]));
  } else rows = db.prepare(`SELECT * FROM projects WHERE stage IN (${OPEN.map(() => '?').join(',')}) ORDER BY CASE stage WHEN 'requested' THEN 0 ELSE 1 END, created_at DESC LIMIT 500`).all(...OPEN);
  const counts = {};
  for (const r of db.prepare('SELECT stage, COUNT(*) n FROM projects GROUP BY stage').all()) counts[r.stage] = r.n;
  counts.followup = followupDue().length;
  res.json({ projects: rows.map((p) => shape(p, req)), counts });
});
router.get('/api/admin/projects/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  const history = db.prepare(`SELECT id, code, service_name, stage, appt_start, created_at FROM projects WHERE id != ? AND ((phone IS NOT NULL AND phone != '' AND phone = ?) OR (lower(first_name) = lower(?) AND lower(last_name) = lower(?) AND last_name != '')) ORDER BY created_at DESC`).all(p.id, p.phone || '', p.first_name, p.last_name);
  res.json({ project: shape(p, req), history });
});

// Add a client by hand (walk-ins, DMs). Staff can add a name only; Selena can add a number too.
router.post('/api/admin/projects', (req, res) => {
  const b = req.body || {};
  const d = { first_name: clean(b.first_name, 40), last_name: clean(b.last_name, 40), idea: clean(b.idea, 2000), placement: clean(b.placement, 120), service_id: Number(b.service_id) || null };
  if (!d.first_name || !d.last_name) return res.status(400).json({ error: 'First and last name, please.' });
  const svc = d.service_id ? db.prepare('SELECT * FROM services WHERE id = ?').get(d.service_id) : null;
  const phone = isOwner(req) ? phoneDigits(b.phone) : '';
  const code = newCode('S');
  const id = db.prepare(`INSERT INTO projects (code, source, first_name, last_name, phone, email, service_id, service_name, minutes, placement, idea, stage)
    VALUES (?, 'staff', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'design')`).run(code, d.first_name, d.last_name, phone, isOwner(req) ? clean(b.email, 120) : '', svc ? svc.id : null, svc ? svc.name : clean(b.service_name, 80) || 'Tattoo', svc ? svc.minutes : 60, d.placement, d.idea).lastInsertRowid;
  res.json({ ok: true, id });
});

router.patch('/api/admin/projects/:id', async (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const sets = [], args = [];
  const set = (k, v) => { sets.push(`${k} = ?`); args.push(v); };
  for (const k of ['notes']) if (b[k] !== undefined) set(k, clean(b[k], 5000));
  for (const [k, max] of [['placement', 120], ['size', 60], ['color', 40], ['idea', 2000]]) if (b[k] !== undefined) set(k, clean(b[k], max));
  if (b.minutes !== undefined) set('minutes', Math.min(720, Math.max(15, Number(b.minutes) || 60)));
  if (isOwner(req)) {
    if (b.phone !== undefined) set('phone', phoneDigits(b.phone));
    if (b.email !== undefined) set('email', clean(b.email, 120));
  }
  if (b.stage !== undefined) {
    const st = String(b.stage);
    if (!STAGES.includes(st)) return res.status(400).json({ error: 'Bad stage' });
    if (st === 'scheduled') return res.status(400).json({ error: 'Use "Schedule it" to pick the time.' });
    if (!isOwner(req)) {
      if (st === 'denied' || st === 'cancelled') return res.status(403).json({ error: 'Only Selena can cancel or turn down a request.' });
      if (p.stage === 'scheduled' && !['completed', 'healing', 'done'].includes(st)) return res.status(403).json({ error: 'Only Selena can move or cancel a booked appointment.' });
    }
    // Leaving "scheduled" for anything but "done tattooing" takes it off her calendar.
    if (p.stage === 'scheduled' && !['completed', 'healing', 'done'].includes(st)) {
      try { await gcal.deleteEvent(p.gcal_event_id); } catch (e) { return res.status(502).json({ error: 'Couldn\'t remove it from Google Calendar: ' + e.message }); }
      set('gcal_event_id', null);
      if (st !== 'cancelled' && st !== 'denied') set('appt_start', null);
    }
    if ((st === 'completed' || st === 'healing') && !p.completed_at) set('completed_at', new Date().toISOString().slice(0, 19).replace('T', ' '));
    set('stage', st);
  }
  if (b.followed_up) { set('followed_up_at', new Date().toISOString().slice(0, 19).replace('T', ' ')); if (!b.stage) set('stage', 'done'); }
  if (!sets.length) return res.json({ ok: true });
  sets.push("updated_at = datetime('now')");
  db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...args, p.id);
  res.json({ ok: true, project: shape(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id), req) });
});

// Open times for the scheduler (both logins can look).
router.get('/api/admin/slots', async (req, res) => {
  const date = String(req.query.date || '');
  if (!isDate(date)) return res.status(400).json({ error: 'Pick a date' });
  const minutes = Math.min(720, Math.max(15, Number(req.query.minutes) || 60));
  const info = slots.dayInfo(date);
  try {
    const out = await slots.availability(date, date, minutes, { ignoreProjectId: Number(req.query.ignore) || 0, anyDay: true });
    res.json({ times: (out[date] && out[date].times) || [], location: info.location, closed: info.closed, hours: info.closed ? null : [slots.fmt(info.open), slots.fmt(info.close)] });
  } catch (e) { res.status(502).json({ error: 'Couldn\'t read Google Calendar right now. You can still type a time.', location: info.location }); }
});

// Book it: puts it on her Google Calendar and hands back the confirmation text.
router.post('/api/admin/projects/:id/schedule', ownerOnly, async (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  if (!isDate(b.date) || !isTime(b.time)) return res.status(400).json({ error: 'Pick a day and a start time.' });
  const minutes = Math.min(720, Math.max(15, Number(b.minutes) || p.minutes || 60));
  const location = clean(b.location, 200) || slots.dayInfo(b.date).location;
  const start = `${b.date}T${b.time}`;
  // Double-booking check against other scheduled appointments (her own calendar blocks are her call).
  const clash = db.prepare("SELECT code, first_name, appt_start, minutes FROM projects WHERE stage = 'scheduled' AND id != ? AND substr(appt_start,1,10) = ?").all(p.id, b.date)
    .find((o) => { const a = slots.toMin(o.appt_start.slice(11)), s = slots.toMin(b.time); return a < s + minutes && s < a + o.minutes; });
  if (clash && !b.force) return res.status(409).json({ error: `That overlaps ${clash.first_name} ${clash.last_name || ''}'s appointment. Book it anyway?`, clash: true });
  let eventId = p.gcal_event_id, calWarn = '';
  if (gcal.enabled()) {
    try { eventId = await gcal.upsertEvent({ ...p, location }, start, minutes); }
    catch (e) { console.error('calendar add failed:', e.message); calWarn = 'Booked on your site, but Google Calendar didn\'t take it (' + e.message + ').'; }
  }
  db.prepare("UPDATE projects SET stage = 'scheduled', appt_start = ?, minutes = ?, location = ?, gcal_event_id = ?, updated_at = datetime('now') WHERE id = ?").run(start, minutes, location, eventId || null, p.id);
  const fresh = db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
  const shaped = shape(fresh, req);
  if (b.email_client) mailer.clientConfirmed(fresh, shaped.texts.confirm);
  res.json({ ok: true, project: shaped, calendar: !!eventId && !calWarn, warning: calWarn });
});

// Photos on a project: client references, progress, finished/healed.
router.get('/api/admin/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM project_files WHERE id = ?').get(Number(req.params.id));
  if (!f) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(DATA_DIR, 'uploads', 'refs', f.file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});
router.post('/api/admin/projects/:id/files', (req, res, next) => upload.array('photos', 6)(req, res, (err) => err ? res.status(400).json({ error: 'Upload failed. Up to 6 photos, 15 MB each.' }) : next()), async (req, res) => {
  const p = db.prepare('SELECT id FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Not found' });
  const kind = ['progress', 'done', 'ref'].includes(req.body.kind) ? req.body.kind : 'progress';
  try {
    for (const f of req.files || []) db.prepare('INSERT INTO project_files (project_id, kind, file) VALUES (?, ?, ?)').run(p.id, kind, (await savePhoto(f.buffer, 'refs', 1800)).file);
  } catch (e) { return res.status(400).json({ error: 'A photo couldn\'t be read. Try a JPG or PNG.' }); }
  res.json({ ok: true });
});
router.delete('/api/admin/files/:id', ownerOnly, (req, res) => {
  const f = db.prepare('SELECT * FROM project_files WHERE id = ?').get(Number(req.params.id));
  if (f) { db.prepare('DELETE FROM project_files WHERE id = ?').run(f.id); removePhoto('refs', f.file); }
  res.json({ ok: true });
});
router.delete('/api/admin/projects/:id', ownerOnly, async (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(req.params.id));
  if (!p) return res.json({ ok: true });
  if (p.gcal_event_id && p.stage === 'scheduled') { try { await gcal.deleteEvent(p.gcal_event_id); } catch (e) { return res.status(502).json({ error: 'Couldn\'t remove it from Google Calendar: ' + e.message }); } }
  for (const f of db.prepare('SELECT file FROM project_files WHERE project_id = ?').all(p.id)) removePhoto('refs', f.file);
  db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
  res.json({ ok: true });
});

// ---------- wedding + business event inquiries (owner only: it's all contact info) ----------
router.get('/api/admin/inquiries', ownerOnly, (req, res) => {
  const rows = db.prepare("SELECT * FROM inquiries ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'talking' THEN 1 WHEN 'booked' THEN 2 ELSE 3 END, created_at DESC LIMIT 300").all();
  res.json({ inquiries: rows.map((q) => ({ ...q, phone_fmt: fmtPhone(q.phone) })) });
});
router.patch('/api/admin/inquiries/:id', ownerOnly, (req, res) => {
  const b = req.body || {};
  if (b.status && ['new', 'talking', 'booked', 'done', 'not a fit'].includes(b.status)) db.prepare('UPDATE inquiries SET status = ? WHERE id = ?').run(b.status, Number(req.params.id));
  if (b.notes !== undefined) db.prepare('UPDATE inquiries SET notes = ? WHERE id = ?').run(clean(b.notes, 4000), Number(req.params.id));
  res.json({ ok: true });
});
router.delete('/api/admin/inquiries/:id', ownerOnly, (req, res) => { db.prepare('DELETE FROM inquiries WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

// ---------- portfolio + flash ----------
router.get('/api/admin/gallery', (req, res) => res.json({ items: db.prepare('SELECT * FROM gallery ORDER BY kind, sort, id DESC').all() }));
router.post('/api/admin/gallery', ownerOnly, (req, res, next) => upload.array('photos', 6)(req, res, (err) => err ? res.status(400).json({ error: 'Upload failed. Up to 6 photos at a time, 15 MB each.' }) : next()), async (req, res) => {
  const kind = req.body.kind === 'flash' ? 'flash' : 'work';
  const top = (db.prepare('SELECT MIN(sort) m FROM gallery WHERE kind = ?').get(kind).m || 0) - 1;
  let n = 0;
  try {
    for (const f of req.files || []) {
      const ph = await savePhoto(f.buffer, 'gallery', 1800);
      db.prepare('INSERT INTO gallery (kind, file, w, h, title, price, sort) VALUES (?,?,?,?,?,?,?)').run(kind, ph.file, ph.w, ph.h, clean(req.body.title, 80), kind === 'flash' ? clean(req.body.price, 30) : '', top - n);
      n++;
    }
  } catch (e) { return res.status(400).json({ error: 'A photo couldn\'t be read. Try a JPG or PNG.' }); }
  res.json({ ok: true, added: n });
});
router.patch('/api/admin/gallery/:id', ownerOnly, (req, res) => {
  const b = req.body || {};
  const g = db.prepare('SELECT * FROM gallery WHERE id = ?').get(Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'Not found' });
  if (b.title !== undefined) db.prepare('UPDATE gallery SET title = ? WHERE id = ?').run(clean(b.title, 80), g.id);
  if (b.price !== undefined) db.prepare('UPDATE gallery SET price = ? WHERE id = ?').run(clean(b.price, 30), g.id);
  if (b.available !== undefined) db.prepare('UPDATE gallery SET available = ? WHERE id = ?').run(b.available ? 1 : 0, g.id);
  if (b.move === 'up' || b.move === 'down') {
    const list = db.prepare('SELECT id FROM gallery WHERE kind = ? ORDER BY sort, id DESC').all(g.kind).map((r) => r.id);
    const i = list.indexOf(g.id), j = b.move === 'up' ? i - 1 : i + 1;
    if (j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; const u = db.prepare('UPDATE gallery SET sort = ? WHERE id = ?'); db.transaction(() => list.forEach((id, k) => u.run(k, id)))(); }
  }
  res.json({ ok: true });
});
router.delete('/api/admin/gallery/:id', ownerOnly, (req, res) => {
  const g = db.prepare('SELECT * FROM gallery WHERE id = ?').get(Number(req.params.id));
  if (g) { db.prepare('DELETE FROM gallery WHERE id = ?').run(g.id); removePhoto('gallery', g.file); }
  res.json({ ok: true });
});

// ---------- expos ----------
router.get('/api/admin/expos', (req, res) => res.json({ expos: db.prepare('SELECT * FROM expos ORDER BY start_date DESC').all() }));
router.post('/api/admin/expos', ownerOnly, (req, res) => {
  const b = req.body || {};
  const e = { kind: ['event', 'wedding'].includes(b.kind) ? b.kind : 'expo', name: clean(b.name, 100), city: clean(b.city, 80), start_date: clean(b.start_date, 10), end_date: clean(b.end_date, 10) || null, link: clean(b.link, 300), note: clean(b.note, 200), when_label: clean(b.when_label, 40) };
  if (!e.name || !isDate(e.start_date)) return res.status(400).json({ error: 'Name and start date, please.' });
  if (e.end_date && !isDate(e.end_date)) e.end_date = null;
  if (e.link && !/^https?:\/\//i.test(e.link)) e.link = 'https://' + e.link;
  if (b.id) db.prepare('UPDATE expos SET kind=@kind, name=@name, city=@city, start_date=@start_date, end_date=@end_date, link=@link, note=@note, when_label=@when_label WHERE id=@id').run({ ...e, id: Number(b.id) });
  else db.prepare('INSERT INTO expos (kind, name, city, start_date, end_date, link, note, when_label) VALUES (@kind, @name, @city, @start_date, @end_date, @link, @note, @when_label)').run(e);
  res.json({ ok: true });
});
router.delete('/api/admin/expos/:id', ownerOnly, (req, res) => { db.prepare('DELETE FROM expos WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

// ---------- schedule: weekly hours, blocked days, away days ----------
router.get('/api/admin/schedule', (req, res) => {
  res.json({ hours: getHours(), alt: getAltHours(), this_week_alt: isAltWeek(gcal.todayLocal()), days: db.prepare("SELECT * FROM days WHERE date >= date('now','-1 day') ORDER BY date").all() });
});
router.put('/api/admin/schedule/hours', ownerOnly, (req, res) => {
  const out = {};
  for (const k of ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']) {
    const v = (req.body || {})[k];
    if (!v) { out[k] = null; continue; }
    const ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(t);
    if (!Array.isArray(v) || !ok(v[0]) || !ok(v[1]) || v[0] >= v[1]) return res.status(400).json({ error: `Check the hours for ${k.toUpperCase()}.` });
    out[k] = [v[0], v[1]];
  }
  // Every-other-week hours: { thu: ['11:00','15:00'] } or { sat: null } (closed on the other week).
  const alt = {}, ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(t), b = req.body || {};
  for (const [k, v] of Object.entries(b.alt || {})) {
    if (!['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].includes(k)) continue;
    if (v === null) { alt[k] = null; continue; }
    if (!Array.isArray(v) || !ok(v[0]) || !ok(v[1]) || v[0] >= v[1]) return res.status(400).json({ error: `Check the other-week hours for ${k.toUpperCase()}.` });
    alt[k] = [v[0], v[1]];
  }
  setSetting('hours', JSON.stringify(out));
  setSetting('hours_alt', JSON.stringify(alt));
  // "This week runs the other-week hours": anchor on this week's Monday, or on next week's.
  if (typeof b.this_week_alt === 'boolean') {
    const t = new Date(gcal.todayLocal() + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + (b.this_week_alt ? 0 : 7));
    setSetting('alt_anchor', t.toISOString().slice(0, 10));
  }
  res.json({ ok: true, hours: out, alt, this_week_alt: isAltWeek(gcal.todayLocal()) });
});
router.put('/api/admin/schedule/days', ownerOnly, (req, res) => {
  const b = req.body || {};
  const dates = [];
  if (isDate(b.date)) {
    const last = isDate(b.until) && b.until >= b.date ? b.until : b.date;
    for (let d = b.date; d <= last && dates.length < 120; d = gcal.addDays(d, 1)) dates.push(d);
  }
  if (!dates.length) return res.status(400).json({ error: 'Pick a date.' });
  let open = '', close = '';
  if (!b.closed && (b.open || b.close)) {
    if (!isTime(b.open) || !(isTime(b.close) || b.close === '24:00')) return res.status(400).json({ error: 'Pick both a start and an end time.' });
    if (b.close !== '24:00' && b.close <= b.open) return res.status(400).json({ error: 'The end time has to be after the start time.' });
    open = b.open; close = b.close;
  }
  if (b.type === 'hours' && !open) return res.status(400).json({ error: 'Pick the hours you\'re working that day.' });
  const up = db.prepare('INSERT INTO days (date, closed, location, note, open_time, close_time) VALUES (?,?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET closed = excluded.closed, location = excluded.location, note = excluded.note, open_time = excluded.open_time, close_time = excluded.close_time');
  db.transaction(() => dates.forEach((d) => up.run(d, b.closed ? 1 : 0, b.closed || b.type === 'hours' ? '' : clean(b.location, 200), clean(b.note, 120), open, close)))();
  gcal.clearBusy();
  res.json({ ok: true, count: dates.length });
});
router.delete('/api/admin/schedule/days/:date', ownerOnly, (req, res) => { db.prepare('DELETE FROM days WHERE date = ?').run(String(req.params.date)); res.json({ ok: true }); });

// ---------- services + packages (prices are editable, never hard-coded) ----------
router.get('/api/admin/services', (req, res) => res.json({
  services: db.prepare('SELECT * FROM services ORDER BY sort, id').all(),
  packages: db.prepare('SELECT * FROM packages ORDER BY kind, sort, id').all()
}));
router.post('/api/admin/services', ownerOnly, (req, res) => {
  const b = req.body || {};
  const s = { name: clean(b.name, 80), category: ['small', 'big', 'special'].includes(b.category) ? b.category : 'small', price: clean(b.price, 40) || 'Quoted', minutes: Math.min(720, Math.max(15, Number(b.minutes) || 60)), blurb: clean(b.blurb, 300), bookable: b.bookable === false ? 0 : 1 };
  if (!s.name) return res.status(400).json({ error: 'Give it a name.' });
  if (b.id) db.prepare('UPDATE services SET name=@name, category=@category, price=@price, minutes=@minutes, blurb=@blurb, bookable=@bookable WHERE id=@id').run({ ...s, id: Number(b.id) });
  else db.prepare('INSERT INTO services (name, category, price, minutes, blurb, bookable, sort) VALUES (@name, @category, @price, @minutes, @blurb, @bookable, (SELECT COALESCE(MAX(sort),0)+1 FROM services))').run(s);
  res.json({ ok: true });
});
router.delete('/api/admin/services/:id', ownerOnly, (req, res) => { db.prepare('DELETE FROM services WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });
router.post('/api/admin/packages', ownerOnly, (req, res) => {
  const b = req.body || {};
  const p = { kind: ['business', 'host'].includes(b.kind) ? b.kind : 'wedding', name: clean(b.name, 80), price: clean(b.price, 60), detail: clean(b.detail, 300), guests: clean(b.guests, 80) };
  if (!p.name || !p.price) return res.status(400).json({ error: 'Name and price, please.' });
  if (b.id) db.prepare('UPDATE packages SET kind=@kind, name=@name, price=@price, detail=@detail, guests=@guests WHERE id=@id').run({ ...p, id: Number(b.id) });
  else db.prepare('INSERT INTO packages (kind, name, price, detail, guests, sort) VALUES (@kind, @name, @price, @detail, @guests, (SELECT COALESCE(MAX(sort),0)+1 FROM packages))').run(p);
  res.json({ ok: true });
});
router.delete('/api/admin/packages/:id', ownerOnly, (req, res) => { db.prepare('DELETE FROM packages WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

// ---------- checklists (both logins: packing for events is a two-person job) ----------
function lists() {
  const ls = db.prepare('SELECT * FROM checklists ORDER BY sort, id').all();
  const items = db.prepare('SELECT * FROM checklist_items ORDER BY sort, id').all();
  return ls.map((l) => ({ ...l, items: items.filter((i) => i.list_id === l.id) }));
}
router.get('/api/admin/checklists', (req, res) => res.json({ lists: lists() }));
router.post('/api/admin/checklists', (req, res) => {
  const b = req.body || {}, name = clean(b.name, 60);
  if (!name) return res.status(400).json({ error: 'Give the list a name.' });
  if (b.id) db.prepare('UPDATE checklists SET name = ? WHERE id = ?').run(name, Number(b.id));
  else db.prepare('INSERT INTO checklists (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort),0)+1 FROM checklists))').run(name);
  res.json({ ok: true, lists: lists() });
});
router.delete('/api/admin/checklists/:id', ownerOnly, (req, res) => { db.prepare('DELETE FROM checklists WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true, lists: lists() }); });
router.post('/api/admin/checklists/:id/restocked', (req, res) => { db.prepare('UPDATE checklist_items SET restock = 0 WHERE list_id = ?').run(Number(req.params.id)); res.json({ ok: true, lists: lists() }); });
router.post('/api/admin/checklists/:id/reset', (req, res) => { db.prepare('UPDATE checklist_items SET checked = 0 WHERE list_id = ?').run(Number(req.params.id)); res.json({ ok: true, lists: lists() }); });
// Add one item, or many at once (one per line; a line ending in ":" starts a new section).
router.post('/api/admin/checklists/:id/items', (req, res) => {
  const list = db.prepare('SELECT id FROM checklists WHERE id = ?').get(Number(req.params.id));
  if (!list) return res.status(404).json({ error: 'List not found' });
  let section = clean((req.body || {}).section, 60);
  const lines = String((req.body || {}).text || '').split(/\r?\n/).map((l) => clean(l.replace(/^\s*([-*•▢☐□]|\[ ?\]|\d+[.)])\s*/, ''), 120)).filter(Boolean).slice(0, 200);
  if (!lines.length) return res.status(400).json({ error: 'Type an item first.' });
  let sort = db.prepare('SELECT COALESCE(MAX(sort),0) m FROM checklist_items WHERE list_id = ?').get(list.id).m;
  const ins = db.prepare('INSERT INTO checklist_items (list_id, section, text, sort) VALUES (?, ?, ?, ?)');
  db.transaction(() => { for (const l of lines) { if (/:$/.test(l) && lines.length > 1) { section = l.slice(0, -1).trim(); continue; } ins.run(list.id, section, l, ++sort); } })();
  res.json({ ok: true, lists: lists() });
});
router.patch('/api/admin/checklist-items/:id', (req, res) => {
  const b = req.body || {}, id = Number(req.params.id);
  if (b.checked !== undefined) db.prepare('UPDATE checklist_items SET checked = ? WHERE id = ?').run(b.checked ? 1 : 0, id);
  if (b.restock !== undefined) db.prepare('UPDATE checklist_items SET restock = ? WHERE id = ?').run(b.restock ? 1 : 0, id);
  if (b.text !== undefined && clean(b.text, 120)) db.prepare('UPDATE checklist_items SET text = ? WHERE id = ?').run(clean(b.text, 120), id);
  if (b.section !== undefined) db.prepare('UPDATE checklist_items SET section = ? WHERE id = ?').run(clean(b.section, 60), id);
  res.json({ ok: true });
});
router.delete('/api/admin/checklist-items/:id', (req, res) => { db.prepare('DELETE FROM checklist_items WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true }); });

// ---------- settings ----------
const EDITABLE = { booking_open: 1, closed_message: 300, announcement: 200, studio_name: 80, studio_address: 200, lead_days: 3, max_days: 4, confirm_text: 800, aftercare_text: 1200, followup_text: 800, staff_label: 40, slot_step: 3 };
router.get('/api/admin/settings', ownerOnly, async (req, res) => {
  res.json({ settings: getSettings(), email: mailer.status(), calendar: await gcal.check(), staff_login: !!process.env.STAFF_PASSWORD });
});
router.put('/api/admin/settings', ownerOnly, (req, res) => {
  const b = req.body || {};
  for (const [k, max] of Object.entries(EDITABLE)) {
    if (b[k] === undefined) continue;
    if (k === 'booking_open') setSetting(k, b[k] ? '1' : '0');
    else if (k === 'slot_step') setSetting(k, String(b[k]) === '30' ? '30' : '60');
    else if (k === 'lead_days' || k === 'max_days') setSetting(k, String(Math.min(k === 'lead_days' ? 60 : 365, Math.max(k === 'lead_days' ? 0 : 7, Number(b[k]) || 0))));
    else setSetting(k, clean(b[k], max));
  }
  res.json({ ok: true, settings: getSettings() });
});
router.post('/api/admin/email/test', ownerOnly, async (req, res) => {
  try { await mailer.test(); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: 'Email failed: ' + e.message }); }
});

module.exports = router;
