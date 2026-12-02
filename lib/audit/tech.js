'use strict';
/** Technology fingerprinting + "is it out of date?" using npm registry and endoflife.date (both free, no key). */

const SIGNATURES = [
  ['WordPress', 'CMS', { html: [/wp-content\//i, /wp-includes\//i], gen: /WordPress/i }],
  ['WooCommerce', 'E-commerce', { html: [/woocommerce/i] }],
  ['Shopify', 'E-commerce', { html: [/cdn\.shopify\.com/i], headers: { 'x-shopify-stage': /./ } }],
  ['Magento', 'E-commerce', { html: [/Magento_|mage\/cookies/i] }],
  ['OpenCart', 'E-commerce', { html: [/catalog\/view\/theme/i] }],
  ['PrestaShop', 'E-commerce', { html: [/prestashop/i], gen: /PrestaShop/i }],
  ['Wix', 'Website builder', { html: [/static\.wixstatic\.com/i, /wix-code/i] }],
  ['Squarespace', 'Website builder', { html: [/static1\.squarespace\.com/i] }],
  ['Webflow', 'Website builder', { html: [/webflow\.(com|io)/i], gen: /Webflow/i }],
  ['Drupal', 'CMS', { html: [/\/sites\/(default|all)\/(files|themes|modules)/i, /drupal-settings-json/i], gen: /Drupal/i }],
  ['Joomla', 'CMS', { html: [/\/media\/jui\//i, /\/components\/com_/i], gen: /Joomla/i }],
  ['Ghost', 'CMS', { gen: /Ghost/i }],
  ['Blogger', 'CMS', { html: [/blogger\.com\/static/i] }],
  ['Elementor', 'Page builder', { html: [/elementor/i] }],
  ['Divi', 'Page builder', { html: [/et_pb_|\/Divi\//i] }],
  ['Next.js', 'JavaScript framework', { html: [/\/_next\/static/i, /__NEXT_DATA__/] }],
  ['Nuxt', 'JavaScript framework', { html: [/__NUXT__|\/_nuxt\//] }],
  ['React', 'JavaScript library', { html: [/data-reactroot|react-dom(\.production)?(\.min)?\.js|__NEXT_DATA__/i] }],
  ['Vue.js', 'JavaScript framework', { html: [/data-v-[0-9a-f]{8}|vue(\.runtime)?(\.global)?(\.prod)?(\.min)?\.js/i] }],
  ['Angular', 'JavaScript framework', { html: [/ng-version=/i] }],
  ['Svelte', 'JavaScript framework', { html: [/class="[^"]*svelte-[a-z0-9]{5,}/i] }],
  ['Gatsby', 'Static site generator', { html: [/___gatsby/i] }],
  ['jQuery', 'JavaScript library', { html: [/jquery(\.min)?\.js|jquery[-.@/]\d/i] }],
  ['Bootstrap', 'UI framework', { html: [/bootstrap(\.bundle)?(\.min)?\.(css|js)/i] }],
  ['Tailwind CSS', 'UI framework', { html: [/tailwind/i] }],
  ['Font Awesome', 'Icons', { html: [/font-?awesome|fontawesome/i] }],
  ['Google Fonts', 'Fonts', { html: [/fonts\.googleapis\.com/i] }],
  ['Nginx', 'Web server', { headers: { server: /nginx/i } }],
  ['Apache', 'Web server', { headers: { server: /apache/i } }],
  ['LiteSpeed', 'Web server', { headers: { server: /litespeed/i } }],
  ['Microsoft IIS', 'Web server', { headers: { server: /iis/i } }],
  ['OpenResty', 'Web server', { headers: { server: /openresty/i } }],
  ['PHP', 'Language', { headers: { 'x-powered-by': /php/i }, html: [/\.php(\?|")/i] }],
  ['ASP.NET', 'Framework', { headers: { 'x-powered-by': /asp\.net/i, 'x-aspnet-version': /./ } }],
  ['Express', 'Framework', { headers: { 'x-powered-by': /express/i } }],
  ['Laravel', 'Framework', { headers: { 'set-cookie': /laravel_session/i } }],
  ['CodeIgniter', 'Framework', { headers: { 'set-cookie': /ci_session/i } }],
  ['Cloudflare', 'CDN', { headers: { server: /cloudflare/i, 'cf-ray': /./ } }],
  ['Vercel', 'Hosting', { headers: { server: /vercel/i, 'x-vercel-id': /./ } }],
  ['Netlify', 'Hosting', { headers: { server: /netlify/i, 'x-nf-request-id': /./ } }],
  ['Amazon CloudFront', 'CDN', { headers: { via: /cloudfront/i, 'x-amz-cf-id': /./ } }],
  ['Fastly', 'CDN', { headers: { 'x-fastly-request-id': /./ } }],
  ['Akamai', 'CDN', { headers: { 'x-akamai-transformed': /./, server: /akamai/i } }],
  ['Hostinger', 'Hosting', { headers: { platform: /hostinger/i, server: /hostinger/i } }],
  ['Google Analytics 4', 'Analytics', { html: [/gtag\/js\?id=G-|googletagmanager\.com\/gtag\/js/i] }],
  ['Universal Analytics (retired)', 'Analytics', { html: [/google-analytics\.com\/analytics\.js|['"]UA-\d{4,}-\d+['"]/i] }],
  ['Google Tag Manager', 'Tag manager', { html: [/googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/] }],
  ['Meta Pixel', 'Marketing', { html: [/connect\.facebook\.net\/[^/]+\/fbevents\.js/i] }],
  ['Microsoft Clarity', 'Analytics', { html: [/clarity\.ms\/tag/i] }],
  ['Hotjar', 'Analytics', { html: [/static\.hotjar\.com/i] }],
  ['HubSpot', 'Marketing', { html: [/js\.hs-scripts\.com|hs-analytics/i] }],
  ['Razorpay', 'Payments', { html: [/checkout\.razorpay\.com/i] }],
  ['Google reCAPTCHA', 'Security', { html: [/google\.com\/recaptcha|gstatic\.com\/recaptcha/i] }],
  ['Cloudflare Turnstile', 'Security', { html: [/challenges\.cloudflare\.com\/turnstile/i] }],
  ['Tawk.to', 'Live chat', { html: [/embed\.tawk\.to/i] }],
  ['WhatsApp chat', 'Live chat', { html: [/wa\.me\/|api\.whatsapp\.com\/send/i] }],
];

const V = '(\\d+\\.\\d+(?:\\.\\d+)?)';
const NPM = { jquery: 'jquery', bootstrap: 'bootstrap', 'font-awesome': '@fortawesome/fontawesome-free', react: 'react', vue: 'vue', angular: '@angular/core', 'jquery-ui': 'jquery-ui', lodash: 'lodash', moment: 'moment' };
const EOL = { php: 'php', nginx: 'nginx', wordpress: 'wordpress', apache: 'apache-http-server', jquery: 'jquery', bootstrap: 'bootstrap', angular: 'angular', vue: 'vue', react: 'react', drupal: 'drupal', iis: 'iis' };
const LABEL = { php: 'PHP', nginx: 'Nginx', apache: 'Apache', wordpress: 'WordPress', jquery: 'jQuery', bootstrap: 'Bootstrap', 'font-awesome': 'Font Awesome', react: 'React', vue: 'Vue.js', angular: 'Angular', 'jquery-ui': 'jQuery UI', lodash: 'Lodash', moment: 'Moment.js', drupal: 'Drupal', iis: 'Microsoft IIS' };

/** Known-vulnerable version ranges for very common front-end libraries (public CVEs). */
const VULN = [
  { lib: 'jquery', below: '3.5.0', cve: 'CVE-2020-11022 / CVE-2020-11023 (XSS in htmlPrefilter)' },
  { lib: 'jquery', below: '3.4.0', cve: 'CVE-2019-11358 (prototype pollution)' },
  { lib: 'jquery-ui', below: '1.13.2', cve: 'CVE-2022-31160 / CVE-2021-41184 (XSS)' },
  { lib: 'bootstrap', below: '3.4.1', cve: 'CVE-2019-8331 (XSS in tooltip/popover)' },
  { lib: 'bootstrap', below: '4.3.1', min: '4.0.0', cve: 'CVE-2019-8331 (XSS in tooltip/popover)' },
  { lib: 'lodash', below: '4.17.21', cve: 'CVE-2021-23337 (command injection)' },
  { lib: 'moment', below: '2.29.4', cve: 'CVE-2022-31129 (ReDoS)' },
  { lib: 'angular', below: '1.8.0', min: '1.0.0', cve: 'AngularJS 1.x is end-of-life with known XSS issues' },
];

const cmp = (a, b) => {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
};

function detect(site, html = '') {
  const h = site.headers || {};
  const home = site.home || {};
  const assetText = [...(home.scripts || []), ...(home.styles || [])].join(' ');
  const blob = `${assetText} ${home.generator || ''} ${home.jsonld?.join(' ') || ''}`;
  const htmlSignals = `${assetText} ${(home.textSample || '').slice(0, 300)}`;
  const cookieStr = (site.cookies || []).join('; ');
  const found = [];
  SIGNATURES.forEach(([name, category, sig]) => {
    let hit = false;
    if (sig.headers) {
      Object.entries(sig.headers).forEach(([k, re]) => {
        const v = k === 'set-cookie' ? cookieStr : h[k];
        if (v && re.test(String(v))) hit = true;
      });
    }
    if (!hit && sig.gen && home.generator && sig.gen.test(home.generator)) hit = true;
    if (!hit && sig.html) hit = sig.html.some((re) => re.test(blob) || re.test(htmlSignals) || re.test(html));
    if (hit) found.push({ name, category });
  });

  // Versions
  const versions = {};
  const set = (k, v) => { if (v && !versions[k]) versions[k] = v; };
  set('nginx', (new RegExp(`nginx/${V}`, 'i').exec(h.server || '') || [])[1]);
  set('apache', (new RegExp(`apache/${V}`, 'i').exec(h.server || '') || [])[1]);
  set('iis', (new RegExp(`iis/${V}`, 'i').exec(h.server || '') || [])[1]);
  set('php', (/php\/(\d+\.\d+(?:\.\d+)?)/i.exec(h['x-powered-by'] || '') || [])[1]);
  set('wordpress', (new RegExp(`WordPress ${V}`, 'i').exec(home.generator || '') || [])[1]);
  set('drupal', (/Drupal (\d+(?:\.\d+)?)/i.exec(home.generator || '') || [])[1]);
  const urls = [...(home.scripts || []), ...(home.styles || [])];
  const tests = [
    ['jquery', [new RegExp(`jquery[-.@/]${V}(?:\\.min)?\\.js`, 'i'), new RegExp(`/jquery/${V}/`, 'i'), /\/jquery(?:\.min)?\.js\?ver=(\d+\.\d+(?:\.\d+)?)/i]],
    ['jquery-ui', [new RegExp(`jquery-ui[-.@/]${V}`, 'i'), new RegExp(`/jqueryui/${V}/`, 'i')]],
    ['bootstrap', [new RegExp(`bootstrap[-.@/]${V}`, 'i'), new RegExp(`/bootstrap/${V}/`, 'i'), /bootstrap(?:\.bundle)?(?:\.min)?\.(?:js|css)\?ver=(\d+\.\d+(?:\.\d+)?)/i]],
    ['font-awesome', [new RegExp(`font-?awesome[^"' ]*?[-@/]${V}`, 'i'), new RegExp(`fontawesome-free@${V}`, 'i'), new RegExp(`/releases/v${V}/`, 'i')]],
    ['vue', [new RegExp(`vue@${V}`, 'i'), new RegExp(`/vue/${V}/`, 'i')]],
    ['react', [new RegExp(`react(?:-dom)?@${V}`, 'i'), new RegExp(`/react/${V}/`, 'i')]],
    ['lodash', [new RegExp(`lodash[-.@/]${V}`, 'i')]],
    ['moment', [new RegExp(`moment[-.@/]${V}`, 'i')]],
    ['angular', [new RegExp(`angular[-.@/]${V}`, 'i')]],
  ];
  tests.forEach(([k, pats]) => {
    for (const u of urls) {
      const m = pats.map((p) => p.exec(u)).find(Boolean);
      if (m) { set(k, m[1]); break; }
    }
  });
  return { found, versions };
}

/** Add versions that Lighthouse (PageSpeed) detected in the running page. */
function addPsiVersions(versions, libs) {
  const out = { ...versions };
  (libs || []).forEach((l) => {
    const k = String(l.name).toLowerCase().replace(/\s+/g, '-').replace(/\.js$/, '');
    const v = String(l.version || '').replace(/^v/, '');
    if (/^\d+\.\d+/.test(v) && (NPM[k] || EOL[k]) && !out[k]) out[k] = v.match(/^\d+\.\d+(\.\d+)?/)[0];
  });
  return out;
}

const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.v;
  let v = null;
  try { v = await fn(); } catch (_) { v = null; }
  cache.set(key, { at: Date.now(), v });
  return v;
}
async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'MillenianceAudit/1.0' } });
    return r.ok ? r.json() : null;
  } finally { clearTimeout(t); }
}
const npmLatest = (pkg) => cached(`npm:${pkg}`, async () => {
  const j = await getJson(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`);
  return j && j.version ? j.version : null;
});
const eolCycles = (p) => cached(`eol:${p}`, async () => {
  const j = await getJson(`https://endoflife.date/api/${p}.json`);
  if (!Array.isArray(j)) return null;
  return j.map((r) => ({ cycle: String(r.cycle), latest: r.latest || null, eol: r.eol, isEol: r.eol === true || (typeof r.eol === 'string' && new Date(r.eol) < new Date()) }));
});

async function enrich(versions) {
  const out = [];
  await Promise.all(Object.entries(versions).map(async ([k, v]) => {
    const item = { key: k, name: LABEL[k] || k, version: v, latest: null, status: 'unknown', eol: null, vulns: [] };
    if (NPM[k]) item.latest = await npmLatest(NPM[k]);
    if (EOL[k]) {
      const cycles = await eolCycles(EOL[k]);
      if (cycles) {
        const c = cycles.find((x) => v === x.cycle || v.startsWith(`${x.cycle}.`)) || cycles.find((x) => v.split('.')[0] === x.cycle);
        if (c) { item.eol = c.isEol ? (typeof c.eol === 'string' ? c.eol : 'yes') : null; if (!item.latest) item.latest = cycles[0].latest; }
        else if (!item.latest) item.latest = cycles[0] && cycles[0].latest;
      }
    }
    if (item.latest) {
      const majorBehind = parseInt(item.latest, 10) - parseInt(v, 10);
      item.status = cmp(v, item.latest) >= 0 ? 'current' : majorBehind >= 1 ? 'major-behind' : 'minor-behind';
    }
    if (item.eol) item.status = 'eol';
    VULN.filter((x) => x.lib === k && cmp(v, x.below) < 0 && (!x.min || cmp(v, x.min) >= 0)).forEach((x) => item.vulns.push(x.cve));
    out.push(item);
  }));
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { detect, enrich, cmp, addPsiVersions };
