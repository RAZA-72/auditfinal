'use strict';
/** Accounts, password hashing (scrypt), signed session cookies, email OTP. */
const crypto = require('crypto');
const config = require('./config');
const store = require('./store');
const { fail, parseCookies, setCookie, hash } = require('./http');

const COOKIE = 'ma_sess';
const OTP_TTL = 15 * 60 * 1000;
const OTP_RESEND_GAP = 45 * 1000;

let secretCache = null;
function secret() {
  if (secretCache) return secretCache;
  const s = config.sessionSecret
    || [process.env.BLOB_READ_WRITE_TOKEN, process.env.RAZORPAY_KEY_SECRET, process.env.ANTHROPIC_API_KEY, process.env.SMTP_PASS].filter(Boolean).join('|')
    || crypto.randomBytes(32).toString('hex');
  secretCache = crypto.createHash('sha256').update(`ma-session:${s}`).digest();
  return secretCache;
}

const normEmail = (e) => String(e || '').trim().toLowerCase();
/** Same inbox = same person, for the free-audit rule (gmail dots and +tags ignored). */
function quotaEmail(e) {
  let [local, domain] = normEmail(e).split('@');
  if (!domain) return normEmail(e);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  local = local.split('+')[0];
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}
const userKey = (email) => `users/${hash(normEmail(email))}.json`;
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(e);

// A short list of throwaway-inbox providers (blocks the most common free-audit abuse).
const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com', 'getnada.com', 'dispostable.com', 'sharklasers.com', 'maildrop.cc', 'fakeinbox.com', 'throwawaymail.com', 'mintemail.com', 'emailondeck.com', 'mohmal.com', 'tempail.com', 'burnermail.io', 'mailnesia.com', 'spamgourmet.com']);

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const h = crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash: h };
}
function checkPassword(pw, user) {
  const { hash: h } = hashPassword(pw, user.salt);
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(user.passHash, 'hex'));
}
const otpHash = (code, email) => crypto.createHmac('sha256', secret()).update(`${normEmail(email)}:${code}`).digest('hex');
const newOtp = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

/* ------------------------------ sessions ------------------------------ */
const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest('base64url');

function issueSession(res, user) {
  const exp = Date.now() + config.sessionDays * 864e5;
  const payload = b64(JSON.stringify({ e: normEmail(user.email), v: user.sv || 1, exp }));
  setCookie(res, COOKIE, `${payload}.${sign(payload)}`, { maxAge: Math.floor((exp - Date.now()) / 1000) });
}
function clearSession(res) { setCookie(res, COOKIE, '', { maxAge: 0 }); }

async function loadUser(req) {
  if (req.user !== undefined) return req.user;
  req.user = null;
  const tok = parseCookies(req)[COOKIE];
  if (!tok || !tok.includes('.')) return null;
  const [payload, sig] = tok.split('.');
  const good = sign(payload);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  let p;
  try { p = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch (_) { return null; }
  if (!p || p.exp < Date.now()) return null;
  const u = await store.read(userKey(p.e));
  if (!u || (u.sv || 1) !== p.v) return null;
  req.user = u;
  return u;
}

async function requireUser(req) {
  const u = await loadUser(req);
  if (!u) fail(401, 'Please log in first.', { code: 'LOGIN_REQUIRED' });
  return undefined;
}
async function requireVerified(req) {
  const u = await loadUser(req);
  if (!u) fail(401, 'Please log in first.', { code: 'LOGIN_REQUIRED' });
  if (!u.verified) fail(403, 'Verify your email first. We sent you a 6-digit code.', { code: 'VERIFY_REQUIRED' });
  return undefined;
}

const isAdmin = (u) => !!u && config.adminEmails.includes(normEmail(u.email));

/** What the browser may see about the account. */
function publicUser(u) {
  if (!u) return null;
  const freeLeft = isAdmin(u) ? 999 : Math.max(0, config.freeAudits - (u.freeUsed || 0));
  return {
    name: u.name, email: u.email, phone: u.phone || '', role: u.role || 'owner', verified: !!u.verified,
    credits: u.credits || 0, freeLeft, admin: isAdmin(u), createdAt: u.createdAt,
  };
}

/* --------------------------- rate limiting --------------------------- */
async function rateLimit(name, id, max, windowSec) {
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const key = `ratelimit/${name}/${hash(id).slice(0, 32)}-${bucket}.json`;
  const r = await store.update(key, (cur) => ({ n: ((cur && cur.n) || 0) + 1, exp: (bucket + 1) * windowSec * 1000 }));
  if (r.n > max) fail(429, 'Too many attempts. Please wait a few minutes and try again.');
}

/* ----------------------------- OTP flow ----------------------------- */
async function sendOtp(email, purpose) {
  const mailer = require('./mailer');
  const code = newOtp();
  let name = '';
  const updated = await store.update(userKey(email), (u) => {
    if (!u) return undefined;
    if (u.otp && u.otp.sentAt && Date.now() - u.otp.sentAt < OTP_RESEND_GAP && u.otp.purpose === purpose) {
      fail(429, 'A code was sent a moment ago. Please wait 45 seconds before asking again.');
    }
    name = u.name;
    return { ...u, otp: { hash: otpHash(code, email), exp: Date.now() + OTP_TTL, tries: 0, purpose, sentAt: Date.now() } };
  });
  if (!updated) return { sent: false };
  const t = mailer.templates.otp(name, code, purpose);
  const r = await mailer.sendMail({ to: email, ...t });
  const out = { sent: r.sent };
  if (!r.sent && config.devShowOtp) out.devCode = code; // local testing without SMTP
  if (!r.sent && !config.devShowOtp) fail(502, 'We could not send the email right now. Please try again in a minute.');
  return out;
}

async function checkOtp(email, code, purpose) {
  let ok = false;
  let reason = 'Invalid code.';
  await store.update(userKey(email), (u) => {
    if (!u || !u.otp || u.otp.purpose !== purpose) { reason = 'Ask for a new code.'; return undefined; }
    if (u.otp.exp < Date.now()) { reason = 'This code has expired. Ask for a new one.'; return { ...u, otp: null }; }
    if (u.otp.tries >= 5) { reason = 'Too many wrong codes. Ask for a new one.'; return { ...u, otp: null }; }
    const good = otpHash(String(code || '').trim(), email);
    if (good !== u.otp.hash) { reason = 'That code is not correct.'; return { ...u, otp: { ...u.otp, tries: u.otp.tries + 1 } }; }
    ok = true;
    return { ...u, otp: null, ...(purpose === 'verify' ? { verified: true, verifiedAt: new Date().toISOString() } : {}) };
  });
  if (!ok) fail(400, reason);
  return true;
}

module.exports = {
  normEmail, quotaEmail, userKey, validEmail, DISPOSABLE, hashPassword, checkPassword,
  issueSession, clearSession, loadUser, requireUser, requireVerified, publicUser, isAdmin,
  rateLimit, sendOtp, checkOtp, secret,
};
