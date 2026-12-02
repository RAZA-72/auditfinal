'use strict';
/**
 * The whole API is one Vercel Function (vercel.json rewrites /api/* here).
 * One function = one cold start, shared module cache, and it stays inside the Hobby plan limits.
 */
const router = require('../lib/routes');
const { send, HttpError } = require('../lib/http');

module.exports = async function handler(req, res) {
  // Vercel passes the original path in the rewrite query (?__p=...), locally req.url is the real path.
  const u = new URL(req.url, 'http://x');
  const p = u.searchParams.get('__p');
  const pathname = p !== null ? `/api/${p.replace(/^\/+/, '')}` : u.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const handled = await router.handle(req, res, pathname.replace(/\/+$/, '') || '/');
    if (!handled) send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
    console.error('[api]', req.method, pathname, e && e.stack ? e.stack : e);
    return send(res, 500, { error: 'Something went wrong on our side. Please try again.' });
  }
};
