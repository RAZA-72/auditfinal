'use strict';
/**
 * End-to-end self-test with NO internet and NO real keys:
 * a fake website, fake PageSpeed, fake Claude and fake Razorpay run on localhost,
 * and the real API is exercised through HTTP exactly like the browser does.
 *
 *   npm test
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const P = { site: 4801, psi: 4802, ai: 4803, rzp: 4804, api: 4805 };
const KEY_SECRET = 'test_secret_123';
const WH_SECRET = 'wh_secret_456';
let pass = 0; let failN = 0;
const ok = (cond, msg) => { if (cond) { pass += 1; console.log(`  ✓ ${msg}`); } else { failN += 1; console.log(`  ✗ ${msg}`); } };

/* ------------------------------ fake website ------------------------------ */
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000004b000000276080600000000000000', 'hex'); // 1200 x 630 header
let siteDown = false;
const page = (title, body, extraHead = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${extraHead}</head><body>${body}</body></html>`;
const siteSrv = http.createServer((req, res) => {
  if (siteDown) { res.statusCode = 503; return res.end('down'); }
  const u = req.url.split('?')[0];
  res.setHeader('Server', 'Apache/2.4.29 (Ubuntu)');
  res.setHeader('X-Powered-By', 'PHP/7.2.24');
  if (u === '/') {
    res.setHeader('Set-Cookie', 'PHPSESSID=abc; path=/');
    return res.end(page('Home', `<header><nav><a href="/about">About</a><a href="/services">Services</a><a href="/missing">Old page</a></nav></header>
      <h1>Best Widgets in Lucknow</h1><h1>Second H1</h1><img src="/a.jpg"><img src="/b.jpg" alt="b">
      <a href="https://www.instagram.com/example">Instagram</a><a class="btn" href="/contact">Get a quote</a>
      <script src="/js/jquery-1.12.4.min.js"></script><script src="https://cdn.jsdelivr.net/npm/bootstrap@3.3.7/dist/js/bootstrap.min.js"></script>
      <script>window.dataLayer=[];gtag('config','UA-1234567-1')</script><p>${'Widgets '.repeat(120)}</p>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta property="og:title" content="Widgets"><meta property="og:image" content="/og.png"><link rel="icon" href="/favicon.ico">'));
  }
  if (u === '/about') return res.end(page('Home', '<h1>About us</h1><p>We make widgets.</p>'));
  if (u === '/services') return res.end(page('Services', '<h1>Services</h1>', '<meta name="description" content="Our widget services across Uttar Pradesh, delivered fast with a two-year warranty and free installation.">'));
  if (u === '/robots.txt') return res.end('User-agent: *\nAllow: /\n');
  if (u === '/og.png') { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
  res.statusCode = 404; return res.end('not found');
});

/* ------------------------------ fake PageSpeed ------------------------------ */
const psiSrv = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const mobile = q.get('strategy') === 'mobile';
  const shot = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
  const audits = {
    'first-contentful-paint': { score: 0.5, numericValue: 2400, displayValue: '2.4 s', scoreDisplayMode: 'numeric' },
    'largest-contentful-paint': { score: 0.3, numericValue: 5200, displayValue: '5.2 s', scoreDisplayMode: 'numeric' },
    'total-blocking-time': { score: 0.6, numericValue: 420, displayValue: '420 ms', scoreDisplayMode: 'numeric' },
    'cumulative-layout-shift': { score: 0.9, numericValue: 0.08, displayValue: '0.08', scoreDisplayMode: 'numeric' },
    'speed-index': { score: 0.5, numericValue: 4100, displayValue: '4.1 s', scoreDisplayMode: 'numeric' },
    'render-blocking-insight': { score: 0, title: 'Render blocking requests', description: 'Requests are blocking the page\'s initial render. [Learn more](https://x)', scoreDisplayMode: 'metricSavings', metricSavings: { FCP: 1200 }, details: { type: 'table', items: [{ url: 'https://example.com/style.css' }] } },
    'image-delivery-insight': { score: 0.5, title: 'Improve image delivery', description: 'Reducing image download time helps.', scoreDisplayMode: 'metricSavings', displayValue: 'Est savings of 420 KiB', details: { overallSavingsBytes: 430000, items: [] } },
    'color-contrast': { score: 0, title: 'Background and foreground colors do not have a sufficient contrast ratio.', description: 'Low-contrast text is difficult to read.', scoreDisplayMode: 'binary' },
    'errors-in-console': { score: 0, title: 'Browser errors were logged to the console', description: 'Errors logged to the console indicate unresolved problems.', scoreDisplayMode: 'binary' },
    'final-screenshot': { details: { data: shot } },
    'js-libraries': { details: { items: [{ name: 'jQuery', version: '1.12.4' }] } },
  };
  const ref = (id, weight, group) => ({ id, weight, group });
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    lighthouseResult: {
      lighthouseVersion: '13.0.0', finalDisplayedUrl: q.get('url'), audits,
      categories: {
        performance: { score: mobile ? 0.41 : 0.78, auditRefs: [ref('first-contentful-paint', 10, 'metrics'), ref('largest-contentful-paint', 25, 'metrics'), ref('render-blocking-insight', 0, 'insights'), ref('image-delivery-insight', 0, 'insights')] },
        accessibility: { score: 0.82, auditRefs: [ref('color-contrast', 7, 'a11y-color-contrast')] },
        'best-practices': { score: 0.73, auditRefs: [ref('errors-in-console', 1, 'best-practices-general')] },
        seo: { score: 0.85, auditRefs: [] },
      },
    },
    loadingExperience: { overall_category: 'SLOW', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 4800, category: 'SLOW' } } },
  }));
});

/* ------------------------------ fake Claude ------------------------------ */
let aiCalls = 0;
const aiSrv = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    aiCalls += 1;
    const j = JSON.parse(b);
    res.setHeader('Content-Type', 'application/json');
    if (j.model === 'claude-sonnet-5-5') { res.statusCode = 404; return res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model not found' } })); }
    res.end(JSON.stringify({
      content: [{ type: 'tool_use', name: 'report_ux', input: { score: 64, summary: 'Clear offer but weak mobile call to action.', strengths: ['Clear H1'], findings: [{ title: 'The "Get a quote" button is below the fold on mobile', why: 'Visitors must scroll to act.', fix: 'Move the button into the hero.', priority: 'high', effort: 'Easy' }] } }],
    }));
  });
});

/* ------------------------------ fake Razorpay ------------------------------ */
const orders = {}; const payments = {};
const rzpSrv = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const u = req.url;
    if (u.startsWith('/test/pay')) {
      const q = new URL(u, 'http://x').searchParams;
      return res.end(JSON.stringify(fakePay(q.get('order'), Number(q.get('amount')))));
    }
    if (req.method === 'POST' && u === '/v1/orders') {
      const j = JSON.parse(b); const id = `order_${crypto.randomBytes(6).toString('hex')}`;
      orders[id] = { id, ...j, status: 'created' };
      return res.end(JSON.stringify(orders[id]));
    }
    let m = /^\/v1\/payments\/([^/]+)$/.exec(u);
    if (m && payments[m[1]]) return res.end(JSON.stringify(payments[m[1]]));
    m = /^\/v1\/payments\/([^/]+)\/capture$/.exec(u);
    if (m && payments[m[1]]) { payments[m[1]].status = 'captured'; return res.end(JSON.stringify(payments[m[1]])); }
    m = /^\/v1\/orders\/([^/]+)\/payments$/.exec(u);
    if (m) return res.end(JSON.stringify({ items: Object.values(payments).filter((p) => p.order_id === m[1]) }));
    res.statusCode = 404; return res.end(JSON.stringify({ error: { description: 'not found' } }));
  });
});

/* --------------------------------- client --------------------------------- */
let cookie = '';
async function api(method, p, body, raw) {
  const r = await fetch(`http://localhost:${P.api}${p}`, { method, headers: { 'Content-Type': 'application/json', cookie, ...(raw && raw.headers) }, body: raw ? raw.body : body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  sc.forEach((c) => { if (c.startsWith('ma_sess=')) cookie = c.split(';')[0]; });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const runAudit = async (id) => {
  let v;
  for (let i = 0; i < 20; i += 1) {
    v = (await api('POST', `/api/audits/${id}/run`)).body;
    if (v.status === 'done' || v.status === 'failed') break;
  }
  return v;
};
function fakePay(orderId, amount, status = 'captured') {
  const id = `pay_${crypto.randomBytes(6).toString('hex')}`;
  payments[id] = { id, order_id: orderId, amount, currency: 'INR', status };
  const sig = crypto.createHmac('sha256', KEY_SECRET).update(`${orderId}|${id}`).digest('hex');
  return { razorpay_order_id: orderId, razorpay_payment_id: id, razorpay_signature: sig };
}

(async () => {
  const listen = (s, p) => new Promise((r) => s.listen(p, r));
  await Promise.all([listen(siteSrv, P.site), listen(psiSrv, P.psi), listen(aiSrv, P.ai), listen(rzpSrv, P.rzp)]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-test-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT: String(P.api), STORAGE_DRIVER: 'fs', DATA_DIR: dataDir, ALLOW_PRIVATE_TARGETS: 'true', DEV_SHOW_OTP: 'true',
      SESSION_SECRET: 'x'.repeat(40), GOOGLE_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', PSI_ENDPOINT: `http://localhost:${P.psi}/run`,
      ANTHROPIC_BASE_URL: `http://localhost:${P.ai}`, RAZORPAY_API_BASE: `http://localhost:${P.rzp}`, RAZORPAY_KEY_ID: 'rzp_test_abc',
      RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WH_SECRET, SMTP_HOST: '', AUDIT_MAX_PAGES: '4', VERCEL: '', INDIA_ONLY: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 50; i += 1) { try { await fetch(`http://localhost:${P.api}/api/health`); break; } catch (_) { await new Promise((r) => setTimeout(r, 100)); } }

  if (process.env.MOCK_ONLY) { console.log(`READY http://localhost:${P.api}  data=${dataDir}`); child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr); return; }
  try {
    console.log('\nSystem');
    let r = await api('GET', '/api/health');
    ok(r.status === 200 && r.body.storage.ok, 'health: storage works');
    r = await api('GET', '/api/config');
    ok(r.body.price === 99 && r.body.currency === 'INR', 'config: Rs 99, INR');

    console.log('\nAccounts');
    r = await api('POST', '/api/auth/register', { name: 'Test User', email: 'Test.User+x@gmail.com', password: 'short', consent: true });
    ok(r.status === 400, 'short password rejected');
    r = await api('POST', '/api/auth/register', { name: 'Test', email: 'a@mailinator.com', password: 'password123', consent: true });
    ok(r.status === 400, 'disposable email rejected');
    r = await api('POST', '/api/auth/register', { name: 'Abroad', email: 'abroad@example.org', password: 'password123', consent: true }, { headers: { 'x-vercel-ip-country': 'US' }, body: JSON.stringify({ name: 'Abroad', email: 'abroad@example.org', password: 'password123', consent: true }) });
    ok(r.status === 403 && r.body.code === 'COUNTRY_NOT_SUPPORTED', 'India-only: signup from US blocked');
    r = await api('POST', '/api/auth/register', { name: 'Test User', email: 'Test.User+x@gmail.com', password: 'password123', consent: true, phone: '9876543210' });
    ok(r.status === 200 && r.body.user && !r.body.user.verified, 'register ok, not verified yet');
    const code = r.body.otp && r.body.otp.devCode;
    ok(!!code, 'OTP generated (shown because SMTP is off locally)');
    r = await api('POST', '/api/audits', { url: `localhost:${P.site}` });
    ok(r.status === 403 && r.body.code === 'VERIFY_REQUIRED', 'audit blocked until email verified');
    r = await api('POST', '/api/auth/verify', { code: '000000' === code ? '111111' : '000000' });
    ok(r.status === 400, 'wrong OTP rejected');
    r = await api('POST', '/api/auth/verify', { code });
    ok(r.status === 200 && r.body.user.verified && r.body.user.freeLeft === 1, 'OTP verified, 1 free audit');
    const saved = cookie; cookie = '';
    r = await api('POST', '/api/auth/login', { email: 'test.user+x@gmail.com', password: 'wrongpass1' });
    ok(r.status === 401, 'wrong password rejected');
    r = await api('POST', '/api/auth/login', { email: 'nobody@example.org', password: 'whatever12' });
    ok(r.status === 404 && r.body.code === 'NO_ACCOUNT', 'unknown account explained');
    r = await api('POST', '/api/auth/login', { email: 'TEST.USER+x@gmail.com', password: 'password123' });
    ok(r.status === 200 && r.body.user.email === 'test.user+x@gmail.com', 'login ok (case-insensitive)');
    ok(cookie && cookie !== saved, 'new session cookie issued');

    console.log('\nFree audit');
    r = await api('POST', '/api/audits', { url: 'localhost:4999' });
    ok(r.status === 422, 'unreachable site: 422 and no charge');
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.freeLeft === 1, 'free audit still available after unreachable site');
    r = await api('POST', '/api/audits', { url: `http://localhost:${P.site}` });
    ok(r.status === 200 && r.body.mode === 'free', 'first audit is free');
    const id1 = r.body.id;
    const v = await runAudit(id1);
    ok(v.status === 'done', `audit finished (${v.status}${v.error ? `: ${v.error}` : ''})`);
    if (v.result) {
      const res = v.result;
      if (process.env.DUMP_SAMPLE) fs.writeFileSync(process.env.DUMP_SAMPLE, JSON.stringify(v));
      ok(res.scores.length === 6 && res.scores.every((s) => s >= 1 && s <= 100), `six scores ${JSON.stringify(res.scores)}, overall ${res.avg}`);
      const t = res.issues.map((x) => x.t).join(' | ');
      ok(/not served over HTTPS/.test(t) && /Content-Security-Policy/.test(t) && /versions are publicly visible/.test(t), 'security findings (https, CSP, version leak)');
      ok(/jQuery 1\.12\.4 has known security vulnerabilities/.test(t), 'vulnerable jQuery found');
      ok(/Bootstrap 3\.3\.7/.test(t), 'old Bootstrap found');
      ok(/Universal Analytics/.test(t), 'retired Universal Analytics tag found');
      ok(/2 H1 headings/.test(t) && /no meta description/.test(t), 'SEO findings (H1, description)');
      ok(/broken internal link/.test(t), 'broken link /missing found');
      ok(/same title/.test(t), 'duplicate title found');
      ok(/No XML sitemap/.test(t), 'missing sitemap found');
      ok(/Get a quote/.test(t), 'Claude UI/UX finding included (fallback model used)');
      ok(/Render blocking/.test(t) && /contrast/i.test(t), 'PageSpeed findings mapped');
      ok(/Real visitors on Chrome/.test(t), 'CrUX field data finding');
      ok(/og:description|Open Graph description/.test(t) && /Twitter/.test(t), 'social findings');
      ok(res.issues.every((x) => ['high', 'med', 'low'].includes(x.pri) && ['Easy', 'Medium', 'Hard'].includes(x.eff) && x.fix && x.why), 'every finding has priority, effort, why and fix');
      ok(res.details && res.details.speed.mobile.scores.performance === 41, 'speed details stored');
      ok(v.mail && v.mail.sent === false, 'email falls back safely without SMTP');
    }
    r = await api('GET', `/api/audits/${id1}/pdf`);
    if (!Buffer.isBuffer(r.body)) console.log('    PDF error:', r.status, JSON.stringify(r.body));
    ok(r.status === 200 && r.body.slice(0, 4).toString() === '%PDF' && r.body.length > 3000, `PDF generated (${r.body.length} bytes)`);
    if (Buffer.isBuffer(r.body)) fs.writeFileSync(path.join(os.tmpdir(), 'ma-selftest.pdf'), r.body);
    r = await api('POST', '/api/audits', { url: `localhost:${P.site}` });
    ok(r.status === 200 && r.body.reused === true && r.body.id === id1, 'double-click within 10 min reuses the audit (no double charge)');

    console.log('\nPayment Rs 99');
    r = await api('POST', '/api/audits', { url: `localhost:${P.site}`, force: true });
    ok(r.status === 402 && r.body.code === 'PAYMENT_REQUIRED' && r.body.price === 99, 'second audit needs payment (402)');
    r = await api('POST', '/api/pay/order', { url: `localhost:${P.site}` });
    ok(r.status === 200 && r.body.amount === 9900 && r.body.currency === 'INR' && r.body.keyId === 'rzp_test_abc', 'order created: 9900 paise INR');
    const order1 = r.body.orderId;
    const p1 = fakePay(order1, 9900);
    r = await api('POST', '/api/pay/verify', { ...p1, razorpay_signature: 'bad' });
    ok(r.status === 400, 'bad signature rejected');
    r = await api('POST', '/api/pay/verify', p1);
    ok(r.status === 200 && r.body.user.credits === 1, 'payment verified: 1 credit');
    r = await api('POST', '/api/pay/verify', p1);
    ok(r.status === 200 && r.body.user.credits === 1, 'verify replay does not add a second credit');
    const whBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: p1.razorpay_payment_id, order_id: order1, amount: 9900, currency: 'INR', status: 'captured' } } } });
    r = await api('POST', '/api/pay/webhook', null, { body: whBody, headers: { 'x-razorpay-signature': crypto.createHmac('sha256', WH_SECRET).update(whBody).digest('hex') } });
    ok(r.status === 200, 'webhook accepted');
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.credits === 1, 'webhook for same payment is idempotent');
    r = await api('POST', '/api/pay/webhook', null, { body: whBody, headers: { 'x-razorpay-signature': 'nope' } });
    ok(r.status === 400, 'webhook with bad signature rejected');

    // Paid via webhook only (browser closed after paying)
    r = await api('POST', '/api/pay/order', {});
    const order2 = r.body.orderId;
    const p2 = fakePay(order2, 9900);
    const wh2 = JSON.stringify({ event: 'order.paid', payload: { payment: { entity: { id: p2.razorpay_payment_id, order_id: order2, amount: 9900, currency: 'INR', status: 'captured' } } } });
    await api('POST', '/api/pay/webhook', null, { body: wh2, headers: { 'x-razorpay-signature': crypto.createHmac('sha256', WH_SECRET).update(wh2).digest('hex') } });
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.credits === 2, 'webhook alone credits the account');
    // Paid, but neither verify nor webhook arrived: reconcile on /me
    r = await api('POST', '/api/pay/order', {});
    const order3 = r.body.orderId;
    const p3 = fakePay(order3, 9900, 'authorized');
    payments[p3.razorpay_payment_id].status = 'captured';
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.credits === 3, 'missed payment found and credited on next visit');
    // Wrong amount
    r = await api('POST', '/api/pay/order', {});
    const p4 = fakePay(r.body.orderId, 100);
    r = await api('POST', '/api/pay/verify', p4);
    ok(r.status === 400, 'payment with wrong amount rejected');

    r = await api('POST', '/api/audits', { url: `localhost:${P.site}`, force: true });
    ok(r.status === 200 && r.body.mode === 'paid', 'paid audit uses one credit');
    const id2 = r.body.id;
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.credits === 2, 'credits 3 -> 2');

    console.log('\nRefund when the audit fails');
    siteDown = true;
    const v2 = await runAudit(id2);
    ok(v2.status === 'failed' && v2.refunded, `audit failed and was refunded (${v2.error || ''})`);
    r = await api('GET', '/api/auth/me');
    ok(r.body.user.credits === 3, 'credit returned (2 -> 3)');
    siteDown = false;

    console.log('\nPrivacy');
    const mine = cookie; cookie = '';
    await api('POST', '/api/auth/register', { name: 'Other', email: 'other@example.org', password: 'password123', consent: true });
    r = await api('GET', `/api/audits/${id1}`);
    ok(r.status === 404, 'another user cannot open my report');
    cookie = mine;
    r = await api('GET', '/api/audits');
    ok(r.body.audits.length === 2 && r.body.audits.some((a) => a.id === id1 && a.status === 'done' && a.avg > 0), 'dashboard list has both audits with status');

    console.log('\nPassword reset');
    cookie = '';
    r = await api('POST', '/api/auth/forgot', { email: 'test.user+x@gmail.com' });
    ok(r.status === 200 && r.body.devCode, 'reset code issued');
    r = await api('POST', '/api/auth/reset', { email: 'test.user+x@gmail.com', code: r.body.devCode, password: 'newpassword9' });
    ok(r.status === 200, 'password reset');
    cookie = mine;
    r = await api('GET', '/api/auth/me');
    ok(r.body.user === null, 'old sessions are logged out after a reset');

    console.log('\nFree-audit abuse');
    cookie = '';
    r = await api('POST', '/api/auth/register', { name: 'Same', email: 'testuser@gmail.com', password: 'password123', consent: true });
    await api('POST', '/api/auth/verify', { code: r.body.otp.devCode });
    r = await api('POST', '/api/audits', { url: `localhost:${P.site}` });
    ok(r.status === 402, 'same Gmail inbox (dots/+tag variant) cannot take a second free audit');
  } catch (e) {
    failN += 1;
    console.error(e);
  }
  child.kill();
  [siteSrv, psiSrv, aiSrv, rzpSrv].forEach((s) => s.close());
  console.log(`\n${pass} passed, ${failN} failed`);
  if (failN) console.log('\nServer log:\n', logs.slice(-4000));
  process.exit(failN ? 1 : 0);
})();
