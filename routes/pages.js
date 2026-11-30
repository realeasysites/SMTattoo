// Server-rendered public pages. Content she edits in the dashboard (prices, packages,
// portfolio, flash, expos, hours) is filled into the HTML here, so it shows up for
// Google and for phones with slow connections, no JavaScript needed.
const path = require('path');
const fs = require('fs');
const express = require('express');
const { db, DATA_DIR, getSettings, getHours, getAltHours } = require('../db');
const { esc } = require('../lib/util');
const gcal = require('../lib/gcal');

const router = express.Router();
const VIEWS = path.join(__dirname, '..', 'views', 'site');
const V = '20261130f';
const PROD = process.env.NODE_ENV === 'production';
const site = () => (process.env.SITE_URL || '').replace(/\/$/, '');

const cache = new Map();
function file(name) {
  if (PROD && cache.has(name)) return cache.get(name);
  const t = fs.readFileSync(path.join(VIEWS, name), 'utf8');
  cache.set(name, t);
  return t;
}
function render(page, data) {
  let html = file(page + '.html').replace(/\{\{>(\w+)\}\}/g, (m, p) => file('_' + p + '.html'));
  const s = getSettings();
  const all = {
    v: V, site: site(), studio_address: esc(s.studio_address),
    announcement: esc(s.announcement), announce_hidden: s.announcement ? '' : 'hidden',
    canonical: site() ? `<link rel="canonical" href="${site()}${data.path === '/' ? '/' : data.path}">` : '',
    ...data
  };
  for (const k of ['work', 'book', 'weddings', 'events', 'expos']) all['cur_' + k] = data.path === '/' + k ? ' aria-current="page"' : '';
  return html.replace(/\{\{(\w+)\}\}/g, (m, k) => (all[k] == null ? '' : String(all[k])));
}
function send(res, html, status = 200) {
  res.status(status).set('Cache-Control', 'no-cache').type('html').send(html);
}

// ---- helpers that turn data into HTML ----
const DAYN = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
function t12(hm) {
  if (hm === '24:00') return 'midnight';
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`;
}
function hoursShort() {
  const h = getHours(), alt = getAltHours();
  const order = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const span = (v) => v ? `${t12(v[0])}–${t12(v[1])}` : 'closed';
  // "Mon–Wed" for a run of 3+, otherwise "Wed & Fri".
  const days = (list) => {
    const idx = list.map((d) => order.indexOf(d));
    const run = idx.length >= 3 && idx.every((v, i) => !i || v === idx[i - 1] + 1);
    return run ? `${DAYN[list[0]]}–${DAYN[list[list.length - 1]]}` : list.map((d) => DAYN[d]).join(' & ');
  };
  const sets = new Map();
  for (const d of order) {
    if (d in alt) { const k = 'flip|' + span(h[d]) + '|' + span(alt[d]); if (h[d] || alt[d]) sets.set(k, (sets.get(k) || []).concat(d)); continue; }
    if (!h[d]) continue;
    const k = 'fixed|' + span(h[d]); sets.set(k, (sets.get(k) || []).concat(d));
  }
  // Days that flip every other week read like "Thu & Sat 11am–midnight or 11am–3pm (alternating weeks)".
  return [...sets.entries()].map(([k, list]) => { const [type, a, b] = k.split('|'); return type === 'flip' ? `${days(list)} ${a} or ${b} (alternating weeks)` : `${days(list)} ${a}`; }).join(' · ');
}
function fmtDate(d, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
}
function expoRange(e) {
  if (e.when_label) return e.when_label;
  if (!e.end_date || e.end_date === e.start_date) return fmtDate(e.start_date);
  const a = fmtDate(e.start_date, { month: 'short', day: 'numeric' });
  return `${a} – ${fmtDate(e.end_date)}`;
}
// "expo" = tattoo expos/conventions, "event" = pop-ups, guest spots, flash days and other appearances.
const upcomingExpos = (kind) => db.prepare(`SELECT * FROM expos WHERE COALESCE(end_date, start_date) >= ? ${kind ? 'AND kind = ?' : "AND kind != 'wedding'"} ORDER BY start_date`).all(...[gcal.todayLocal()].concat(kind ? [kind] : []));
const pastExpos = (kind) => db.prepare(`SELECT * FROM expos WHERE COALESCE(end_date, start_date) < ? ${kind ? 'AND kind = ?' : "AND kind != 'wedding'"} ORDER BY start_date DESC`).all(...[gcal.todayLocal()].concat(kind ? [kind] : []));
function countCard(e, compact) {
  return `<div class="expo${compact ? ' compact' : ''}"><span class="when">${esc(expoRange(e))}${e.city ? ' · ' + esc(e.city) : ''}</span><h3>${esc(e.name)}</h3>${e.note ? `<p style="margin:0;color:var(--bone2)">${esc(e.note)}</p>` : ''}<div class="count" data-count="${esc(e.start_date)}"><div><b>–</b><small>Days</small></div><div><b>–</b><small>Hours</small></div><div><b>–</b><small>Min</small></div></div>${e.link ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">Details ›</a>` : ''}</div>`;
}
const pastList = (list, title) => list.length ? `<div class="been"><h4>${title}</h4><ul class="past">${list.map((e) => `<li><b>${esc(e.name)}</b><span>${esc(expoRange(e))}${e.city ? ' · ' + esc(e.city) : ''}</span></li>`).join('')}</ul></div>` : '';
const countEmpty = (what) => `<div class="empty">The next ${what} dates are coming soon. Follow along on <a href="https://www.instagram.com/selenamariatattoos" target="_blank" rel="noopener">Instagram</a>.</div>`;
const img = (g, cls = '') => `<img src="/media/${esc(g.file)}" alt="${esc(g.title || 'Tattoo by Selena Maria')}"${g.w ? ` width="${g.w}" height="${g.h}"` : ''} loading="lazy"${cls}>`;

function schema() {
  const s = getSettings(), h = getHours();
  const map = { mon: 'Mo', tue: 'Tu', wed: 'We', thu: 'Th', fri: 'Fr', sat: 'Sa', sun: 'Su' };
  const hours = Object.entries(h).filter(([, v]) => v).map(([d, v]) => `${map[d]} ${v[0]}-${v[1] === '24:00' ? '23:59' : v[1]}`);
  const url = site() || undefined;
  return JSON.stringify({
    '@context': 'https://schema.org', '@type': 'TattooParlor', name: 'Selena Maria Tattoos', url,
    telephone: '+1-585-877-2984', image: url && url + '/img/og.jpg', logo: url && url + '/img/logo.png',
    priceRange: '$$', paymentAccepted: 'Cash', foundingDate: '2017',
    address: { '@type': 'PostalAddress', streetAddress: '1081 Long Pond Rd, Suite 209', addressLocality: 'Greece', addressRegion: 'NY', postalCode: '14626', addressCountry: 'US' },
    areaServed: ['Greece, NY', 'Rochester, NY'], openingHours: hours,
    sameAs: ['https://www.instagram.com/selenamariatattoos', 'https://www.facebook.com/selena.maria.681545'],
    description: s.studio_address ? 'Custom black and grey, Chicano script, fine line and neo-traditional tattoos in Greece, NY.' : undefined
  }).replace(/</g, '\\u003c');
}

// ---- pages ----
router.get('/', (req, res) => {
  const ex = upcomingExpos().slice(0, 4);
  const col = (kind, title, link, label) => {
    const next = upcomingExpos(kind).slice(0, 2), past = pastExpos(kind).slice(0, 5);
    const nextHtml = next.length ? next.map((e) => countCard(e, true)).join('') : (past.length ? `<p class="coming-soon">Next ${label} dates coming soon.</p>` : countEmpty(label));
    return `<div class="coming-col"><div class="coming-head"><h3>${title}</h3><a href="${link}">See all ›</a></div>${nextHtml}${pastList(past, 'Been there')}</div>`;
  };
  const coming = col('expo', 'Tattoo <em>expos</em>', '/expos', 'expo') + col('event', 'Pop-ups &amp; <em>events</em>', '/events#upcoming', 'event');
  const s = getSettings();
  const find = [`<li class="here"><a href="/book"><b>The studio, Greece NY</b><span>Most days</span></a></li>`]
    .concat(ex.map((e) => `<li class="soon"><a href="${e.kind === 'event' ? '/events#upcoming' : '/expos'}"><b>${esc(e.name)}</b><span>${esc(expoRange(e))}${e.city ? ' · ' + esc(e.city) : ''}</span></a></li>`))
    .concat([`<li><a href="/weddings"><b>Weddings</b><span>Your venue</span></a></li>`, `<li><a href="/events"><b>Distilleries, breweries &amp; pop-ups</b><span>Ask me</span></a></li>`]);
  send(res, render('index', {
    path: '/', title: 'Selena Maria Tattoos | Custom Tattoos in Greece & Rochester, NY',
    desc: 'Black & grey, Chicano script, fine line and neo-traditional tattoos by Selena Maria in Greece, NY. Tattooing since 2017. Request a tattoo online and pick an open time.',
    hours_short: esc(hoursShort()), find_me: find.join('\n        '), schema: schema(), studio: esc(s.studio_address), coming
  }));
});

router.get('/book', (req, res) => send(res, render('book', {
  path: '/book', title: 'Request a Tattoo | Selena Maria Tattoos, Greece NY',
  desc: 'Send your tattoo idea and reference photos, pick an open time and Selena will text you to confirm. No app, no account. Cash only, $100 minimum.'
})));

router.get('/work', (req, res) => {
  const work = db.prepare("SELECT * FROM gallery WHERE kind = 'work' ORDER BY sort, id DESC").all();
  const flash = db.prepare("SELECT * FROM gallery WHERE kind = 'flash' ORDER BY available DESC, sort, id DESC").all();
  const work_grid = work.length
    ? `<div class="gal">${work.map((g) => `<figure><button type="button" data-full="/media/${esc(g.file)}" data-cap="${esc(g.title)}">${img(g)}</button>${g.title ? `<figcaption>${esc(g.title)}</figcaption>` : ''}</figure>`).join('')}</div>`
    : `<div class="empty">Fresh work is going up soon. In the meantime, see it on <a href="https://www.instagram.com/selenamariatattoos" target="_blank" rel="noopener">Instagram</a>.</div>`;
  const flash_grid = flash.length
    ? `<div class="flash">${flash.map((g) => `<div class="flash-card${g.available ? '' : ' gone'}"><button type="button" data-full="/media/${esc(g.file)}" data-cap="${esc(g.title)}">${img(g)}</button><div class="flash-meta"><b>${esc(g.title || 'Flash')}</b><span>${g.available ? esc(g.price) : 'Claimed'}</span></div>${g.available ? `<a class="btn btn-red btn-sm" href="/book?flash=${g.id}">Book this</a>` : '<span class="btn btn-sm">Claimed</span>'}</div>`).join('')}</div>`
    : `<div class="empty">New flash drops here first. Follow along on <a href="https://www.instagram.com/selenamariatattoos" target="_blank" rel="noopener">Instagram</a> or <a href="/book">request a custom piece</a>.</div>`;
  send(res, render('work', {
    path: '/work', title: 'Tattoo Portfolio & Flash | Selena Maria Tattoos',
    desc: 'Black & grey, Chicano lettering, florals and full back pieces by Selena Maria, plus flash designs ready to book in Greece, NY.',
    work_grid, flash_grid
  }));
});

function packCards(kind) {
  return db.prepare('SELECT * FROM packages WHERE kind = ? ORDER BY sort, id').all(kind)
    .map((p) => `<div class="pack"><h3>${esc(p.name)}</h3><div class="price">${esc(p.price)}</div>${p.guests ? `<p class="pack-guests"><b>Best for</b>${esc(p.guests)}</p>` : ''}${p.detail ? `<p>${esc(p.detail)}</p>` : ''}</div>`).join('');
}
const packOptions = (kind) => db.prepare('SELECT name, price FROM packages WHERE kind = ? ORDER BY sort, id').all(kind)
  .map((p) => `<option>${esc(p.name)} (${esc(p.price)})</option>`).join('');

router.get('/weddings', (req, res) => send(res, render('weddings', {
  path: '/weddings', title: 'Wedding Tattoo Experience | Selena Maria Tattoos, Rochester NY',
  desc: 'A tattoo artist at your wedding: custom wedding flash, flat-rate packages paid by the couple, and a newlywed gift. Rochester, NY and beyond.',
  wedding_packages: packCards('wedding'), wedding_options: packOptions('wedding'),
  weddings_past: pastList(pastExpos('wedding'), 'Weddings I\'ve tattooed')
})));
router.get('/events', (req, res) => send(res, render('events', {
  path: '/events', title: 'Tattoo Events for Distilleries & Businesses | Selena Maria Tattoos',
  desc: 'Flash tattoo pop-ups and private tattoo events for distilleries, breweries and businesses in the Rochester, NY area. Guest-paid or host-paid.',
  business_packages: packCards('business'), business_options: packOptions('business'),
  host_rewards: db.prepare("SELECT * FROM packages WHERE kind = 'host' ORDER BY sort, id").all()
    .map((p) => `<li><b>${esc(p.name)}</b><span class="reward">${esc(p.price)}</span>${p.detail ? `<small>${esc(p.detail)}</small>` : ''}</li>`).join(''),
  events_upcoming: (() => { const up = upcomingExpos('event'); return up.length ? `<div class="expos">${up.map((e) => countCard(e)).join('')}</div>` : countEmpty('pop-up and event'); })(),
  events_past: pastList(pastExpos('event'), 'Events I\'ve done')
})));

router.get('/expos', (req, res) => {
  const up = upcomingExpos('expo'), past = pastExpos('expo');
  const expos_upcoming = up.length ? `<div class="expos">${up.map((e) => countCard(e)).join('')}</div>` : countEmpty('expo');
  // Past expos are listed here so people can see her track record; the booth photo always stays.
  const expos_past = (past.length ? `<ul class="past">${past.map((e) => `<li><b>${esc(e.name)}</b><span>${esc(expoRange(e))}${e.city ? ' · ' + esc(e.city) : ''}</span></li>`).join('')}</ul>` : '')
    + `<div class="booth-row single"><img src="/img/booth-2.webp" alt="Selena's expo table with the Selena Maria Tattoos tablecloth" loading="lazy"></div>`;
  send(res, render('expos', {
    path: '/expos', title: 'Tattoo Expos & Appearances | Selena Maria Tattoos',
    desc: 'Where to find Selena Maria Tattoos next: tattoo expos, conventions, pop-ups and guest spots, with live countdowns.',
    expos_upcoming, expos_past
  }));
});

// Gallery photos (public). Client reference photos are NOT here: those are dashboard-only.
router.get('/media/:file', (req, res) => {
  const f = String(req.params.file);
  if (!/^[\w-]+\.webp$/.test(f)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=604800');
  res.sendFile(path.join(DATA_DIR, 'uploads', 'gallery', f), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

router.get('/sitemap.xml', (req, res) => {
  const base = site() || `${req.protocol}://${req.get('host')}`;
  const urls = ['/', '/book', '/work', '/weddings', '/events', '/expos'];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${base}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
});
router.get('/robots.txt', (req, res) => {
  const base = site() || `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
});

// Old GlossGenius-style links people may have saved.
router.get(['/services', '/services/'], (req, res) => res.redirect(301, '/book'));
router.get(['/portfolio', '/portfolio/', '/gallery'], (req, res) => res.redirect(301, '/work'));
router.get(['/about', '/about/', '/contact', '/contact/'], (req, res) => res.redirect(301, '/#artist'));

router.render404 = (req, res) => send(res, render('404', { path: req.path, title: 'Page not found | Selena Maria Tattoos', desc: 'Selena Maria Tattoos' }), 404);
module.exports = router;
