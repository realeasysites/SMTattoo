// Public API: booking setup, open times, tattoo requests (with reference photos) and event inquiries.
const express = require('express');
const { db, getSettings } = require('../db');
const slots = require('../lib/slots');
const mailer = require('../lib/mailer');
const { clean, newCode, phoneDigits, fmtPhone, isDate, isTime, upload, savePhoto } = require('../lib/util');

const router = express.Router();
const PHONE = '(585) 877-2984';

// Light spam guard per IP + a hidden honeypot field on every form.
const hits = new Map();
function tooMany(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 60 * 60 * 1000);
  list.push(now); hits.set(key, list);
  return list.length > max;
}

router.get('/booking/config', (req, res) => {
  const s = getSettings();
  res.set('Cache-Control', 'no-store');
  res.json({
    open: s.booking_open === '1',
    closed_message: s.closed_message,
    announcement: s.announcement,
    window: slots.window(),
    services: db.prepare('SELECT id, name, category, price, minutes, blurb FROM services WHERE bookable = 1 ORDER BY sort, id').all(),
    flash: db.prepare("SELECT id, file, title, price FROM gallery WHERE kind = 'flash' AND available = 1 ORDER BY sort, id DESC").all()
  });
});
router.get('/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ announcement: getSettings().announcement });
});

function serviceMinutes(serviceId, flashId) {
  if (serviceId) { const s = db.prepare('SELECT * FROM services WHERE id = ? AND bookable = 1').get(serviceId); if (s) return { service: s, minutes: s.minutes }; }
  if (flashId) return { service: null, minutes: 90 };
  return null;
}

// Open times for a range of days (one Google lookup for the whole range).
router.get('/booking/slots', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ error: 'Pick a month.' });
  const sm = serviceMinutes(Number(req.query.service) || 0, Number(req.query.flash) || 0);
  if (!sm) return res.status(400).json({ error: 'Pick what you\'re getting first.' });
  try { res.json({ days: await slots.availability(from, to, sm.minutes), minutes: sm.minutes }); }
  catch (e) {
    if (e.calendar) return res.status(503).json({ error: `Live times are down for a minute. Send your request with the days that work for you, or text ${PHONE}.` });
    throw e;
  }
});

// A tattoo request. Multipart because of the reference photos.
router.post('/requests', (req, res, next) => {
  upload.array('photos', 5)(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'One of the photos is too big (15 MB max).' : 'Those photos didn\'t upload. Try up to 5 photos.' });
    next();
  });
}, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true, code: 'S-THANKS' });
  if (getSettings().booking_open !== '1') return res.status(409).json({ error: getSettings().closed_message });
  if (tooMany('req:' + req.ip, 8)) return res.status(429).json({ error: `Too many requests. Text me at ${PHONE}.` });

  const d = {
    first_name: clean(b.first_name, 40), last_name: clean(b.last_name, 40),
    phone: phoneDigits(b.phone), email: clean(b.email, 120).toLowerCase(),
    service_id: Number(b.service_id) || null, flash_id: Number(b.flash_id) || null,
    placement: clean(b.placement, 120), size: clean(b.size, 60), color: clean(b.color, 40),
    idea: clean(b.idea, 2000), pref_date: clean(b.pref_date, 10), pref_time: clean(b.pref_time, 5), alt_times: clean(b.alt_times, 300)
  };
  if (!d.first_name || !d.last_name) return res.status(400).json({ error: 'Please add your first and last name.' });
  if (d.phone.length !== 10) return res.status(400).json({ error: 'Please add a 10-digit mobile number so I can text you.' });
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return res.status(400).json({ error: 'That email doesn\'t look right. You can also leave it blank.' });
  if (b.adult !== 'on' && b.adult !== 'true') return res.status(400).json({ error: 'Please confirm you\'re 18 or older.' });
  if (b.policy !== 'on' && b.policy !== 'true') return res.status(400).json({ error: 'Please check the box about the cancellation policy.' });

  let flash = null;
  if (d.flash_id) {
    flash = db.prepare("SELECT * FROM gallery WHERE id = ? AND kind = 'flash'").get(d.flash_id);
    if (!flash) d.flash_id = null;
  }
  const sm = serviceMinutes(d.service_id, d.flash_id);
  if (!sm) return res.status(400).json({ error: 'Pick what you\'re getting.' });
  const service = sm.service;
  const needsIdea = !flash && !(service && /consult|not sure|don.?t know/i.test(service.name));
  if (needsIdea && d.idea.length < 5) return res.status(400).json({ error: 'Tell me a little about your idea.' });
  if (!d.placement && !flash && service && service.category !== 'special') return res.status(400).json({ error: 'Where on your body is it going?' });

  if (d.pref_date || d.pref_time) {
    if (!isDate(d.pref_date) || !isTime(d.pref_time)) return res.status(400).json({ error: 'Pick a day and time, or tell me what days work.' });
    try {
      const open = await slots.availability(d.pref_date, d.pref_date, sm.minutes);
      if (!open[d.pref_date] || !open[d.pref_date].times.includes(d.pref_time)) return res.status(409).json({ error: 'That time was just taken. Please pick another one.', retake: true });
    } catch (e) { /* calendar hiccup: still take the request, Selena confirms by text */ }
  } else if (d.alt_times.length < 3) {
    return res.status(400).json({ error: 'Pick a time, or tell me which days and times work for you.' });
  }

  // Save photos first so a failure doesn't leave a half-saved request.
  const saved = [];
  for (const f of req.files || []) {
    try { saved.push((await savePhoto(f.buffer, 'refs', 1600)).file); }
    catch (e) { return res.status(400).json({ error: 'One of the photos couldn\'t be read. Try a JPG or PNG (screenshots work).' }); }
  }

  const row = {
    ...d, phone: d.phone, minutes: sm.minutes,
    service_name: flash ? `Flash: ${flash.title || 'design #' + flash.id}` : service.name,
    location: d.pref_date ? slots.dayInfo(d.pref_date).location : ''
  };
  let id, code;
  for (let i = 0; i < 5; i++) {
    code = newCode('S');
    try {
      id = db.prepare(`INSERT INTO projects (code, first_name, last_name, phone, email, service_id, service_name, minutes, flash_id, placement, size, color, idea, pref_date, pref_time, alt_times, location)
        VALUES (@code, @first_name, @last_name, @phone, @email, @service_id, @service_name, @minutes, @flash_id, @placement, @size, @color, @idea, @pref_date, @pref_time, @alt_times, @location)`).run({ ...row, code }).lastInsertRowid;
      break;
    } catch (e) { if (!String(e.message).includes('UNIQUE') || i === 4) throw e; }
  }
  const addFile = db.prepare("INSERT INTO project_files (project_id, kind, file) VALUES (?, 'ref', ?)");
  for (const f of saved) addFile.run(id, f);

  const p = { ...row, id, code };
  mailer.newRequest(p);
  mailer.clientReceived(p);
  res.json({ ok: true, code, phone: fmtPhone(d.phone) });
});

// Wedding + business event inquiries.
router.post('/inquiries', express.json({ limit: '20kb' }), (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true });
  if (tooMany('inq:' + req.ip, 6)) return res.status(429).json({ error: `Too many messages. Text me at ${PHONE}.` });
  const q = {
    kind: b.kind === 'business' ? 'business' : 'wedding',
    name: clean(b.name, 80), business: clean(b.business, 100), phone: phoneDigits(b.phone), email: clean(b.email, 120).toLowerCase(),
    event_date: clean(b.event_date, 10), venue: clean(b.venue, 200), hours: clean(b.hours, 60), guests: clean(b.guests, 30),
    pay_mode: clean(b.pay_mode, 30), package: clean(b.package, 80), details: clean(b.details, 2000)
  };
  if (!q.name) return res.status(400).json({ error: 'Please add your name.' });
  if (q.phone.length !== 10) return res.status(400).json({ error: 'Please add a 10-digit phone number.' });
  if (q.kind === 'business' && !q.business) return res.status(400).json({ error: 'What\'s the business called?' });
  if (q.event_date && !isDate(q.event_date)) q.event_date = '';
  db.prepare(`INSERT INTO inquiries (kind, name, business, phone, email, event_date, venue, hours, guests, pay_mode, package, details)
    VALUES (@kind, @name, @business, @phone, @email, @event_date, @venue, @hours, @guests, @pay_mode, @package, @details)`).run(q);
  mailer.newInquiry(q);
  res.json({ ok: true });
});

module.exports = router;
