'use strict';
/** Minimal router + request/response helpers (no Express: faster cold starts on Vercel). */
const crypto = require('crypto');
const config = require('./config');

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

async function readRaw(req, limit = 1024 * 1024) {
  if (req.__raw) return req.__raw;
  const chunks = [];
  let size = 0;
  try {
    for await (const c of req) {
      size += c.length;
      if (size > limit) fail(413, 'Request too large');
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  let raw = Buffer.concat(chunks);
  // Vercel's Node helpers may already have consumed the stream: fall back to req.body.
  if (!raw.length && req.body !== undefined && req.body !== null) {
    const b = req.body;
    raw = Buffer.isBuffer(b) ? b : Buffer.from(typeof b === 'string' ? b : JSON.stringify(b));
  }
  req.__raw = raw;
  return raw;
}

async function readJson(req) {
  const raw = await readRaw(req, 300 * 1024);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); } catch (_) { return fail(400, 'Invalid JSON body'); }
}

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function setCookie(res, name, value, { maxAge, httpOnly = true } = {}) {
  const secure = config.siteUrl().startsWith('https://');
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : prev ? [prev] : []), parts.join('; ')]);
}

function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.statusCode = status;
  if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', isBuf ? 'application/octet-stream' : typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
  res.end(payload);
}

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || '0.0.0.0';
}

/** Two-letter country from Vercel's edge (empty locally). */
const country = (req) => String(req.headers['x-vercel-ip-country'] || '').toUpperCase();

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function createRouter() {
  const routes = [];
  const add = (method, pattern, ...handlers) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}/?$`);
    routes.push({ method, re, keys, handlers });
  };
  const router = {
    get: (p, ...h) => add('GET', p, ...h),
    post: (p, ...h) => add('POST', p, ...h),
    async handle(req, res, pathname) {
      for (const r of routes) {
        if (r.method !== req.method && !(req.method === 'HEAD' && r.method === 'GET')) continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        req.params = {};
        r.keys.forEach((k, i) => { req.params[k] = decodeURIComponent(m[i + 1]); });
        for (const h of r.handlers) {
          const out = await h(req, res);
          if (res.writableEnded || res.headersSent) return true;
          if (out !== undefined) { send(res, 200, out); return true; }
        }
        return true;
      }
      return false;
    },
  };
  return router;
}

module.exports = { HttpError, fail, readRaw, readJson, parseCookies, setCookie, send, clientIp, country, hash, createRouter };
