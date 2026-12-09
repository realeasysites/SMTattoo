// Email through her Gmail (app password). Used for: a heads-up to Selena when a new
// request or event inquiry comes in, and a confirmation to the client IF they gave an
// email. Texting stays the main channel: the dashboard has one-tap texts with the
// message already written. If email isn't set up, everything still saves.
const nodemailer = require('nodemailer');

let transport = null;
function getTransport() {
  if (transport) return transport;
  const { SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_USER || !SMTP_PASS) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  transport = nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
  return transport;
}
const siteUrl = () => (process.env.SITE_URL || '').replace(/\/$/, '');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const from = () => process.env.MAIL_FROM || `"Selena Maria Tattoos" <${process.env.SMTP_USER}>`;
const notifyTo = () => process.env.NOTIFY_EMAIL || process.env.SMTP_USER;

function card(title, lines, button) {
  return `<div style="font-family:Georgia,serif;color:#141012;max-width:520px;border-top:6px solid #8e1b22;padding-top:8px">
  <h2 style="margin:0 0 10px;font-size:22px">${esc(title)}</h2>
  ${lines.map((l) => `<p style="margin:0 0 8px;font-family:Arial,sans-serif;font-size:15px">${l}</p>`).join('')}
  ${button ? `<p style="margin-top:16px"><a href="${esc(button.href)}" style="background:#8e1b22;color:#fff;padding:11px 20px;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold">${esc(button.label)}</a></p>` : ''}
</div>`;
}
async function send(msg, label) {
  const t = getTransport();
  if (!t || !msg.to) { console.log(`${label}: saved, email not sent (SMTP_USER/SMTP_PASS not set)`); return false; }
  try { const info = await t.sendMail({ from: from(), ...msg }); console.log(`${label}: emailed ${msg.to} (${(info && info.response) || 'ok'})`); return true; }
  catch (e) { console.error(`${label}: email failed: ${e.message}`); return false; }
}

// Heads-up to Selena. Keeps phone numbers and photos out of the inbox: details live in the dashboard.
function newRequest(p) {
  const dash = siteUrl() ? `${siteUrl()}/admin#p${p.id}` : '';
  return send({
    to: notifyTo(),
    subject: `New tattoo request ${p.code}: ${p.first_name} ${String(p.last_name || '').slice(0, 1)}. · ${p.service_name || 'tattoo'}`,
    text: `New request ${p.code} from ${p.first_name}: ${p.service_name || ''}${p.pref_date ? ', wants ' + p.pref_date + ' ' + (p.pref_time || '') : ''}.\n\nOpen the dashboard: ${dash}`,
    html: card('New tattoo request', [`${esc(p.code)} · ${esc(p.first_name)} · ${esc(p.service_name || '')}`, p.pref_date ? `Wants: ${esc(p.pref_date)} ${esc(p.pref_time || '')}` : '', 'Their idea, photos and number are in your dashboard.'].filter(Boolean), dash && { href: dash, label: 'Open dashboard' })
  }, `request ${p.code}`);
}
function newInquiry(q) {
  const dash = siteUrl() ? `${siteUrl()}/admin#events` : '';
  const what = q.kind === 'wedding' ? 'Wedding' : 'Business event';
  return send({
    to: notifyTo(),
    subject: `${what} inquiry: ${q.business || q.name}${q.event_date ? ' · ' + q.event_date : ''}`,
    text: `${what} inquiry from ${q.business || q.name}${q.event_date ? ' for ' + q.event_date : ''}.\n\nOpen the dashboard: ${dash}`,
    html: card(`${what} inquiry`, [`${esc(q.business || q.name)}${q.event_date ? ' · ' + esc(q.event_date) : ''}`, q.guests ? `About ${esc(q.guests)} guests` : '', 'Full details are in your dashboard.'].filter(Boolean), dash && { href: dash, label: 'Open dashboard' })
  }, 'inquiry');
}
// To the client, only if they left an email.
function clientReceived(p) {
  if (!p.email) return Promise.resolve(false);
  return send({
    to: p.email, replyTo: notifyTo(),
    subject: `Got your tattoo request (${p.code})`,
    text: `Hi ${p.first_name}, I got your request (${p.code}). I look over every idea personally and I'll text you to confirm or talk details. This isn't a booked appointment until you hear from me.\n\n- Selena Maria Tattoos`,
    html: card(`Got it, ${p.first_name}.`, [`Your request number is <b>${esc(p.code)}</b>.`, 'I look over every idea myself and I\'ll text you to confirm or talk details. It isn\'t a booked appointment until you hear from me.', '- Selena'])
  }, `request ${p.code} client email`);
}
function clientConfirmed(p, text) {
  if (!p.email) return Promise.resolve(false);
  return send({ to: p.email, replyTo: notifyTo(), subject: 'Your tattoo appointment is booked', text, html: card('You\'re booked.', [esc(text)]) }, `request ${p.code} confirm email`);
}

function status() {
  const ready = !!(process.env.SMTP_USER && process.env.SMTP_PASS);
  return { ready, to: ready ? notifyTo() : null };
}
async function test() {
  const t = getTransport();
  if (!t) throw new Error('Email is not set up yet (SMTP_USER + SMTP_PASS).');
  await t.sendMail({ from: from(), to: notifyTo(), subject: 'Test: your website emails are working', text: `This is a test from your website.${siteUrl() ? '\n\nDashboard: ' + siteUrl() + '/admin' : ''}` });
}

module.exports = { newRequest, newInquiry, clientReceived, clientConfirmed, status, test };
