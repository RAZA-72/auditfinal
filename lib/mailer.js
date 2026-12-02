'use strict';
/** SMTP email (Nodemailer). Without SMTP settings nothing breaks: mails are logged (and saved to ./outbox locally). */
const fs = require('fs');
const path = require('path');
const config = require('./config');

let transport = null;
const configured = () => !!(config.smtp.host && config.smtp.user && config.smtp.pass && config.smtp.fromEmail);

function getTransport() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transport;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout(title, bodyHtml) {
  const site = config.siteUrl();
  return `<!doctype html><html><body style="margin:0;background:#f6f3f8;font-family:Arial,Helvetica,sans-serif;color:#1c1428">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:12px;border:1px solid #eadff0" cellpadding="0" cellspacing="0">
<tr><td style="background:#1c0a26;border-radius:12px 12px 0 0;padding:18px 24px;color:#fff;font-size:18px;font-weight:bold">${esc(config.brand.name)}</td></tr>
<tr><td style="padding:24px"><h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eadff0;font-size:12px;color:#675f73">${esc(config.brand.company)} &middot; <a href="${site}" style="color:#6a2379">${esc(site.replace(/^https?:\/\//, ''))}</a></td></tr>
</table></td></tr></table></body></html>`;
}

async function sendMail({ to, subject, html, text, attachments, replyTo }) {
  const msg = {
    from: `"${config.smtp.fromName}" <${config.smtp.fromEmail}>`,
    to, subject, html, text, attachments, replyTo,
  };
  if (!configured()) {
    console.warn(`[mail] SMTP not configured - not sent: "${subject}" -> ${to}`);
    if (!config.onVercel) {
      try {
        const dir = path.join(process.cwd(), 'outbox');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${Date.now()}-${String(to).replace(/[^a-z0-9@.]/gi, '_')}.html`), `<!-- ${subject} -->\n${html}`);
      } catch (_) { /* ignore */ }
    }
    return { sent: false, reason: 'smtp_not_configured' };
  }
  try {
    const info = await getTransport().sendMail(msg);
    return { sent: true, id: info.messageId };
  } catch (e) {
    console.error('[mail] send failed:', e.message);
    return { sent: false, reason: e.message };
  }
}

const templates = {
  otp(name, code, purpose) {
    const what = purpose === 'reset' ? 'reset your password' : 'verify your email';
    return {
      subject: `${code} is your ${config.brand.name} code`,
      text: `Hi ${name || 'there'},\n\nYour code to ${what} is ${code}. It expires in 15 minutes.\n\nIf you did not ask for this, ignore this email.`,
      html: layout('Your verification code', `<p>Hi ${esc(name || 'there')},</p><p>Use this code to ${what}:</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:bold;background:#f6eefa;border-radius:8px;padding:14px;text-align:center;margin:16px 0">${esc(code)}</p>
<p style="color:#675f73;font-size:13px">It expires in 15 minutes. If you did not ask for this, you can ignore this email.</p>`),
    };
  },
  report(name, audit, link) {
    const cats = ['Speed', 'UI / UX', 'Technology', 'SEO', 'Security', 'Social'];
    const rows = (audit.scores || []).map((s, i) => `<tr><td style="padding:6px 0">${cats[i]}</td><td style="padding:6px 0;text-align:right;font-weight:bold;color:${s >= 80 ? '#1f8f5c' : s >= 50 ? '#8d3aa0' : '#cf3b3a'}">${s ?? '-'}</td></tr>`).join('');
    const top = (audit.issues || []).filter((x) => x.pri === 'high').slice(0, 5).map((x) => `<li style="margin-bottom:6px">${esc(x.t)}</li>`).join('');
    return {
      subject: `Audit report: ${audit.domain} scored ${audit.avg}/100`,
      text: `Hi ${name || 'there'},\n\nYour audit of ${audit.domain} is ready. Overall score: ${audit.avg}/100.\n\nOpen the full report: ${link}\n\nThe PDF is attached.`,
      html: layout(`${audit.domain}: ${audit.avg}/100`, `<p>Hi ${esc(name || 'there')}, your website audit is ready. The PDF report is attached.</p>
<table width="100%" style="font-size:14px;border-top:1px solid #eadff0;border-bottom:1px solid #eadff0;margin:12px 0">${rows}</table>
${top ? `<p style="margin:16px 0 6px"><b>Fix these first</b></p><ul style="padding-left:18px;margin:0">${top}</ul>` : ''}
<p style="margin:20px 0"><a href="${esc(link)}" style="background:#6a2379;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block">Open the full report</a></p>`),
    };
  },
  receipt(name, pay) {
    return {
      subject: `Payment received: Rs ${pay.amount} for a website audit`,
      text: `Hi ${name || 'there'},\n\nWe received Rs ${pay.amount} (GST included). Payment ID: ${pay.paymentId}. One audit credit has been added to your account.`,
      html: layout('Payment received', `<p>Hi ${esc(name || 'there')}, thank you. One audit credit has been added to your account.</p>
<table width="100%" style="font-size:14px;margin:12px 0">
<tr><td style="padding:4px 0;color:#675f73">Amount (GST included)</td><td style="text-align:right"><b>&#8377;${esc(pay.amount)}</b></td></tr>
<tr><td style="padding:4px 0;color:#675f73">Payment ID</td><td style="text-align:right">${esc(pay.paymentId)}</td></tr>
<tr><td style="padding:4px 0;color:#675f73">Order ID</td><td style="text-align:right">${esc(pay.orderId)}</td></tr>
<tr><td style="padding:4px 0;color:#675f73">Date</td><td style="text-align:right">${esc(new Date(pay.paidAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}</td></tr></table>`),
    };
  },
  contact(f) {
    return {
      subject: `[Contact] ${f.topic || 'General'} - ${f.name}`,
      text: `${f.name} <${f.email}>\nCompany: ${f.company || '-'}\nTopic: ${f.topic || '-'}\n\n${f.message}`,
      html: layout('New contact message', `<p><b>${esc(f.name)}</b> &lt;${esc(f.email)}&gt;<br>Company: ${esc(f.company || '-')}<br>Topic: ${esc(f.topic || '-')}</p><p style="white-space:pre-wrap">${esc(f.message)}</p>`),
    };
  },
};

async function verify() {
  if (!configured()) return { ok: false, reason: 'SMTP_HOST / SMTP_USER / SMTP_PASS / SMTP_FROM_EMAIL not set' };
  try { await getTransport().verify(); return { ok: true }; } catch (e) { return { ok: false, reason: e.message }; }
}

module.exports = { sendMail, templates, configured, verify, esc };
