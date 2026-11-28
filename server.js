// Selena Maria Tattoos website. Built by Real Easy Sites (getrealeasysites.com).
const path = require('path');
require('./db');
require('./lib/seed')(); // first run only: loads her starter portfolio into the gallery

const express = require('express');
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Send the onrender.com address to the real domain once one is set (CANONICAL_HOST).
app.use((req, res, next) => {
  const canon = process.env.CANONICAL_HOST;
  if (canon && req.hostname && req.hostname !== canon && req.hostname.endsWith('.onrender.com') && req.method === 'GET' && req.path !== '/healthz') {
    return res.redirect(301, `https://${canon}${req.originalUrl}`);
  }
  next();
});
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.get('/healthz', (req, res) => res.send('ok'));
app.use(require('./routes/admin'));
app.use(require('./routes/line'));
app.use('/api', express.json({ limit: '30kb' }), require('./routes/public'));
const pages = require('./routes/pages');
app.use(pages);
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  setHeaders(res, file) {
    if (/\.(css|js|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  }
}));
app.use((req, res) => (req.path.startsWith('/api/') ? res.status(404).json({ error: 'Not found' }) : pages.render404(req, res)));

app.use((err, req, res, next) => {
  console.error('request failed', req.method, req.originalUrl, err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Something went wrong. Please text (585) 877-2984.' });
});
process.on('unhandledRejection', (e) => console.error('unhandled error', e));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Selena Maria Tattoos site on port ${PORT}`);
  if (!process.env.ADMIN_PASSWORD) console.log('ADMIN_PASSWORD not set: dashboard login is off');
  if (!process.env.GOOGLE_CALENDAR_ID) console.log('Google Calendar not connected yet: open times come from her hours + dashboard only');
});
