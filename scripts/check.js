'use strict';
/**
 * Checks every external service with the keys in .env (run on your computer):
 *   npm run check
 */
const fs = require('fs');
const path = require('path');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((l) => { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, ''); });
const config = require('../lib/config');
const line = (ok, name, msg) => console.log(`${ok ? '✓' : '✗'} ${name.padEnd(18)} ${msg}`);

(async () => {
  line(!!config.sessionSecret && config.sessionSecret.length >= 32, 'SESSION_SECRET', config.sessionSecret ? `${config.sessionSecret.length} characters` : 'missing (set a long random string)');
  try { const h = await require('../lib/store').health(); line(h.ok, 'Storage', `${h.driver} (${h.ms} ms)`); } catch (e) { line(false, 'Storage', e.message); }
  const m = await require('../lib/mailer').verify(); line(m.ok, 'SMTP', m.ok ? `${config.smtp.host}:${config.smtp.port} login OK` : m.reason);
  try {
    const r = await fetch(`${config.psiEndpoint}?url=https://example.com&strategy=mobile&category=performance${config.googleApiKey ? `&key=${config.googleApiKey}` : ''}`);
    const j = await r.json(); line(r.ok, 'PageSpeed', r.ok ? `OK (performance ${Math.round(j.lighthouseResult.categories.performance.score * 100)} for example.com)` : (j.error && j.error.message) || r.status);
  } catch (e) { line(false, 'PageSpeed', e.message); }
  if (!config.anthropicKey) line(false, 'Anthropic', 'ANTHROPIC_API_KEY missing (UI/UX will use automated checks only)');
  else {
    for (const model of [config.anthropicModel, config.anthropicFallbackModel]) {
      const r = await fetch(`${config.anthropicBase}/v1/models/${model}`, { headers: { 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01' } });
      line(r.ok, 'Anthropic', `${model}: ${r.ok ? 'available' : `HTTP ${r.status}`}`);
      if (r.ok) break;
    }
  }
  if (!config.razorpay.keyId) line(false, 'Razorpay', 'keys missing');
  else {
    const r = await fetch(`${config.razorpayBase}/v1/orders?count=1`, { headers: { Authorization: `Basic ${Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64')}` } });
    line(r.ok, 'Razorpay', r.ok ? `${config.razorpay.keyId.startsWith('rzp_live_') ? 'LIVE' : 'TEST'} keys work` : `HTTP ${r.status} (check key id / secret)`);
  }
  line(!!config.razorpay.webhookSecret, 'Razorpay webhook', config.razorpay.webhookSecret ? 'secret set' : 'RAZORPAY_WEBHOOK_SECRET missing (payments still work, webhook is the safety net)');
})();
