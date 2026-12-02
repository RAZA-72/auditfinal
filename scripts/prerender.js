'use strict';
/**
 * Re-renders the SEO HTML of every public page in site/ from site/assets/js/app.js
 * (so search engines see the same content the browser shows). Run after editing app.js:
 *   npm install && npm run prerender
 * Needs the dev dependency jsdom; not used on Vercel.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SITE = path.join(__dirname, '..', 'site');
const appJs = fs.readFileSync(path.join(SITE, 'assets', 'js', 'app.js'), 'utf8');
const pages = fs.readdirSync(SITE).filter((f) => f.endsWith('.html'));

(async () => {
  for (const f of pages) {
    const file = path.join(SITE, f);
    const html = fs.readFileSync(file, 'utf8');
    const name = html.match(/data-page="([^"]+)"/)[1];
    const dom = new JSDOM(html.replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g, ''), { url: `https://YOUR-DOMAIN/${f}`, runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.fetch = async (u) => ({ ok: true, status: 200, json: async () => (String(u).includes('/config') ? { price: 99, freeAudits: 1, currency: 'INR' } : { user: null }) });
    w.scrollTo = () => {};
    try { w.eval(appJs); } catch (e) { console.error(f, e.message); continue; }
    await new Promise((r) => setTimeout(r, 60));
    const doc = w.document;
    const root = doc.getElementById('root');
    if (name.startsWith('app-') || ['report', 'login', 'signup', 'checkout'].includes(name)) {
      root.innerHTML = '<noscript><p style="padding:2rem;font-family:sans-serif">JavaScript is required for this page.</p></noscript>';
    }
    // meta in sync
    const title = doc.title;
    const desc = (doc.querySelector('meta[name=description]') || {}).content || '';
    let out = html.replace(/<div id="root">[\s\S]*?<\/div><div id="pal">/, `<div id="root">${root.innerHTML}</div><div id="pal">`);
    out = out.replace(/<title>[^<]*<\/title>/, `<title>${title.replace(/&/g, '&amp;')}</title>`);
    const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    out = out.replace(/(<meta name="description" content=")[^"]*(")/, `$1${escAttr(desc)}$2`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escAttr(title)}$2`)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${escAttr(desc)}$2`)
      .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${escAttr(title)}$2`)
      .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${escAttr(desc)}$2`);
    fs.writeFileSync(file, out);
    console.log('prerendered', f);
    w.close();
  }
})();
