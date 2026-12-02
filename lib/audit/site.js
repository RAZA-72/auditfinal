'use strict';
/** Step 1 of an audit: read the public website (home page, a few internal pages, robots, sitemap, TLS, links). */
const cheerio = require('cheerio');
const { safeFetch, probe, tlsInfo } = require('./fetcher');

const SOCIAL_HOSTS = {
  facebook: /(^|\.)facebook\.com$/i, instagram: /(^|\.)instagram\.com$/i, linkedin: /(^|\.)linkedin\.com$/i,
  x: /(^|\.)(twitter|x)\.com$/i, youtube: /(^|\.)(youtube\.com|youtu\.be)$/i, whatsapp: /(^|\.)(wa\.me|whatsapp\.com)$/i,
  pinterest: /(^|\.)pinterest\.[a-z.]+$/i, threads: /(^|\.)threads\.net$/i,
};

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i; i += 1; out[k] = await fn(items[k], k); }
  }));
  return out;
}

const sameSite = (a, b) => a.replace(/^www\./, '') === b.replace(/^www\./, '');

/** Everything we need from one HTML page. */
function analyzeHtml(html, pageUrl, { deep = false } = {}) {
  const $ = cheerio.load(html || '');
  const u = new URL(pageUrl);
  const meta = (sel) => ($(sel).attr('content') || '').trim();
  const headings = {};
  ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].forEach((t) => { headings[t] = $(t).length; });
  const imgs = $('img');
  let noAlt = 0; let noDim = 0; let lazy = 0;
  imgs.each((_, el) => {
    const a = $(el).attr('alt');
    if (a === undefined) noAlt += 1;
    if (!$(el).attr('width') || !$(el).attr('height')) noDim += 1;
    if (($(el).attr('loading') || '').toLowerCase() === 'lazy') lazy += 1;
  });
  const internal = new Set(); const external = new Set(); const social = {};
  let nofollowExt = 0;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) return;
    let abs;
    try { abs = new URL(href, pageUrl); } catch (_) { return; }
    if (!/^https?:$/.test(abs.protocol)) return;
    abs.hash = '';
    if (sameSite(abs.hostname, u.hostname)) internal.add(abs.href);
    else {
      external.add(abs.href);
      if (/nofollow/i.test($(el).attr('rel') || '')) nofollowExt += 1;
      Object.entries(SOCIAL_HOSTS).forEach(([k, re]) => { if (re.test(abs.hostname) && !social[k]) social[k] = abs.href; });
    }
  });
  const jsonld = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const j = JSON.parse($(el).contents().text());
      const walk = (o) => {
        if (Array.isArray(o)) return o.forEach(walk);
        if (o && typeof o === 'object') {
          if (o['@type']) [].concat(o['@type']).forEach((t) => jsonld.push(String(t)));
          if (o['@graph']) walk(o['@graph']);
        }
      };
      walk(j);
    } catch (_) { jsonld.push('INVALID_JSON'); }
  });
  const text = $('body').clone().find('script,style,noscript,svg').remove().end().text().replace(/\s+/g, ' ').trim();
  const og = {}; const tw = {};
  $('meta[property^="og:"]').each((_, el) => { og[$(el).attr('property').slice(3)] = ($(el).attr('content') || '').trim(); });
  $('meta[name^="twitter:"],meta[property^="twitter:"]').each((_, el) => {
    const k = ($(el).attr('name') || $(el).attr('property')).slice(8);
    tw[k] = ($(el).attr('content') || '').trim();
  });
  const scripts = []; const styles = [];
  $('script[src]').each((_, el) => scripts.push($(el).attr('src')));
  $('link[rel="stylesheet"][href]').each((_, el) => styles.push($(el).attr('href')));
  const isHttps = u.protocol === 'https:';
  const mixed = isHttps ? [...$('img[src^="http:"],script[src^="http:"],link[href^="http:"][rel="stylesheet"],iframe[src^="http:"],source[src^="http:"],video[src^="http:"],audio[src^="http:"]')].map((el) => $(el).attr('src') || $(el).attr('href')) : [];
  const forms = [];
  $('form').each((_, el) => {
    const action = ($(el).attr('action') || '').trim();
    let insecure = false;
    try { insecure = isHttps && action && new URL(action, pageUrl).protocol === 'http:'; } catch (_) { /* ignore */ }
    forms.push({ action: action.slice(0, 120), method: ($(el).attr('method') || 'get').toLowerCase(), inputs: $(el).find('input,select,textarea').length, password: $(el).find('input[type=password]').length > 0, insecure });
  });

  const page = {
    url: pageUrl,
    title: $('title').first().text().replace(/\s+/g, ' ').trim(),
    desc: meta('meta[name="description"]'),
    h1: $('h1').map((_, el) => $(el).text().replace(/\s+/g, ' ').trim()).get().slice(0, 5),
    headings,
    canonical: $('link[rel="canonical"]').attr('href') || '',
    robots: meta('meta[name="robots"]').toLowerCase(),
    lang: ($('html').attr('lang') || '').trim(),
    viewport: meta('meta[name="viewport"]'),
    charset: !!($('meta[charset]').length || /charset=/i.test(meta('meta[http-equiv="Content-Type"]'))),
    favicon: $('link[rel~="icon"],link[rel="shortcut icon"]').attr('href') || '',
    appleIcon: $('link[rel="apple-touch-icon"]').attr('href') || '',
    themeColor: meta('meta[name="theme-color"]'),
    images: imgs.length, imgNoAlt: noAlt, imgNoDim: noDim, imgLazy: lazy,
    words: text ? text.split(' ').length : 0,
    internalLinks: internal.size, externalLinks: external.size, nofollowExt,
    jsonld: [...new Set(jsonld)],
    og, twitter: tw,
    mixed: mixed.slice(0, 10),
    forms,
    scriptsCount: scripts.length, stylesCount: styles.length,
    iframes: $('iframe').length,
    inlineStyleCount: $('[style]').length,
    hreflang: $('link[rel="alternate"][hreflang]').length,
  };
  if (deep) {
    page.generator = meta('meta[name="generator"]');
    page.scripts = scripts.slice(0, 80);
    page.styles = styles.slice(0, 40);
    page.internalList = [...internal].slice(0, 200);
    page.externalList = [...external].slice(0, 80);
    page.social = social;
    page.textSample = text.slice(0, 2500);
    page.nav = $('nav a, header a').map((_, el) => $(el).text().replace(/\s+/g, ' ').trim()).get().filter(Boolean).slice(0, 25);
    page.buttons = $('button, a.btn, a.button, [role="button"], input[type="submit"]').map((_, el) => ($(el).text() || $(el).attr('value') || '').replace(/\s+/g, ' ').trim()).get().filter(Boolean).slice(0, 25);
    page.telLinks = $('a[href^="tel:"]').length;
    page.mailLinks = $('a[href^="mailto:"]').length;
    page.whatsapp = $('a[href*="wa.me"],a[href*="api.whatsapp.com"]').length;
    page.hasSearch = $('input[type="search"], form[role="search"]').length > 0;
    page.popups = $('[class*="popup"],[class*="modal"],[id*="popup"],[class*="newsletter"]').length;
    page.inlineScriptBytes = $('script:not([src])').text().length;
  }
  return page;
}

async function readRobots(origin) {
  try {
    const r = await safeFetch(`${origin}/robots.txt`, { timeout: 8000, maxBytes: 200 * 1024, accept: 'text/plain,*/*' });
    const body = r.status === 200 && !/<html/i.test(r.body.slice(0, 300)) ? r.body : '';
    const sitemaps = [...body.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 5);
    // Does the "*" group block everything?
    let inStar = false; let disallowAll = false;
    body.split(/\r?\n/).forEach((line) => {
      const l = line.replace(/#.*/, '').trim();
      if (/^user-agent:/i.test(l)) inStar = /^user-agent:\s*\*\s*$/i.test(l);
      else if (inStar && /^disallow:\s*\/\s*$/i.test(l)) disallowAll = true;
    });
    return { status: r.status, present: !!body, sitemaps, disallowAll, size: body.length };
  } catch (e) { return { status: 0, present: false, error: e.message, sitemaps: [] }; }
}

async function readSitemap(origin, robots) {
  const tries = [...(robots.sitemaps || []), `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`];
  for (const sm of [...new Set(tries)].slice(0, 4)) {
    try {
      const r = await safeFetch(sm, { timeout: 10000, maxBytes: 2 * 1024 * 1024, accept: 'application/xml,text/xml,*/*' });
      if (r.status !== 200 || !/<(urlset|sitemapindex)/i.test(r.body)) continue;
      let urls = [...r.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
      const isIndex = /<sitemapindex/i.test(r.body);
      let childCount = 0;
      if (isIndex && urls.length) {
        childCount = urls.length;
        const child = await safeFetch(urls[0], { timeout: 10000, maxBytes: 2 * 1024 * 1024 }).catch(() => null);
        urls = child && child.status === 200 ? [...child.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&')) : [];
      }
      return { url: sm, present: true, isIndex, childCount, count: urls.length, sample: urls.slice(0, 60) };
    } catch (_) { /* next */ }
  }
  return { present: false, count: 0, sample: [] };
}

function pickPages(home, sitemap, maxPages) {
  const base = new URL(home.url);
  const skip = /\.(pdf|jpe?g|png|gif|webp|svg|zip|rar|docx?|xlsx?|pptx?|mp4|mp3|xml|json|txt|css|js)(\?|$)|\/(wp-admin|wp-login|cart|checkout|my-account|login|logout|signin|register|feed|tag|author)\b|[?&](add-to-cart|replytocom)=/i;
  const cand = [...(home.internalList || []), ...(sitemap.sample || [])];
  const out = []; const seen = new Set([base.pathname.replace(/\/$/, '') || '/']);
  for (const c of cand) {
    let u;
    try { u = new URL(c); } catch (_) { continue; }
    if (!sameSite(u.hostname, base.hostname) || skip.test(u.pathname + u.search)) continue;
    const key = u.pathname.replace(/\/$/, '') || '/';
    if (seen.has(key)) continue;
    seen.add(key);
    u.hash = '';
    out.push(u.href);
    if (out.length >= maxPages - 1) break;
  }
  return out;
}

/** Image header -> width/height for PNG, JPEG, GIF, WebP. */
function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), type: 'png' };
    if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), type: 'gif' };
    if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const f = buf.toString('ascii', 12, 16);
      if (f === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3), type: 'webp' };
      if (f === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff, type: 'webp' };
      if (f === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1, type: 'webp' }; }
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let o = 2;
      while (o < buf.length - 9) {
        if (buf[o] !== 0xff) { o += 1; continue; }
        const mk = buf[o + 1];
        const len = buf.readUInt16BE(o + 2);
        if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { h: buf.readUInt16BE(o + 5), w: buf.readUInt16BE(o + 7), type: 'jpeg' };
        o += 2 + len;
      }
    }
  } catch (_) { /* unknown */ }
  return null;
}

async function checkOgImage(src, pageUrl) {
  if (!src) return null;
  let abs;
  try { abs = new URL(src, pageUrl).href; } catch (_) { return { url: src, status: 0, error: 'Invalid URL' }; }
  try {
    const r = await safeFetch(abs, { timeout: 9000, maxBytes: 96 * 1024, browser: true, accept: 'image/*,*/*', raw: true });
    const dim = Buffer.isBuffer(r.body) ? imageSize(r.body) : null;
    return { url: abs, status: r.status, type: r.headers['content-type'] || '', bytes: Number(r.headers['content-length']) || null, ...(dim || {}) };
  } catch (e) { return { url: abs, status: 0, error: e.message }; }
}

/**
 * Collect all public facts about the site. Runs in ~10-30 s.
 * @param {string} url normalised start URL
 * @param {number} maxPages total pages to read (home included)
 */
async function collectSite(url, maxPages) {
  const t0 = Date.now();
  const home = await safeFetch(url, { timeout: 20000, browser: true });
  if (home.status >= 400 || !home.body) {
    const err = new Error(home.status ? `The website answered with HTTP ${home.status}.` : 'The website returned an empty page.');
    err.httpStatus = home.status;
    throw err;
  }
  const finalUrl = home.url;
  const fu = new URL(finalUrl);
  const origin = fu.origin;
  const homePage = analyzeHtml(home.body, finalUrl, { deep: true });
  homePage.status = home.status;
  homePage.ms = home.ms;
  homePage.bytes = home.bytes;

  const httpVersion = `http://${fu.hostname}${fu.pathname}`;
  const [robots, tls, httpCheck, wwwCheck] = await Promise.all([
    readRobots(origin),
    fu.protocol === 'https:' ? tlsInfo(fu.hostname) : Promise.resolve({ ok: false, error: 'Site is not served over HTTPS' }),
    safeFetch(httpVersion, { method: 'GET', timeout: 9000, maxBytes: 32 * 1024, maxRedirects: 5 }).then((r) => ({ finalUrl: r.url, status: r.status, redirects: r.redirects.length, firstHop: r.redirects[0] ? r.redirects[0].status : null })).catch((e) => ({ error: e.message })),
    (async () => {
      const alt = fu.hostname.startsWith('www.') ? fu.hostname.slice(4) : `www.${fu.hostname}`;
      try { const r = await safeFetch(`${fu.protocol}//${alt}/`, { timeout: 8000, maxBytes: 32 * 1024 }); return { host: alt, finalUrl: r.url, status: r.status }; } catch (e) { return { host: alt, error: e.message }; }
    })(),
  ]);
  const sitemap = await readSitemap(origin, robots);

  const extra = pickPages(homePage, sitemap, maxPages);
  const pages = (await pool(extra, 3, async (pu) => {
    try {
      const r = await safeFetch(pu, { timeout: 12000, browser: true });
      if (!/html/i.test(r.headers['content-type'] || 'text/html')) return null;
      const p = analyzeHtml(r.body, r.url);
      p.status = r.status; p.ms = r.ms; p.bytes = r.bytes; p.requested = pu;
      return p;
    } catch (e) { return { url: pu, status: 0, error: e.message }; }
  })).filter(Boolean);

  // Link check: sample of internal + external links on the home page.
  const linkSample = [...new Set([...(homePage.internalList || []).slice(0, 20), ...(homePage.externalList || []).slice(0, 10)])]
    .filter((l) => !extra.includes(l)).slice(0, 26);
  const links = await pool(linkSample, 6, (l) => probe(l, 8000));
  pages.forEach((p) => { if (p.status) links.push({ url: p.requested || p.url, status: p.status }); });

  const ogImage = await checkOgImage(homePage.og.image || homePage.twitter.image, finalUrl);
  delete homePage.internalList;
  const tech = require('./tech').detect({ headers: home.headers, home: homePage, cookies: home.headers['set-cookie-list'] || [] }, home.body);

  return {
    input: url,
    finalUrl,
    origin,
    host: fu.hostname,
    https: fu.protocol === 'https:',
    status: home.status,
    ms: home.ms,
    bytes: home.bytes,
    redirects: home.redirects,
    headers: home.headers,
    cookies: home.headers['set-cookie-list'] || [],
    tls,
    httpCheck,
    wwwCheck,
    robots,
    sitemap: { ...sitemap, sample: (sitemap.sample || []).slice(0, 10) },
    home: homePage,
    pages,
    links: links.filter((l) => l && (l.status === 0 || l.status >= 400)).slice(0, 30),
    linksChecked: links.length,
    ogImage,
    tech,
    collectMs: Date.now() - t0,
  };
}

module.exports = { collectSite, analyzeHtml, imageSize };
