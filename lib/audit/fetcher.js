'use strict';
/**
 * Safe, polite HTTP fetching for the scanner.
 *  - http/https only, ports 80/443 only
 *  - refuses private, loopback and link-local addresses (SSRF protection), checked on every redirect
 *  - time and size limits, honest User-Agent
 */
const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');
const config = require('../config');

const UA = `MillenianceAuditBot/1.0 (+${config.siteUrl()}/faq.html; passive website audit)`;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 MillenianceAudit/1.0';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224 || (a === 198 && (b === 18 || b === 19));
  }
  const s = ip.toLowerCase();
  if (s.startsWith('::ffff:')) return isPrivateIp(s.slice(7));
  return s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80') || s.startsWith('ff');
}

async function assertPublic(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch (_) { throw new Error('Invalid URL'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https are allowed');
  if (config.allowPrivateTargets) return u;
  if (u.port && !['80', '443'].includes(u.port)) throw new Error('Only ports 80 and 443 are allowed');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) throw new Error('Private address');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error(`Domain ${host} does not resolve`); });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('Private or reserved address');
  return u;
}

/**
 * @returns {Promise<{url,status,headers,body,bytes,ms,redirects,ok}>}
 */
async function safeFetch(url, { method = 'GET', timeout = 15000, maxBytes = 3 * 1024 * 1024, browser = false, maxRedirects = 6, accept, raw = false } = {}) {
  const started = Date.now();
  const redirects = [];
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertPublic(current);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(1000, timeout - (Date.now() - started)));
    let res;
    try {
      res = await fetch(current, {
        method,
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': browser ? BROWSER_UA : UA,
          Accept: accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-IN,en;q=0.9',
        },
      });
    } catch (e) {
      clearTimeout(timer);
      throw new Error(e.name === 'AbortError' ? `Timed out after ${Math.round(timeout / 1000)}s` : (e.cause && e.cause.code) || e.message);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      clearTimeout(timer);
      try { await res.body?.cancel(); } catch (_) { /* ignore */ }
      const next = new URL(res.headers.get('location'), current).href;
      redirects.push({ from: current, to: next, status: res.status });
      current = next;
      continue;
    }
    const headers = {};
    res.headers.forEach((v, k) => { headers[k] = headers[k] ? `${headers[k]}, ${v}` : v; });
    if (typeof res.headers.getSetCookie === 'function') headers['set-cookie-list'] = res.headers.getSetCookie();
    let body = '';
    let bytes = 0;
    if (method !== 'HEAD' && res.body) {
      const reader = res.body.getReader();
      const chunks = [];
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > maxBytes) { try { await reader.cancel(); } catch (_) { /* ignore */ } break; }
          chunks.push(value);
        }
      } catch (e) {
        if (!chunks.length) { clearTimeout(timer); throw new Error(e.name === 'AbortError' ? 'Timed out while downloading' : e.message); }
      }
      const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      body = raw ? buf : buf.toString('utf8');
    }
    clearTimeout(timer);
    return { url: current, status: res.status, ok: res.status >= 200 && res.status < 300, headers, body, bytes, ms: Date.now() - started, redirects };
  }
  throw new Error('Too many redirects');
}

/** Quick status check (HEAD, falls back to GET). */
async function probe(url, timeout = 8000) {
  try {
    let r = await safeFetch(url, { method: 'HEAD', timeout });
    if (r.status === 405 || r.status === 403 || r.status === 501) r = await safeFetch(url, { timeout, maxBytes: 64 * 1024 });
    return { url, status: r.status, final: r.url };
  } catch (e) {
    return { url, status: 0, error: e.message };
  }
}

/** TLS certificate details for a host (port 443). */
function tlsInfo(host, timeout = 8000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout }, () => {
        const c = sock.getPeerCertificate();
        const out = {
          ok: true,
          authorized: sock.authorized,
          authError: sock.authorizationError ? String(sock.authorizationError) : null,
          protocol: sock.getProtocol(),
          validTo: c && c.valid_to ? new Date(c.valid_to).toISOString() : null,
          validFrom: c && c.valid_from ? new Date(c.valid_from).toISOString() : null,
          issuer: c && c.issuer ? (c.issuer.O || c.issuer.CN || '') : '',
          subject: c && c.subject ? c.subject.CN || '' : '',
          altNames: c && c.subjectaltname ? c.subjectaltname : '',
        };
        out.daysLeft = out.validTo ? Math.floor((new Date(out.validTo) - Date.now()) / 864e5) : null;
        sock.end();
        finish(out);
      });
      sock.on('error', (e) => finish({ ok: false, error: e.message }));
      sock.on('timeout', () => { sock.destroy(); finish({ ok: false, error: 'TLS timeout' }); });
    } catch (e) { finish({ ok: false, error: e.message }); }
  });
}

/** Normalise user input into a URL + domain, or throw a friendly error. */
function normaliseTarget(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Enter a website address, for example example.com');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch (_) { throw new Error('That does not look like a website address.'); }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const testHost = config.allowPrivateTargets && /^(localhost|127\.0\.0\.1)$/.test(host);
  if (!testHost && !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) && !/^xn--/.test(host)) throw new Error('Enter a public domain name, for example example.com');
  if (!testHost && net.isIP(host)) throw new Error('Enter a domain name, not an IP address.');
  if (testHost) return { url: `${u.protocol}//${u.host}${u.pathname}`, domain: u.host, host: u.host };
  const domain = host.replace(/^www\./, '');
  return { url: `${u.protocol}//${host}${u.pathname === '/' ? '/' : u.pathname}`, domain, host };
}

module.exports = { safeFetch, probe, tlsInfo, assertPublic, normaliseTarget, isPrivateIp, UA };
