'use strict';
/**
 * All settings come from environment variables (Vercel: Project -> Settings -> Environment Variables,
 * locally: a .env file read by server.js). Nothing secret is ever sent to the browser.
 */
const env = process.env;

const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const num = (v, d) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : d);
const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const onVercel = !!env.VERCEL;

const siteUrl = () => {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/+$/, '');
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  return `http://localhost:${env.PORT || 3000}`;
};

module.exports = {
  onVercel,
  siteUrl,
  brand: {
    name: env.BRAND_NAME || 'Milleniance Audit',
    company: env.BRAND_COMPANY || 'Milleniance Softnet Pvt Ltd',
    supportEmail: env.SUPPORT_EMAIL || env.SMTP_FROM_EMAIL || env.SMTP_USER || 'hello@milleniance.com',
  },

  // Session cookie signing. MUST be a long random string in production.
  sessionSecret: env.SESSION_SECRET || '',
  sessionDays: num(env.SESSION_DAYS, 30),

  // Storage: "blob" (Vercel private Blob, JSON files) or "fs" (./data folder). Auto when empty.
  storage: (env.STORAGE_DRIVER || '').toLowerCase() || (onVercel || env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID ? 'blob' : 'fs'),
  dataDir: env.DATA_DIR || require('path').join(process.cwd(), 'data'),

  // Pricing (India only, INR, GST-inclusive)
  priceInr: num(env.PRICE_INR, 99),
  freeAudits: num(env.FREE_AUDITS, 1),
  adminEmails: list(env.ADMIN_EMAILS), // free unlimited audits for the owners
  indiaOnly: bool(env.INDIA_ONLY, true),

  // Audit
  maxPages: Math.min(Math.max(num(env.AUDIT_MAX_PAGES, 6), 1), 15),
  domainCooldownMin: num(env.DOMAIN_COOLDOWN_MINUTES, 10), // same user, same domain: no double-charging by accident

  // Google PageSpeed Insights
  googleApiKey: env.GOOGLE_API_KEY || env.PAGESPEED_API_KEY || '',

  // Anthropic Claude (UI/UX review)
  anthropicKey: env.ANTHROPIC_API_KEY || '',
  anthropicModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  // Used automatically if the main model name is not available on your API account.
  anthropicFallbackModel: env.ANTHROPIC_FALLBACK_MODEL || 'claude-sonnet-4-5',

  // Razorpay (LIVE or TEST keys - TEST keys never charge real money)
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID || '',
    keySecret: env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || '',
  },

  // SMTP
  smtp: {
    host: env.SMTP_HOST || '',
    port: num(env.SMTP_PORT, 465),
    secure: env.SMTP_SECURE !== undefined ? bool(env.SMTP_SECURE, true) : num(env.SMTP_PORT, 465) === 465,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    fromEmail: env.SMTP_FROM_EMAIL || env.SMTP_USER || '',
    fromName: env.SMTP_FROM_NAME || env.BRAND_NAME || 'Milleniance Audit',
    adminInbox: env.CONTACT_INBOX || env.SMTP_FROM_EMAIL || env.SMTP_USER || '',
  },

  // Endpoints (overridable for automated tests only)
  psiEndpoint: env.PSI_ENDPOINT || 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed',
  anthropicBase: env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
  razorpayBase: env.RAZORPAY_API_BASE || 'https://api.razorpay.com',
  // Local testing against http://localhost sites. Ignored on Vercel.
  allowPrivateTargets: !onVercel && bool(env.ALLOW_PRIVATE_TARGETS, false),

  // Show OTP codes in the API response when SMTP is not configured (local testing only).
  devShowOtp: !onVercel && bool(env.DEV_SHOW_OTP, true),
};
