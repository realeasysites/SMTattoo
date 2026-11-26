// Small shared helpers: cleaning input, codes, phone formatting, photo saving.
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const multer = require('multer');
const { DATA_DIR } = require('../db');

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function newCode(prefix) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.randomBytes(4)) s += abc[b % abc.length];
  return prefix + '-' + s;
}
function phoneDigits(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d;
}
const fmtPhone = (p) => { const d = phoneDigits(p); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Photos arrive in memory (max 15 MB each), get turned upright, shrunk and saved as WebP.
// Phone HEIC files work when the server's image library supports them; otherwise the client gets a clear message.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 6, fields: 40 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype))
});
async function savePhoto(buf, folder, maxSide = 1800) {
  const name = crypto.randomBytes(9).toString('base64url') + '.webp';
  const dir = path.join(DATA_DIR, 'uploads', folder);
  fs.mkdirSync(dir, { recursive: true });
  const info = await sharp(buf, { failOn: 'none' }).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(dir, name));
  return { file: name, w: info.width, h: info.height };
}
function removePhoto(folder, file) {
  if (!file || file.includes('/') || file.includes('..')) return;
  fs.rm(path.join(DATA_DIR, 'uploads', folder, file), { force: true }, () => {});
}

module.exports = { clean, newCode, phoneDigits, fmtPhone, isDate, isTime, esc, upload, savePhoto, removePhoto };
