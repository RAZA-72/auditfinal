'use strict';
/**
 * Local development server: serves public/ and the same API as Vercel.
 *   npm install && npm run build && npm run dev   ->  http://localhost:3000
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

// Minimal .env loader (no extra dependency)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((line) => {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  });
}
// Always (re)build public/ from site/ on start, so "npm start" works without "npm run build".
try {
  if (!process.env.SITE_URL) process.env.SITE_URL = `http://localhost:${Number(process.env.PORT) || 3000}`;
  require('./scripts/build.js');
} catch (e) {
  console.error('[build] could not build public/:', e.message);
}
const handler = require('./api');

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp' };

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (pathname.startsWith('/api/') || pathname === '/api') return handler(req, res);
  let file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC)) { res.statusCode = 403; return res.end('Forbidden'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; res.setHeader('Content-Type', 'text/html'); return res.end(fs.existsSync(path.join(PUBLIC, '404.html')) ? fs.readFileSync(path.join(PUBLIC, '404.html')) : 'Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.end(data);
  });
});
const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => console.log(`Milleniance Audit running on http://localhost:${PORT}  (storage: ${require('./lib/store').driver})`));