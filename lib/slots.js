// Works out which start times a client can pick. A time shows only when:
//  - it's inside her working hours for that weekday (editable in the dashboard),
//  - the day isn't blocked off,
//  - the whole appointment fits before closing,
//  - nothing on her Google Calendar or already scheduled overlaps it.
// Requests that aren't approved yet never block a time: only scheduled appointments do.
const { db, getSettings, hoursOn } = require('../db');
const gcal = require('./gcal');

const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const toMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
const fmt = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const weekday = (date) => DOW[new Date(date + 'T12:00:00Z').getUTCDay()];

function window() {
  const s = getSettings();
  const today = gcal.todayLocal();
  return { first: gcal.addDays(today, Math.max(0, Number(s.lead_days) || 0)), last: gcal.addDays(today, Math.max(1, Number(s.max_days) || 90)) };
}
function dayInfo(date) {
  const s = getSettings();
  const row = db.prepare('SELECT * FROM days WHERE date = ?').get(date);
  let hrs = hoursOn(date);
  if (row && !row.closed && row.open_time && row.close_time) hrs = [row.open_time, row.close_time]; // her own hours for that one day
  return {
    closed: !!(row && row.closed) || !hrs,
    open: hrs ? toMin(hrs[0]) : null,
    close: hrs ? toMin(hrs[1]) : null,
    location: (row && row.location) || s.studio_address,
    away: !!(row && row.location),
    note: (row && row.note) || ''
  };
}

// Returns { 'YYYY-MM-DD': { times: ['11:00', ...], location, note } } for dates in [from, to].
async function availability(from, to, minutes, { ignoreProjectId, anyDay } = {}) {
  const s = getSettings();
  const out = {};
  if (!anyDay) { // the studio dashboard can look at any day; the public site follows the booking rules
    const w = window();
    if (from < w.first) from = w.first;
    if (to > w.last) to = w.last;
    if (s.booking_open !== '1') return out;
  }
  if (from > to) return out;
  const step = Math.max(15, Number(s.slot_step) || 30);
  const startUtc = gcal.localToUtc(from, 0), endUtc = gcal.localToUtc(gcal.addDays(to, 1), 0);

  let busy = [];
  try { busy = await gcal.busy(new Date(startUtc).toISOString(), new Date(endUtc).toISOString()); }
  catch (e) { console.error('calendar busy lookup failed:', e.message); throw Object.assign(new Error('calendar'), { calendar: true }); }
  const booked = db.prepare(`SELECT id, appt_start, minutes, gcal_event_id FROM projects WHERE stage IN ('scheduled') AND appt_start >= ? AND appt_start < ?`).all(from, gcal.addDays(to, 1));
  for (const b of booked) {
    if (b.id === ignoreProjectId) continue;
    const [d, hm] = b.appt_start.split('T');
    const st = gcal.localToUtc(d, toMin(hm));
    busy.push({ start: st, end: st + b.minutes * 60000 });
  }

  for (let d = from; d <= to; d = gcal.addDays(d, 1)) {
    const info = dayInfo(d);
    if (info.closed) continue;
    const times = [];
    for (let m = info.open; m + minutes <= info.close; m += step) {
      const st = gcal.localToUtc(d, m), en = st + minutes * 60000;
      if (busy.some((b) => b.start < en && b.end > st)) continue;
      times.push(fmt(m));
    }
    if (times.length) out[d] = { times, location: info.location, away: info.away, note: info.note };
  }
  return out;
}

module.exports = { availability, dayInfo, window, toMin, fmt };
