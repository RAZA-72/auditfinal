'use strict';
const config = require('./config');
const store = require('./store');
const auth = require('./auth');
const pay = require('./pay');
const mailer = require('./mailer');
const runner = require('./audit/runner');
const { normaliseTarget, safeFetch } = require('./audit/fetcher');
const { createRouter, readJson, readRaw, fail, send, clientIp, country } = require('./http');

const r = createRouter();

const indiaOnly = (req) => {
  const c = country(req);
  if (config.indiaOnly && c && c !== 'IN') fail(403, 'Milleniance Audit is currently available in India only.', { code: 'COUNTRY_NOT_SUPPORTED' });
};
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

/* --------------------------------- system --------------------------------- */
r.get('/api/health', async () => {
  let storage;
  try { storage = await store.health(); } catch (e) { storage = { driver: store.driver, ok: false, error: e.message }; }
  return {
    ok: storage.ok,
    time: new Date().toISOString(),
    storage,
    smtp: mailer.configured(),
    pagespeedKey: !!config.googleApiKey,
    anthropicKey: !!config.anthropicKey,
    razorpay: pay.configured() ? pay.mode() : false,
    razorpayWebhook: !!config.razorpay.webhookSecret,
    sessionSecret: !!config.sessionSecret,
    siteUrl: config.siteUrl(),
  };
});

r.get('/api/config', async (req) => ({
  price: config.priceInr,
  currency: 'INR',
  freeAudits: config.freeAudits,
  razorpayKeyId: config.razorpay.keyId || null,
  indiaOnly: config.indiaOnly,
  country: country(req) || null,
  brand: config.brand.name,
}));

/* ---------------------------------- auth ---------------------------------- */
r.post('/api/auth/register', async (req, res) => {
  indiaOnly(req);
  const b = await readJson(req);
  const name = str(b.name, 80); const email = auth.normEmail(b.email); const password = String(b.password || '');
  if (!name) fail(400, 'Enter your name.');
  if (!auth.validEmail(email)) fail(400, 'Enter a valid email address.');
  if (auth.DISPOSABLE.has(email.split('@')[1])) fail(400, 'Please use your regular email address, not a temporary inbox.');
  if (password.length < 8) fail(400, 'Use a password with at least 8 characters.');
  if (!b.consent) fail(400, 'Please accept the Terms and Privacy Policy.');
  await auth.rateLimit('register', clientIp(req), 8, 3600);
  const { salt, hash } = auth.hashPassword(password);
  const user = {
    name, email, phone: str(b.phone, 20).replace(/[^\d+ -]/g, ''), role: str(b.role, 20) || 'owner',
    salt, passHash: hash, sv: 1, verified: false, credits: 0, freeUsed: 0, audits: [], payments: [],
    createdAt: new Date().toISOString(), ip: clientIp(req), country: country(req) || null,
  };
  const created = await store.create(auth.userKey(email), user);
  if (!created) fail(409, 'An account with this email already exists. Log in instead.', { code: 'EXISTS' });
  auth.issueSession(res, user);
  const otp = await auth.sendOtp(email, 'verify').catch((e) => ({ sent: false, error: e.message }));
  return { user: auth.publicUser(user), otp };
});

r.post('/api/auth/login', async (req, res) => {
  const b = await readJson(req);
  const email = auth.normEmail(b.email);
  await auth.rateLimit('login-ip', clientIp(req), 30, 900);
  const u = await store.read(auth.userKey(email));
  if (!u) fail(404, 'No account found with this email. Create one first.', { code: 'NO_ACCOUNT' });
  if (u.lockUntil && u.lockUntil > Date.now()) fail(429, 'Too many wrong passwords. Try again in 15 minutes or reset your password.');
  if (!auth.checkPassword(String(b.password || ''), u)) {
    await store.update(auth.userKey(email), (cur) => {
      const n = (cur.failedLogins || 0) + 1;
      return { ...cur, failedLogins: n >= 8 ? 0 : n, lockUntil: n >= 8 ? Date.now() + 15 * 60e3 : cur.lockUntil || null };
    });
    fail(401, 'Wrong password.', { code: 'BAD_PASSWORD' });
  }
  const fresh = await store.update(auth.userKey(email), (cur) => ({ ...cur, failedLogins: 0, lockUntil: null, lastLoginAt: new Date().toISOString() }));
  auth.issueSession(res, fresh);
  return { user: auth.publicUser(fresh) };
});

r.post('/api/auth/logout', async (req, res) => { auth.clearSession(res); return { ok: true }; });

r.get('/api/auth/me', async (req) => {
  const u = await auth.loadUser(req);
  if (u && (u.pendingOrders || []).length) {
    const n = await pay.reconcile(u).catch(() => 0);
    if (n) { req.user = undefined; return { user: auth.publicUser(await auth.loadUser(req)) }; }
  }
  return { user: auth.publicUser(u) };
});

r.post('/api/auth/verify', auth.requireUser, async (req) => {
  const b = await readJson(req);
  await auth.checkOtp(req.user.email, b.code, 'verify');
  return { user: auth.publicUser(await store.read(auth.userKey(req.user.email))) };
});

r.post('/api/auth/resend', auth.requireUser, async (req) => {
  if (req.user.verified) return { already: true };
  await auth.rateLimit('otp', req.user.email, 6, 3600);
  return { otp: await auth.sendOtp(req.user.email, 'verify') };
});

r.post('/api/auth/forgot', async (req) => {
  const b = await readJson(req);
  const email = auth.normEmail(b.email);
  if (!auth.validEmail(email)) fail(400, 'Enter a valid email address.');
  await auth.rateLimit('forgot', `${clientIp(req)}|${email}`, 5, 3600);
  const u = await store.read(auth.userKey(email));
  if (!u) return { ok: true }; // do not reveal which emails have accounts
  const otp = await auth.sendOtp(email, 'reset');
  return { ok: true, ...(otp.devCode ? { devCode: otp.devCode } : {}) };
});

r.post('/api/auth/reset', async (req, res) => {
  const b = await readJson(req);
  const email = auth.normEmail(b.email);
  if (String(b.password || '').length < 8) fail(400, 'Use a password with at least 8 characters.');
  await auth.checkOtp(email, b.code, 'reset');
  const { salt, hash } = auth.hashPassword(b.password);
  const u = await store.update(auth.userKey(email), (cur) => (cur ? { ...cur, salt, passHash: hash, sv: (cur.sv || 1) + 1, verified: true, failedLogins: 0, lockUntil: null } : undefined));
  if (!u) fail(404, 'Account not found.');
  auth.issueSession(res, u);
  return { user: auth.publicUser(u) };
});

r.post('/api/auth/profile', auth.requireUser, async (req) => {
  const b = await readJson(req);
  const u = await store.update(auth.userKey(req.user.email), (cur) => ({
    ...cur,
    name: str(b.name, 80) || cur.name,
    phone: b.phone !== undefined ? str(b.phone, 20).replace(/[^\d+ -]/g, '') : cur.phone,
    role: b.role ? str(b.role, 20) : cur.role,
  }));
  return { user: auth.publicUser(u) };
});

r.post('/api/auth/password', auth.requireUser, async (req, res) => {
  const b = await readJson(req);
  if (!auth.checkPassword(String(b.current || ''), req.user)) fail(400, 'Your current password is not correct.');
  if (String(b.password || '').length < 8) fail(400, 'Use a password with at least 8 characters.');
  const { salt, hash } = auth.hashPassword(b.password);
  const u = await store.update(auth.userKey(req.user.email), (cur) => ({ ...cur, salt, passHash: hash, sv: (cur.sv || 1) + 1 }));
  auth.issueSession(res, u);
  return { ok: true };
});

/* --------------------------------- audits --------------------------------- */
r.post('/api/audits', auth.requireVerified, async (req) => {
  indiaOnly(req);
  const b = await readJson(req);
  let target;
  try { target = normaliseTarget(b.url); } catch (e) { fail(400, e.message); }
  const me = req.user;
  await auth.rateLimit('audit-create', me.email, 20, 3600);

  // Double-click / refresh protection: reuse a very recent audit of the same domain.
  const recent = (me.audits || []).find((x) => x.domain === target.domain && x.status !== 'failed' && Date.now() - new Date(x.createdAt).getTime() < config.domainCooldownMin * 60e3);
  if (recent && !b.force) return { id: recent.id, reused: true };

  // Make sure the site answers before charging anything.
  let reach;
  try {
    reach = await safeFetch(target.url, { timeout: 15000, maxBytes: 256 * 1024, browser: true });
  } catch (e) {
    if (/^https:/.test(target.url)) {
      try { reach = await safeFetch(target.url.replace(/^https:/, 'http:'), { timeout: 12000, maxBytes: 256 * 1024, browser: true }); target.url = target.url.replace(/^https:/, 'http:'); } catch (_) { /* fall through */ }
    }
    if (!reach) fail(422, `We could not reach ${target.domain} (${e.message}). Check the address and try again. You have not been charged.`);
  }
  if (reach.status >= 400) fail(422, `${target.domain} answered with HTTP ${reach.status}, so it cannot be audited right now. You have not been charged.`);

  // Decide how this audit is paid: admin -> free; first audit -> free; else one credit (Rs 99).
  const id = runner.newId();
  let mode = null; let freeClaim = null;
  if (auth.isAdmin(me)) mode = 'admin';
  else if ((me.freeUsed || 0) < config.freeAudits) {
    const qkey = `free/${require('./http').hash(auth.quotaEmail(me.email)).slice(0, 40)}-${(me.freeUsed || 0) + 1}.json`;
    if (await store.create(qkey, { email: me.email, auditId: id, at: new Date().toISOString() })) { mode = 'free'; freeClaim = qkey; }
  }
  const now = new Date().toISOString();
  const entry = { id, domain: target.domain, status: 'queued', createdAt: now, paid: false, free: false, avg: null };
  const updated = await store.update(auth.userKey(me.email), (u) => {
    if (mode === 'admin') return { ...u, audits: [{ ...entry }, ...(u.audits || [])].slice(0, 300) };
    if (mode === 'free') return { ...u, freeUsed: (u.freeUsed || 0) + 1, audits: [{ ...entry, free: true }, ...(u.audits || [])].slice(0, 300) };
    if ((u.credits || 0) > 0) { mode = 'paid'; return { ...u, credits: u.credits - 1, audits: [{ ...entry, paid: true }, ...(u.audits || [])].slice(0, 300) }; }
    mode = null;
    return undefined;
  });
  if (!mode) {
    fail(402, `Your free audit has been used. Each new audit is ₹${config.priceInr} (GST included).`, { code: 'PAYMENT_REQUIRED', price: config.priceInr, domain: target.domain });
  }
  void updated;
  await store.put(runner.auditKey(id), {
    id, email: auth.normEmail(me.email), domain: target.domain, url: target.url,
    status: 'queued', free: mode === 'free', paid: mode === 'paid', admin: mode === 'admin', freeClaim,
    steps: runner.blankSteps(), raw: {}, createdAt: now, ip: clientIp(req),
  });
  return { id, mode };
});

r.get('/api/audits', auth.requireUser, async (req) => ({ audits: (req.user.audits || []).slice(0, 200), user: auth.publicUser(req.user) }));

const loadOwned = async (req) => {
  const a = await store.read(runner.auditKey(String(req.params.id).replace(/[^a-z0-9]/gi, '')));
  if (!a || a.email !== auth.normEmail(req.user.email)) fail(404, 'Report not found.');
  return a;
};

r.get('/api/audits/:id', auth.requireUser, async (req) => runner.view(await loadOwned(req)));

r.post('/api/audits/:id/run', auth.requireUser, async (req) => {
  const a = await loadOwned(req);
  if (a.status === 'done' || a.status === 'failed') return runner.view(a);
  const v = await runner.run(a.id, a.email);
  if (!v) fail(404, 'Report not found.');
  return v;
});

r.get('/api/audits/:id/pdf', auth.requireUser, async (req, res) => {
  const a = await loadOwned(req);
  if (a.status !== 'done') fail(409, 'The report is not ready yet.');
  const { renderPdf } = require('./pdf');
  const pdf = await renderPdf({ ...a.result, domain: a.domain, id: a.id });
  send(res, 200, pdf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="website-audit-${a.domain}.pdf"` });
});

r.post('/api/audits/:id/email', auth.requireUser, async (req) => {
  const a = await loadOwned(req);
  if (a.status !== 'done') fail(409, 'The report is not ready yet.');
  await auth.rateLimit('report-email', a.id, 5, 3600);
  const mail = await runner.sendReport(a, req.user);
  await store.update(runner.auditKey(a.id), (cur) => ({ ...cur, mail }));
  if (!mail.sent) fail(502, 'The email could not be sent right now. Download the PDF instead.');
  return { mail };
});

/* -------------------------------- payments -------------------------------- */
r.post('/api/pay/order', auth.requireVerified, async (req) => {
  indiaOnly(req);
  const b = await readJson(req);
  let domain = '';
  try { domain = b.url ? normaliseTarget(b.url).domain : ''; } catch (_) { domain = ''; }
  await auth.rateLimit('order', req.user.email, 15, 3600);
  return pay.createOrder(req.user, domain);
});

r.post('/api/pay/verify', auth.requireUser, async (req) => {
  const b = await readJson(req);
  const out = await pay.verifyCheckout(req.user, b);
  const u = await store.read(auth.userKey(req.user.email));
  return { ok: out.ok, already: !!out.already, user: auth.publicUser(u) };
});

r.post('/api/pay/webhook', async (req) => {
  const raw = await readRaw(req, 512 * 1024);
  const out = await pay.webhook(raw, req.headers['x-razorpay-signature']);
  return { ok: true, ...(out && out.ignored ? { ignored: out.ignored } : {}) };
});

r.get('/api/pay/history', auth.requireUser, async (req) => ({ payments: req.user.payments || [], credits: req.user.credits || 0, price: config.priceInr }));

/* ------------------------------ contact & news ------------------------------ */
r.post('/api/contact', async (req) => {
  const b = await readJson(req);
  if (b.hp) return { ok: true }; // honeypot
  const f = { name: str(b.name, 80), email: auth.normEmail(b.email), company: str(b.company, 120), topic: str(b.topic, 60), message: str(b.message, 4000) };
  if (!f.name || !auth.validEmail(f.email) || !f.message) fail(400, 'Please fill in your name, a valid email and a message.');
  await auth.rateLimit('contact', clientIp(req), 5, 3600);
  await store.put(`contact/${Date.now()}-${require('crypto').randomBytes(3).toString('hex')}.json`, { ...f, at: new Date().toISOString(), ip: clientIp(req) });
  if (config.smtp.adminInbox) await mailer.sendMail({ to: config.smtp.adminInbox, replyTo: f.email, ...mailer.templates.contact(f) });
  return { ok: true };
});

r.post('/api/newsletter', async (req) => {
  const b = await readJson(req);
  const email = auth.normEmail(b.email);
  if (!auth.validEmail(email)) fail(400, 'Enter a valid email address.');
  await auth.rateLimit('news', clientIp(req), 10, 3600);
  await store.update('newsletter/subscribers.json', (cur) => {
    const list = (cur && cur.list) || [];
    if (list.some((x) => x.email === email)) return undefined;
    return { list: [...list, { email, at: new Date().toISOString() }].slice(-20000) };
  });
  return { ok: true };
});

module.exports = r;
