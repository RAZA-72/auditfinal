'use strict';
/** Razorpay: Rs 99 per audit (INR only). Orders API + Checkout + signature check + webhook. Idempotent credits. */
const crypto = require('crypto');
const config = require('./config');
const store = require('./store');
const auth = require('./auth');
const { fail } = require('./http');

const orderKey = (id) => `orders/${String(id).replace(/[^a-zA-Z0-9_]/g, '')}.json`;
const configured = () => !!(config.razorpay.keyId && config.razorpay.keySecret);
const mode = () => (config.razorpay.keyId.startsWith('rzp_live_') ? 'live' : config.razorpay.keyId.startsWith('rzp_test_') ? 'test' : 'unknown');

async function rzp(method, path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(`${config.razorpayBase}/v1${path}`, {
      method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j.error && j.error.description) || `Razorpay HTTP ${r.status}`;
      const e = new Error(msg); e.status = r.status; e.body = j;
      throw e;
    }
    return j;
  } finally { clearTimeout(timer); }
}

async function createOrder(user, domain) {
  if (!configured()) fail(503, 'Payments are not set up yet. Please contact us.');
  const amount = Math.round(config.priceInr * 100);
  const receipt = `ma_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  let order;
  try {
    order = await rzp('POST', '/orders', {
      amount, currency: 'INR', receipt,
      notes: { email: user.email, domain: domain || '', product: 'website-audit' },
    });
  } catch (e) {
    console.error('[pay] order failed:', e.message);
    fail(502, 'Could not start the payment. Please try again in a minute.');
  }
  await store.put(orderKey(order.id), {
    orderId: order.id, email: auth.normEmail(user.email), amount, currency: 'INR', domain: domain || '',
    status: 'created', credited: false, createdAt: new Date().toISOString(),
  });
  await store.update(auth.userKey(user.email), (u) => (u ? { ...u, pendingOrders: [order.id, ...(u.pendingOrders || [])].slice(0, 10) } : undefined));
  return {
    keyId: config.razorpay.keyId,
    orderId: order.id,
    amount,
    currency: 'INR',
    name: config.brand.name,
    description: `Website audit${domain ? ` - ${domain}` : ''}`,
    prefill: { name: user.name || '', email: user.email, contact: user.phone || '' },
  };
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Give exactly one audit credit for a paid order, no matter how many times
 * (browser verify + webhook + retries) this is called.
 */
async function grantCredit(orderId, paymentId, source) {
  let first = false;
  const order = await store.update(orderKey(orderId), (o) => {
    if (!o) return undefined;
    if (o.status === 'paid' && o.paymentId && o.paymentId !== paymentId) return undefined; // already paid with another payment
    if (o.status === 'paid' && o.credited) return undefined;
    if (o.status !== 'paid') first = true;
    return { ...o, status: 'paid', paymentId, paidAt: o.paidAt || new Date().toISOString(), source: o.source || source };
  });
  if (!order) return { ok: false, reason: 'unknown order' };
  if (order.paymentId !== paymentId) return { ok: false, reason: 'order already paid by another payment' };
  if (order.credited) return { ok: true, already: true, order };

  let user = null;
  await store.update(auth.userKey(order.email), (u) => {
    if (!u) return undefined;
    user = u;
    const pays = u.payments || [];
    if (pays.some((p) => p.paymentId === paymentId)) return undefined; // idempotent
    return {
      ...u,
      credits: (u.credits || 0) + 1,
      payments: [{ paymentId, orderId, amount: order.amount / 100, at: order.paidAt }, ...pays].slice(0, 200),
    };
  });
  const fin = await store.update(orderKey(orderId), (o) => ({ ...o, credited: true, creditedAt: new Date().toISOString() }));
  if (first && user) {
    const mailer = require('./mailer');
    const tm = mailer.templates.receipt(user.name, { amount: order.amount / 100, paymentId, orderId, paidAt: order.paidAt });
    mailer.sendMail({ to: user.email, ...tm }).catch(() => {});
  }
  return { ok: true, order: fin };
}

/** Called by the browser after Razorpay Checkout succeeds. */
async function verifyCheckout(user, body) {
  const orderId = body.razorpay_order_id; const paymentId = body.razorpay_payment_id; const sig = body.razorpay_signature;
  if (!orderId || !paymentId || !sig) fail(400, 'Payment details are missing.');
  const expected = crypto.createHmac('sha256', config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (!safeEq(expected, sig)) fail(400, 'Payment signature did not match. If money was deducted it will be credited automatically or refunded by Razorpay.');
  const order = await store.read(orderKey(orderId));
  if (!order) fail(404, 'Order not found.');
  if (order.email !== auth.normEmail(user.email)) fail(403, 'This payment belongs to another account.');
  // Double-check with Razorpay (amount, currency, status) and capture if needed.
  let p;
  try { p = await rzp('GET', `/payments/${encodeURIComponent(paymentId)}`); } catch (e) { fail(502, 'Could not confirm the payment with Razorpay. Refresh in a minute; it will be credited automatically.'); }
  if (p.order_id !== orderId || p.currency !== 'INR' || Number(p.amount) !== order.amount) fail(400, 'Payment does not match the order.');
  if (p.status === 'authorized') {
    try { p = await rzp('POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: order.amount, currency: 'INR' }); } catch (e) {
      if (!/already been captured/i.test(e.message)) fail(502, 'Payment is authorised but could not be captured yet. It will be credited automatically.');
      p.status = 'captured';
    }
  }
  if (p.status !== 'captured') fail(402, `Payment status is "${p.status}". Please try again.`);
  return grantCredit(orderId, paymentId, 'checkout');
}

/** Razorpay webhook (payment.captured / order.paid / payment.authorized). */
async function webhook(rawBody, signature) {
  if (!config.razorpay.webhookSecret) return { ignored: 'no webhook secret' };
  const expected = crypto.createHmac('sha256', config.razorpay.webhookSecret).update(rawBody).digest('hex');
  if (!signature || !safeEq(expected, signature)) fail(400, 'Invalid signature');
  let ev;
  try { ev = JSON.parse(rawBody.toString('utf8')); } catch (_) { fail(400, 'Invalid JSON'); }
  const pay = ev.payload && ev.payload.payment && ev.payload.payment.entity;
  if (!pay || !pay.order_id) return { ignored: ev.event };
  const order = await store.read(orderKey(pay.order_id));
  if (!order) return { ignored: 'unknown order' };
  if (Number(pay.amount) !== order.amount || pay.currency !== 'INR') return { ignored: 'amount mismatch' };
  if (ev.event === 'payment.authorized' && pay.status === 'authorized') {
    try { await rzp('POST', `/payments/${encodeURIComponent(pay.id)}/capture`, { amount: order.amount, currency: 'INR' }); } catch (_) { /* captured elsewhere */ }
    return grantCredit(pay.order_id, pay.id, 'webhook');
  }
  if (['payment.captured', 'order.paid'].includes(ev.event)) return grantCredit(pay.order_id, pay.id, 'webhook');
  return { ignored: ev.event };
}

/** Safety net: when the user opens the dashboard, credit any order paid at Razorpay but never confirmed. */
async function reconcile(user) {
  if (!configured()) return 0;
  const recent = (user.pendingOrders || []).slice(0, 5);
  let n = 0;
  for (const id of recent) {
    const o = await store.read(orderKey(id));
    if (!o || o.credited || Date.now() - new Date(o.createdAt).getTime() > 3 * 864e5) continue;
    try {
      const r = await rzp('GET', `/orders/${encodeURIComponent(id)}/payments`);
      const paid = (r.items || []).find((p) => p.status === 'captured' && Number(p.amount) === o.amount && p.currency === 'INR');
      if (paid) { await grantCredit(id, paid.id, 'reconcile'); n += 1; }
    } catch (_) { /* try later */ }
  }
  return n;
}

module.exports = { createOrder, verifyCheckout, webhook, grantCredit, reconcile, configured, mode, orderKey };
