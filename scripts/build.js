'use strict';
/**
 * Vercel build step: copies site/ to public/, puts the real domain into canonical links,
 * Open Graph tags, sitemap.xml and robots.txt, and adds a version to app.js/style.css URLs.
 * Domain = SITE_URL, else the Vercel production domain.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, '..', 'site');
const OUT = path.join(__dirname, '..', 'public');
const origin = (process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000')).replace(/\/+$/, '');
const ver = (f) => crypto.createHash('md5').update(fs.readFileSync(path.join(SRC, f))).digest('hex').slice(0, 8);
const vJs = ver('assets/js/app.js');
const vCss = ver('assets/css/style.css');

fs.rmSync(OUT, { recursive: true, force: true });
const copy = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name); const b = path.join(to, e.name);
    if (e.isDirectory()) { copy(a, b); continue; }
    if (/\.(html|xml|txt)$/.test(e.name)) {
      let s = fs.readFileSync(a, 'utf8').split('https://YOUR-DOMAIN').join(origin);
      if (e.name.endsWith('.html')) s = s.replace('assets/js/app.js"', `assets/js/app.js?v=${vJs}"`).replace('assets/css/style.css"', `assets/css/style.css?v=${vCss}"`);
      fs.writeFileSync(b, s);
    } else fs.copyFileSync(a, b);
  }
};
copy(SRC, OUT);
console.log(`Built public/ for ${origin} (app.js v${vJs})`);
