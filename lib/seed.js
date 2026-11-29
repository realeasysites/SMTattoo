// Loads the starter portfolio (seed/work) into the gallery. Each photo is loaded once, ever:
// photos added to seed/work later (new work Kivvy sends over) go in at the top of her
// portfolio, and anything she deletes in the dashboard never comes back.
const fs = require('fs');
const path = require('path');
const { db, getSettings, setSetting } = require('../db');
const { savePhoto } = require('./util');

module.exports = function seed() {
  const dir = path.join(__dirname, '..', 'seed', 'work');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(path.join(dir, 'list.json'), 'utf8')); } catch (e) { return; }
  const s = getSettings();
  let done;
  try { done = JSON.parse(s.seeded_work_files || 'null'); } catch (e) { done = null; }
  // Databases seeded before per-photo tracking already have the original 13 (01.jpg to 13.jpg).
  if (!Array.isArray(done)) done = s.seeded_work === '1' ? list.map((i) => i.file).filter((f) => /^\d\d\.jpg$/.test(f)) : [];
  const fresh = done.length === 0;
  const todo = list.filter((i) => !done.includes(i.file));
  setSetting('seeded_work', '1');
  setSetting('seeded_work_files', JSON.stringify(done.concat(todo.map((i) => i.file))));
  if (!todo.length) return;
  (async () => {
    // New photos go above everything already there; a fresh gallery keeps list order.
    let sort = fresh ? 0 : (db.prepare("SELECT COALESCE(MIN(sort),0) m FROM gallery WHERE kind = 'work'").get().m || 0) - todo.length;
    let n = 0;
    for (const item of todo) {
      try {
        const ph = await savePhoto(fs.readFileSync(path.join(dir, item.file)), 'gallery', 1600);
        db.prepare("INSERT INTO gallery (kind, file, w, h, title, sort) VALUES ('work', ?, ?, ?, ?, ?)").run(ph.file, ph.w, ph.h, item.title || '', sort++);
        n++;
      } catch (e) { console.error('seed photo failed', item.file, e.message); }
    }
    console.log(`added ${n} portfolio photos`);
  })();
};
