// On the very first start, load the starter portfolio (seed/work) into the gallery so the
// site launches with her real work. After that the gallery is 100% hers to change in the
// dashboard: deleting a seeded photo never brings it back.
const fs = require('fs');
const path = require('path');
const { db, getSettings, setSetting } = require('../db');
const { savePhoto } = require('./util');

module.exports = function seed() {
  if (getSettings().seeded_work === '1') return;
  const dir = path.join(__dirname, '..', 'seed', 'work');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(path.join(dir, 'list.json'), 'utf8')); } catch (e) { return; }
  setSetting('seeded_work', '1');
  (async () => {
    let i = 0;
    for (const item of list) {
      try {
        const ph = await savePhoto(fs.readFileSync(path.join(dir, item.file)), 'gallery', 1600);
        db.prepare("INSERT INTO gallery (kind, file, w, h, title, sort) VALUES ('work', ?, ?, ?, ?, ?)").run(ph.file, ph.w, ph.h, item.title || '', i++);
      } catch (e) { console.error('seed photo failed', item.file, e.message); }
    }
    console.log(`seeded ${i} portfolio photos`);
  })();
};
