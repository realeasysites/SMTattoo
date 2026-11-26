// Google Calendar link, using a Google service account (no sign-in that can expire).
// Setup: Selena shares her calendar with the service account's email and picks
// "Make changes to events". Then on Render set:
//   GOOGLE_CALENDAR_ID       her calendar (usually her Gmail address)
//   GOOGLE_SERVICE_ACCOUNT   the service account JSON key (the whole file, pasted)
// What it does: reads busy times (so taken times never show to clients) and adds,
// moves or removes the appointment on her calendar when she schedules from the dashboard.
// If it isn't set up, booking still works: times come from her hours + the dashboard only.
const crypto = require('crypto');

const TZ = process.env.TIMEZONE || 'America/New_York';
let creds = null, token = null, tokenExp = 0;

function config() {
  if (creds) return creds;
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT;
  if (!raw || !process.env.GOOGLE_CALENDAR_ID) return null;
  try {
    const j = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    creds = { email: j.client_email, key: j.private_key, calendarId: process.env.GOOGLE_CALENDAR_ID };
    return creds;
  } catch (e) { console.error('GOOGLE_SERVICE_ACCOUNT is not valid JSON'); return null; }
}
const enabled = () => !!config();

async function accessToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  const c = config();
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: c.email, scope: 'https://www.googleapis.com/auth/calendar', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(c.key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig })
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status));
  token = j.access_token; tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}
async function api(method, path, body) {
  const r = await fetch('https://www.googleapis.com/calendar/v3' + path, {
    method, headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000)
  });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'Google Calendar error ' + r.status);
  return j;
}

// Busy blocks between two UTC instants. Cached 2 minutes so the booking page stays fast.
const busyCache = new Map();
async function busy(fromISO, toISO) {
  if (!enabled()) return [];
  const key = fromISO + '|' + toISO;
  const hit = busyCache.get(key);
  if (hit && Date.now() - hit.at < 120000) return hit.list;
  const j = await api('POST', '/freeBusy', { timeMin: fromISO, timeMax: toISO, timeZone: TZ, items: [{ id: config().calendarId }] });
  const cal = j.calendars && j.calendars[config().calendarId];
  if (cal && cal.errors && cal.errors.length) throw new Error('Calendar not shared with the website yet (' + cal.errors[0].reason + ')');
  const list = ((cal && cal.busy) || []).map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
  busyCache.set(key, { at: Date.now(), list });
  return list;
}
const clearBusy = () => busyCache.clear();

// localStart is "YYYY-MM-DDTHH:MM" in the studio's time zone.
function eventBody(p, localStart, minutes) {
  const end = addMinutesLocal(localStart, minutes);
  const who = [p.first_name, p.last_name].filter(Boolean).join(' ');
  return {
    summary: `Tattoo: ${who}${p.service_name ? ' · ' + p.service_name : ''}`,
    location: p.location || undefined,
    description: [`Booked through the website (${p.code}).`, p.placement && `Placement: ${p.placement}`, p.size && `Size: ${p.size}`, p.idea && `Idea: ${p.idea}`, `Details + photos: ${(process.env.SITE_URL || '').replace(/\/$/, '')}/admin#p${p.id}`].filter(Boolean).join('\n'),
    start: { dateTime: localStart + ':00', timeZone: TZ },
    end: { dateTime: end + ':00', timeZone: TZ }
  };
}
async function upsertEvent(p, localStart, minutes) {
  if (!enabled()) return null;
  const cal = encodeURIComponent(config().calendarId);
  const body = eventBody(p, localStart, minutes);
  clearBusy();
  if (p.gcal_event_id) {
    try { return (await api('PATCH', `/calendars/${cal}/events/${encodeURIComponent(p.gcal_event_id)}`, body)).id; }
    catch (e) { if (!/not found|deleted/i.test(e.message)) throw e; }
  }
  return (await api('POST', `/calendars/${cal}/events`, body)).id;
}
async function deleteEvent(eventId) {
  if (!enabled() || !eventId) return;
  clearBusy();
  try { await api('DELETE', `/calendars/${encodeURIComponent(config().calendarId)}/events/${encodeURIComponent(eventId)}`); }
  catch (e) { if (!/not found|deleted|gone/i.test(e.message)) throw e; }
}
async function check() {
  if (!enabled()) return { ok: false, message: 'Not connected yet (GOOGLE_CALENDAR_ID + GOOGLE_SERVICE_ACCOUNT not set).' };
  try {
    const now = new Date();
    await busy(now.toISOString(), new Date(now.getTime() + 86400000).toISOString());
    return { ok: true, message: `Connected to ${config().calendarId}`, serviceEmail: config().email };
  } catch (e) { return { ok: false, message: e.message, serviceEmail: config().email }; }
}

// ---- local time helpers (studio time zone, DST-safe) ----
function tzOffsetMin(utcMs) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return (asUTC - utcMs) / 60000;
}
// "YYYY-MM-DD", minutes after midnight -> UTC ms
function localToUtc(date, mins) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, mins);
  const off1 = tzOffsetMin(guess);
  const t = guess - off1 * 60000;
  const off2 = tzOffsetMin(t);
  return off2 === off1 ? t : guess - off2 * 60000;
}
function todayLocal() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function addMinutesLocal(localStart, minutes) {
  const [date, hm] = localStart.split('T');
  const [h, mi] = hm.split(':').map(Number);
  let total = h * 60 + mi + minutes, day = date;
  while (total >= 1440) { total -= 1440; day = addDays(day, 1); }
  return `${day}T${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

module.exports = { TZ, enabled, busy, upsertEvent, deleteEvent, check, localToUtc, todayLocal, addDays, addMinutesLocal, clearBusy };
