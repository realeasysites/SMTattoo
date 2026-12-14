// SQLite for Selena Maria Tattoos: booking requests (tattoo projects), event inquiries,
// gallery (portfolio + flash), expos, schedule (hours, blocked days, location days),
// services and packages. Everything she might want to change lives here, not in the code.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads', 'gallery'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'uploads', 'refs'), { recursive: true });

const db = new Database(path.join(DATA_DIR, 'smtattoo.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'small',     -- small | big | special
  price TEXT NOT NULL DEFAULT 'Quoted',       -- shown as written, e.g. "$150+"
  minutes INTEGER NOT NULL DEFAULT 60,        -- how long to hold on the calendar
  blurb TEXT NOT NULL DEFAULT '',
  bookable INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                         -- wedding | business
  name TEXT NOT NULL,
  price TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT NOT NULL DEFAULT 'web',         -- web | staff
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  phone TEXT,
  email TEXT,
  service_id INTEGER,
  service_name TEXT,
  minutes INTEGER NOT NULL DEFAULT 60,
  flash_id INTEGER,
  placement TEXT,
  size TEXT,
  color TEXT,
  idea TEXT,
  pref_date TEXT,                             -- YYYY-MM-DD the client picked
  pref_time TEXT,                             -- HH:MM the client picked
  alt_times TEXT,                             -- free text: other times that work
  appt_start TEXT,                            -- confirmed local start YYYY-MM-DDTHH:MM
  location TEXT,
  gcal_event_id TEXT,
  stage TEXT NOT NULL DEFAULT 'requested',    -- requested | design | approved | scheduled | completed | healing | done | denied | cancelled
  completed_at TEXT,
  followed_up_at TEXT,
  notes TEXT NOT NULL DEFAULT ''              -- private studio notes
);
CREATE INDEX IF NOT EXISTS idx_projects_stage ON projects(stage);
CREATE TABLE IF NOT EXISTS project_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'ref',           -- ref (from client) | progress | done
  file TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL,                         -- wedding | business
  name TEXT NOT NULL,
  business TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  event_date TEXT,
  venue TEXT,
  hours TEXT,
  guests TEXT,
  pay_mode TEXT,                              -- business: guest-paid | host-paid | not sure
  package TEXT,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'new',         -- new | talking | booked | done | not a fit
  notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS gallery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'work',          -- work | flash
  file TEXT NOT NULL,
  w INTEGER, h INTEGER,
  title TEXT NOT NULL DEFAULT '',
  price TEXT NOT NULL DEFAULT '',             -- flash only
  available INTEGER NOT NULL DEFAULT 1,       -- flash: still up for grabs
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS expos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  end_date TEXT,
  link TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS days (
  date TEXT PRIMARY KEY,                      -- YYYY-MM-DD
  closed INTEGER NOT NULL DEFAULT 0,          -- 1 = no bookings that day
  location TEXT NOT NULL DEFAULT '',          -- '' = the studio
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS checklists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS checklist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES checklists(id) ON DELETE CASCADE,
  section TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
`);

// ---------- settings ----------
const DEFAULT_HOURS = { sun: null, mon: ['11:00', '15:00'], tue: ['11:00', '15:00'], wed: ['11:00', '24:00'], thu: ['11:00', '24:00'], fri: ['11:00', '24:00'], sat: ['11:00', '24:00'] };
function getSettingsRaw(key) { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key); return r ? r.value : null; }
const DEFAULTS = {
  hours: JSON.stringify(DEFAULT_HOURS),
  studio_name: 'The studio',
  studio_address: '1081 Long Pond Rd, Suite 209, Greece, NY 14626',
  booking_open: '1',
  closed_message: 'Books are closed for a bit. Text me and I\'ll let you know when they open.',
  announcement: '',
  lead_days: '2',            // earliest bookable day = today + this
  max_days: '90',            // how far out clients can pick
  slot_step: '60',
  confirm_text: 'Hi {first}! You\'re booked with Selena Maria Tattoos on {when} at {where}. Cash only, $100 shop minimum. Cancellations within 24 hrs or no-shows are charged 35%. Reply here with any questions. - Selena',
  aftercare_text: 'Thank you for getting tattooed with me! Aftercare: leave the wrap on for the time we talked about, wash gently with unscented soap and lukewarm water, pat dry, and use a thin layer of unscented lotion 2-3x a day. No soaking, pools or sun for 2 weeks, and don\'t pick or scratch. Questions? Text me. - Selena',
  followup_text: 'Hi {first}! It\'s been about 4 weeks since your tattoo. How\'s it healing? I\'d love a photo of it healed. And whenever you\'re ready for the next one, you can book at {site}/book - Selena',
  staff_label: 'Studio manager',
  line_open: '0',
  line_event: '',
  line_turn_text: 'Hi {first}! It\'s your turn to get tattooed. Come on over to the booth. - Selena',
  // Every-other-week hours (her daughter's school schedule). A day listed here swaps to these hours
  // on "other" weeks. alt_anchor is the Monday of any week that runs the other-week hours.
  hours_alt: JSON.stringify({ thu: ['11:00', '15:00'], sat: ['11:00', '15:00'] }),
  alt_anchor: '2026-11-30'
};
function getSettings() {
  const out = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}
function getHours() {
  try { return { ...DEFAULT_HOURS, ...JSON.parse(getSettings().hours) }; } catch (e) { return DEFAULT_HOURS; }
}
function getAltHours() {
  try { const o = JSON.parse(getSettings().hours_alt) || {}; return o; } catch (e) { return {}; }
}
// Is this date in an "other" week? Weeks run Monday to Sunday.
function isAltWeek(date) {
  const monday = (d) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t; };
  const a = getSettings().alt_anchor;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a || '')) return false;
  const weeks = Math.round((monday(date) - monday(a)) / (7 * 864e5));
  return ((weeks % 2) + 2) % 2 === 0;
}
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// The hours that actually apply on one date: null = closed.
function hoursOn(date) {
  const day = WD[new Date(date + 'T12:00:00Z').getUTCDay()];
  const alt = getAltHours();
  if (day in alt && isAltWeek(date)) return alt[day];
  return getHours()[day];
}

// ---------- first-run content (from her GlossGenius menu + her own proposal) ----------
if (!db.prepare('SELECT COUNT(*) n FROM services').get().n) {
  const s = db.prepare('INSERT INTO services (name, category, price, minutes, blurb, bookable, sort) VALUES (?,?,?,?,?,?,?)');
  const rows = [
    ['Fine line tattoo', 'small', '$150+', 60, 'Any fine line piece. Priced by size and detail. Fine lines need good aftercare to heal clean.'],
    ['Palm sized or smaller, with shading', 'small', '$150+', 75, 'Up to palm size, shaded or colored.'],
    ['Fingers', 'small', '$100+', 75, 'Sensitive spot. Priced by size and detail.'],
    ['Filler', 'small', 'Quoted', 60, 'Small fill-ins between pieces: shading, clouds, rays, patterns.'],
    ['Matching tattoos', 'small', '$150+ each', 120, 'You and one or more people. Tell me how many and the occasion.'],
    ['Hand tattoo', 'big', 'Quoted', 180, 'Touch-up included within 1 year if it needs one.'],
    ['Arm (quarter sleeve)', 'big', '$400+', 215, 'About a quarter of the arm: outer or inner bicep, tricep or forearm.'],
    ['Upper leg (thigh)', 'big', 'Quoted', 255, 'Priced by size and detail.'],
    ['Lower leg (shin / calf)', 'big', 'Quoted', 195, 'Priced by size and detail.'],
    ['Whole foot', 'big', 'Quoted', 120, 'The whole top or sides of the foot.'],
    ['Back', 'big', 'Quoted', 150, 'Priced by size and detail.'],
    ['Rib cage (whole side)', 'big', 'Quoted', 240, 'Price is for a whole-rib piece.'],
    ['Sternum', 'big', 'Quoted', 270, 'Sensitive spot. Priced by size and detail.'],
    ['Neck (whole side)', 'big', 'Quoted', 150, 'Takes steady breathing.'],
    ['Throat', 'big', 'Quoted', 240, 'Takes steady breathing.'],
    ['Face tattoo', 'big', '$100+', 100, 'Only if you already have at least a sleeve.'],
    ['Portrait', 'big', 'Quoted', 300, 'Consult first. Clear reference photos are a must.'],
    ['TAP OUT (full day)', 'big', '$1,000+', 480, 'Open to close. Tell me the style and black & grey or color.'],
    ['Cover up', 'special', 'Quoted', 30, 'Consult first so I can see how dark and deep the old one is.'],
    ['Chit chat consult', 'special', 'Free', 30, 'In person. We brainstorm your design together.'],
    ['I don\'t know what to book', 'special', 'Quoted', 120, 'No problem. Tell me your idea and I\'ll pick the right appointment and price for you.']
  ];
  db.transaction(() => rows.forEach((r, i) => s.run(r[0], r[1], r[2], r[3], r[4], 1, i)))();
}
// ---------- upgrades for databases made before a change ----------
const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
if (!cols('packages').includes('guests')) db.exec("ALTER TABLE packages ADD COLUMN guests TEXT NOT NULL DEFAULT ''");
if (!cols('expos').includes('kind')) db.exec("ALTER TABLE expos ADD COLUMN kind TEXT NOT NULL DEFAULT 'expo'"); // expo | event
db.prepare("UPDATE services SET name = ?, blurb = ? WHERE name = 'Not sure what to book'").run("I don't know what to book", "No problem. Tell me your idea and I'll pick the right appointment and price for you.");

if (!db.prepare('SELECT COUNT(*) n FROM packages').get().n) {
  const p = db.prepare('INSERT INTO packages (kind, name, price, detail, sort, guests) VALUES (?,?,?,?,?,?)');
  const rows = [
    ['wedding', '3 hours', '$1,350', 'Great for an intimate wedding or a cocktail hour.'],
    ['wedding', '4 hours', '$1,800', 'The sweet spot for most receptions.'],
    ['wedding', '5 hours', '$2,250', 'Room for a bigger crowd.'],
    ['wedding', '6 hours', '$2,650', 'Tattooing from cocktail hour to last dance.'],
    ['wedding', 'Larger custom weddings', '$3,000 to $3,500+', 'Bigger guest lists, longer days or more than one artist.'],
    ['business', 'Community flash pop-up', '$0 to $150 host fee', 'Guests buy their own tattoos. Flash generally starts at $100.', 'Open to the public · any size crowd'],
    ['business', 'Private business event', '$500 to $750 event fee', 'You host, guests pay for their own tattoos.', 'About 15 to 75 guests'],
    ['business', 'Corporate / private hosted event', '$1,500 to $3,000+', 'Your business covers the tattoos we agree on.', 'Covers about 10 to 20 tattoos']
  ];
  db.transaction(() => rows.forEach((r, i) => p.run(r[0], r[1], r[2], r[3], i, r[4] || '')))();
}
// Headcount guides for databases seeded before headcounts existed (only fills blanks).
const fillGuests = db.prepare("UPDATE packages SET guests = ? WHERE kind = 'business' AND name = ? AND guests = ''");
[['Community flash pop-up', 'Open to the public · any size crowd'], ['Private business event', 'About 15 to 75 guests'], ['Corporate / private hosted event', 'Covers about 10 to 20 tattoos']].forEach(([n, g]) => fillGuests.run(g, n));
// Repeat-host rewards (from her proposal), editable in the dashboard as "Host reward" packages.
if (!db.prepare("SELECT COUNT(*) n FROM packages WHERE kind = 'host'").get().n) {
  const h = db.prepare("INSERT INTO packages (kind, name, price, detail, sort) VALUES ('host', ?, ?, ?, ?)");
  [['1st event', '$50 tattoo credit', 'After your first completed event.'],
   ['3rd event', '$75 credit or framed artwork', 'Your pick.'],
   ['5th event', 'VIP host + $100 credit', 'VIP host status and a special credit.'],
   ['Every repeat host', 'First pick of dates', 'Priority booking for future event dates.']].forEach((r, i) => h.run(r[0], r[1], r[2], i));
}

db.exec(`
CREATE TABLE IF NOT EXISTS walkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  token TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  design TEXT NOT NULL DEFAULT '',        -- what they picked, in words
  file TEXT,                              -- photo of the flash they picked (private)
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting | called | done | left
  pos REAL NOT NULL,                      -- order in line (skip = move to the bottom)
  called_at TEXT,
  skips INTEGER NOT NULL DEFAULT 0
);
`);
if (!cols('checklist_items').includes('restock')) db.exec('ALTER TABLE checklist_items ADD COLUMN restock INTEGER NOT NULL DEFAULT 0');

// Her two printed forms, loaded once (word for word). After that the lists are hers to edit.
const SHOP = [
  ['Supplies', ['Saniderm', 'Saran Wrap', 'Tape', 'Bottle bags', 'Gloves', 'Grip tape', 'Small ink cups', 'Medium ink cups', 'Large ink cups', 'Razors', 'Vaseline', 'Bibs', 'Barrier film', 'Bounty paper towels', 'Thermal paper', 'Stencil paper', 'Alcohol', 'Bactine', 'Distilled water', 'CaviWipes', 'Black ink', 'Grey wash ink set', 'White ink', 'Color ink (which colors?)', 'Lint roller', 'Stencil stuff']],
  ['Needles · RLT', ['3 RLT', '5 RLT', '9 RLT', '14 RLT', '18 RLT']],
  ['Needles · MAG', ['7 MAG', '13 MAG']],
  ['Needles · RS', ['7 RS', '14 RS']],
  ['Advertising', ['Business cards', 'Stickers', 'Update photos (portfolio)']]
];
const TRAVEL = [
  ['Grab from the shop', ['Tattoo machine', 'Stencil printer', 'Any extra needles']],
  ['Big furniture (not in Husky)', ['Dolly', 'Wagon', 'Folding chairs', 'Folding table', 'Massage table', 'Rolling chair', 'Poster', '"Candy" machine']],
  ['Advertising bin', ['Banner', 'Business cards', 'Business card holder', 'Candelabras', 'Tattoo tray', 'Menu', 'Portfolio', 'Flash binder', 'End table raven stuff', 'Easel', 'Candy machine balls', 'Light', 'Background stand', 'Background drop', 'Paper towel / Saran Wrap holder']],
  ['Tier 1A · Tools & essentials', ['Tattoo machines', 'Box cutter', 'Scissors', 'Screwdrivers', 'Ziplock bagged hardware for furniture', 'Zip ties', 'Tape', 'Power strip', 'Headlamp', 'Ibuprofen', 'Hair ties', 'Nipple pasties', 'Saniderm', 'Saran Wrap']],
  ['Tier 1B · Stencil stuff', ['Stencil printer', 'Thermal paper', 'Stencil paper', 'Extra lights', 'Extension cord', 'Lint roller']],
  ['Tier 2 · Tattoo setup', ['Gloves', 'Bottle bags', 'Grip tape', 'Small ink caps', 'Large ink caps', 'Popsicle sticks', 'Razors', 'Vaseline packets']],
  ['Tier 3 · Stencil & station', ['Barrier film', 'Bibs', 'Bounty', 'Needle holder', 'Needles']],
  ['Tier 4 · Liquids & extras', ['Armrest', 'Pillow', 'Alcohol', 'Bactine', 'Distilled water', 'Sharps container', 'Garbage bags', 'CaviWipes', 'Black ink', 'White ink', 'Red ink', 'Color ink set', 'Stencil stuff', 'Magnetic light', 'Square banner']],
  ['Needle sizes · RLT', ['3 RLT', '5 RLT', '9 RLT', '14 RLT', '18 RLT']],
  ['Needle sizes · MAG', ['7 MAG', '13 MAG']],
  ['Needle sizes · RS', ['7 RS', '14 RS']],
  ['Personal items', ['Gum', 'Deodorant', 'Dry shampoo', 'Perfume']]
];
if (getSettingsRaw('seeded_lists') !== '1') {
  const findOrMake = (names, name, sort) => {
    for (const n of names) { const r = db.prepare('SELECT * FROM checklists WHERE name = ?').get(n); if (r) { db.prepare('UPDATE checklists SET name = ?, sort = ? WHERE id = ?').run(name, sort, r.id); return r.id; } }
    return db.prepare('INSERT INTO checklists (name, sort) VALUES (?, ?)').run(name, sort).lastInsertRowid;
  };
  db.transaction(() => {
    for (const [names, name, sort, data] of [[['Travel / expo kit', 'Travel packing checklist'], 'Travel packing checklist', 0, TRAVEL], [['In-shop', 'Shop inventory list'], 'Shop inventory list', 1, SHOP]]) {
      const id = findOrMake(names, name, sort);
      if (db.prepare('SELECT COUNT(*) n FROM checklist_items WHERE list_id = ?').get(id).n) continue; // never overwrite her edits
      const ins = db.prepare('INSERT INTO checklist_items (list_id, section, text, sort) VALUES (?, ?, ?, ?)');
      let k = 0;
      for (const [section, items] of data) for (const t of items) ins.run(id, section, t, ++k);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded_lists', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  })();
}

// ---------- her track record: past expos, events and weddings (loaded once; hers to edit after) ----------
// Short days / different hours on one date (e.g. a half day). '' = use the weekly hours.
if (!cols('days').includes('open_time')) { db.exec("ALTER TABLE days ADD COLUMN open_time TEXT NOT NULL DEFAULT ''"); db.exec("ALTER TABLE days ADD COLUMN close_time TEXT NOT NULL DEFAULT ''"); }
if (!cols('expos').includes('when_label')) db.exec("ALTER TABLE expos ADD COLUMN when_label TEXT NOT NULL DEFAULT ''"); // e.g. "2021" when the exact dates aren't known
if (getSettingsRaw('seeded_history') !== '1') {
  const ins = db.prepare('INSERT INTO expos (kind, name, city, start_date, end_date, when_label) VALUES (?,?,?,?,?,?)');
  const has = db.prepare('SELECT 1 FROM expos WHERE kind = ? AND name = ? AND substr(start_date,1,4) = ?');
  const rows = [
    ['expo', 'Atlantic City Tattoo Expo', 'Atlantic City, NJ', '2020-06-30', null, '2020'],
    ['expo', 'Atlantic City Tattoo Expo', 'Atlantic City, NJ', '2021-06-30', null, '2021'],
    ['expo', 'Saratoga Tattoo Expo', 'Saratoga Springs, NY', '2023-04-14', '2023-04-16', ''],
    ['expo', 'Flower City Winter Tattoo Expo', 'Rochester, NY', '2024-11-15', null, '2024'],
    ['expo', 'Flower City Summer Expo', 'Rochester, NY', '2025-07-18', '2025-07-20', ''],
    ['expo', 'Saratoga Tattoo Expo', 'Saratoga Springs, NY', '2026-04-24', '2026-04-26', ''],
    ['expo', 'Villain Arts Syracuse Tattoo Expo', 'Syracuse, NY', '2026-09-18', '2026-09-20', ''],
    ['expo', 'Flower City Winter Tattoo Expo', 'Rochester, NY', '2026-11-20', '2026-11-22', ''],
  ];
  rows.push(
    ['event', 'Branca Midtown · Galentine\'s Day', 'Tower280, Rochester, NY', '2024-02-13', null, 'Feb 2024'],
    ['event', 'Branca Midtown · "A Tiny Bit Older"', 'Tower280, Rochester, NY', '2025-06-30', null, '2025'],
    ['event', 'Black Sheep Distillery · Christmas Party', 'Prattsburgh, NY', '2025-12-15', null, 'Dec 2025'],
    ['event', 'Black Sheep Distillery · Valentine\'s Day', 'Prattsburgh, NY', '2026-02-14', null, 'Feb 2026'],
    ['event', 'Black Sheep Distillery · Friendsgiving', 'Prattsburgh, NY', '2026-11-15', null, 'Nov 2026'],
    ['wedding', 'Wren\'s Roost', 'Naples, NY', '2024-06-30', null, '2024'],
    ['wedding', 'Cobblestone Wedding Barn', 'Scottsville, NY', '2025-06-30', null, '2025']
  );
  db.transaction(() => {
    for (const r of rows) if (!has.get(r[0], r[1], r[3].slice(0, 4))) ins.run(...r);
    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded_history', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  })();
}

module.exports = { db, DATA_DIR, getSettings, setSetting, getHours, getAltHours, isAltWeek, hoursOn, DEFAULT_HOURS };
