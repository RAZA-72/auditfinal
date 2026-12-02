'use strict';
/**
 * Audit jobs that fit serverless time limits.
 *
 * An audit is split into short steps. The browser calls POST /api/audits/:id/run in a loop;
 * each call runs the next pending step(s) under a lease (so two tabs never run the same step),
 * saves the result to the audit's JSON file and returns progress. If the tab is closed the
 * audit simply pauses and resumes when the report page is opened again.
 */
const crypto = require('crypto');
const config = require('../config');
const store = require('../store');

const STEPS = [
  ['collect', 'Reading pages, headers, robots.txt and sitemap'],
  ['psi', 'Measuring speed on mobile and desktop (Google PageSpeed)'],
  ['tech', 'Checking technology versions and known vulnerabilities'],
  ['ux', 'Reviewing UI/UX from real screenshots (Claude AI)'],
  ['finalize', 'Scoring, writing the report and emailing the PDF'],
];
const MAX_TRIES = 2;
const LEASE_MS = 290 * 1000;
const RUN_BUDGET_MS = 130 * 1000; // do not START a new step after this much time in one call

const auditKey = (id) => `audits/${id}.json`;
const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;

function blankSteps() {
  const s = {};
  STEPS.forEach(([k]) => { s[k] = { state: 'pending', tries: 0 }; });
  return s;
}

function nextStep(a) {
  for (const [k] of STEPS) {
    const st = a.steps[k];
    if (st.state === 'pending') return k;
    if (st.state === 'running') return k; // possibly stale: lease decides
  }
  return null;
}

/** Public view of an audit (no raw data). */
function view(a) {
  const steps = STEPS.map(([k, label]) => ({ key: k, label, state: a.steps[k].state, error: a.steps[k].state === 'error' ? a.steps[k].error : undefined }));
  const done = steps.filter((s) => s.state === 'done' || s.state === 'error').length;
  const out = {
    id: a.id, domain: a.domain, url: a.url, status: a.status, createdAt: a.createdAt, finishedAt: a.finishedAt || null,
    paid: !!a.paid, free: !!a.free, steps, progress: Math.round((done / steps.length) * 100),
    error: a.status === 'failed' ? a.error : undefined, refunded: !!a.refunded,
  };
  if (a.status === 'done' && a.result) {
    out.result = a.result;
    out.mail = a.mail || null;
  }
  return out;
}

/* ----------------------------------- steps ----------------------------------- */
const runners = {
  async collect(a) {
    const { collectSite } = require('./site');
    const site = await collectSite(a.url, config.maxPages);
    return { raw: { site } };
  },
  async psi(a) {
    const { runPsi } = require('./psi');
    const url = (a.raw.site && a.raw.site.finalUrl) || a.url;
    const [mobile, desktop] = await Promise.all([
      runPsi(url, 'mobile'),
      runPsi(url, 'desktop', { categories: ['performance', 'accessibility', 'best-practices', 'seo'] }),
    ]);
    if (!mobile.ok && !desktop.ok) {
      // keep going: the report still has five categories measured by us; speed is marked "estimated"
      return { raw: { mobile, desktop }, warn: `PageSpeed unavailable: ${mobile.error || desktop.error}` };
    }
    return { raw: { mobile, desktop } };
  },
  async tech(a) {
    const { enrich, addPsiVersions } = require('./tech');
    const det = (a.raw.site && a.raw.site.tech) || { versions: {} };
    const libs = [...((a.raw.mobile && a.raw.mobile.libraries) || []), ...((a.raw.desktop && a.raw.desktop.libraries) || [])];
    const versions = await enrich(addPsiVersions(det.versions || {}, libs));
    return { raw: { versions } };
  },
  async ux(a) {
    const { reviewUx } = require('./claude');
    const m = a.raw.mobile || {}; const d = a.raw.desktop || {};
    const a11yFails = [...(m.failed || []), ...(d.failed || [])].filter((f) => f.cat === 'accessibility').map((f) => f.title);
    const ux = await reviewUx({ domain: a.domain, mobileShot: m.screenshot, desktopShot: d.screenshot, home: (a.raw.site && a.raw.site.home) || {}, a11yFails: [...new Set(a11yFails)] });
    return { raw: { ux }, warn: ux.ok ? undefined : `AI review unavailable: ${ux.error}` };
  },
  async finalize(a) {
    const { analyze } = require('./analyze');
    const r = analyze({ site: a.raw.site, mobile: a.raw.mobile, desktop: a.raw.desktop, ux: a.raw.ux, versions: a.raw.versions });
    const s = a.raw.site || {}; const m = a.raw.mobile || {}; const d = a.raw.desktop || {}; const ux = a.raw.ux || {};
    const details = {
      finalUrl: s.finalUrl, host: s.host, pagesScanned: 1 + (s.pages || []).filter((p) => p.status).length, linksChecked: s.linksChecked || 0,
      speed: {
        mobile: m.ok ? { scores: m.scores, metrics: m.metrics, field: m.field } : { error: m.error },
        desktop: d.ok ? { scores: d.scores, metrics: d.metrics } : { error: d.error },
        lighthouse: m.lhVersion || d.lhVersion || '',
      },
      screenshots: { mobile: m.screenshot || null, desktop: d.screenshot || null },
      ux: ux.ok ? { summary: ux.summary, strengths: ux.strengths, score: ux.score } : { error: ux.error },
      tech: { found: (s.tech && s.tech.found) || [], versions: a.raw.versions || [] },
      security: {
        https: !!s.https,
        tls: s.tls ? { protocol: s.tls.protocol, issuer: s.tls.issuer, validTo: s.tls.validTo, daysLeft: s.tls.daysLeft, authorized: s.tls.authorized } : null,
        headers: Object.fromEntries(['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'server', 'x-powered-by'].map((k) => [k, (s.headers || {})[k] || null])),
      },
      seo: {
        title: s.home && s.home.title, desc: s.home && s.home.desc, h1: s.home && s.home.h1, robots: s.robots && { present: s.robots.present, disallowAll: s.robots.disallowAll },
        sitemap: s.sitemap && { present: s.sitemap.present, count: s.sitemap.count, url: s.sitemap.url },
        pages: [s.home, ...(s.pages || [])].filter(Boolean).map((p) => ({ url: p.url, status: p.status, title: p.title, desc: !!p.desc, h1: p.headings ? p.headings.h1 : null, words: p.words })),
      },
      social: { og: (s.home && s.home.og) || {}, twitter: (s.home && s.home.twitter) || {}, ogImage: s.ogImage || null, profiles: (s.home && s.home.social) || {} },
      notes: [a.steps.psi.warn, a.steps.ux.warn].filter(Boolean),
    };
    const result = { ...r, details, domain: a.domain, finishedAt: new Date().toISOString() };
    return { result };
  },
};

/** After finalize: drop bulky raw data (screenshots stay in result.details). */
function slim(a) {
  if (a.raw) {
    delete a.raw.mobile; delete a.raw.desktop; delete a.raw.ux;
    if (a.raw.site) { a.raw.site = { finalUrl: a.raw.site.finalUrl, host: a.raw.site.host }; }
  }
  return a;
}

async function refund(a, reason) {
  if (a.refunded) return;
  const auth = require('../auth');
  await store.update(auth.userKey(a.email), (u) => {
    if (!u) return undefined;
    const n = { ...u };
    if (a.free && !auth.isAdmin(u)) n.freeUsed = Math.max(0, (u.freeUsed || 0) - 1);
    if (a.paid) n.credits = (u.credits || 0) + 1;
    n.audits = (u.audits || []).map((x) => (x.id === a.id ? { ...x, status: 'failed' } : x));
    return n;
  });
  if (a.free && a.freeClaim) await store.del(a.freeClaim);
  await store.update(auditKey(a.id), (cur) => (cur ? { ...cur, refunded: true, refundReason: reason } : undefined));
}

async function indexUpdate(a) {
  const auth = require('../auth');
  await store.update(auth.userKey(a.email), (u) => {
    if (!u) return undefined;
    return { ...u, audits: (u.audits || []).map((x) => (x.id === a.id ? { ...x, status: a.status, avg: a.result ? a.result.avg : null, scores: a.result ? a.result.scores : null } : x)) };
  });
}

async function sendReport(a, user) {
  const mailer = require('../mailer');
  const { renderPdf } = require('../pdf');
  const link = `${config.siteUrl()}/report.html?id=${a.id}`;
  const pdf = await renderPdf({ ...a.result, domain: a.domain, id: a.id });
  const t = mailer.templates.report(user ? user.name : '', { ...a.result, domain: a.domain }, link);
  const r = await mailer.sendMail({ to: a.email, ...t, attachments: [{ filename: `website-audit-${a.domain}.pdf`, content: pdf, contentType: 'application/pdf' }] });
  return { sent: r.sent, reason: r.reason, at: new Date().toISOString() };
}

/**
 * Run pending steps for an audit, within the time budget of one serverless call.
 * @returns public view
 */
async function run(id, owner) {
  const started = Date.now();
  const holder = crypto.randomBytes(6).toString('hex');
  for (;;) {
    let stepName = null;
    // 1) acquire the lease for the next step
    const a = await store.update(auditKey(id), (cur) => {
      if (!cur) return undefined;
      if (owner && cur.email !== owner) return undefined;
      if (cur.status === 'done' || cur.status === 'failed') return undefined;
      const k = nextStep(cur);
      if (!k) {
        if (cur.result) return undefined;
        stepName = '__failed';
        return { ...cur, status: 'failed', error: 'The report could not be generated. Your audit credit has been returned.', finishedAt: new Date().toISOString(), lease: null };
      }
      const st = cur.steps[k];
      if (cur.lease && cur.lease.until > Date.now()) return undefined; // someone else is running a step
      const next = { ...cur, steps: { ...cur.steps } };
      if (st.state === 'running') next.steps[k] = { ...st, state: 'pending', tries: st.tries + 1, error: 'Step timed out' }; // stale lease
      const s2 = next.steps[k];
      if (s2.tries >= MAX_TRIES) {
        next.steps[k] = { ...s2, state: 'error' };
        next.lease = null;
        stepName = '__skip';
        return next;
      }
      next.steps[k] = { ...s2, state: 'running', at: Date.now() };
      next.status = 'running';
      next.lease = { holder, step: k, until: Date.now() + LEASE_MS };
      stepName = k;
      return next;
    });
    if (!a) return null;
    if (owner && a.email !== owner) return null;
    if (stepName === '__failed') {
      await refund(a, 'report failed');
      await indexUpdate(a);
      return view(await store.read(auditKey(id)));
    }
    if (!stepName) {
      // nothing to do now (finished, or another call holds the lease)
      return { ...view(a), busy: !!(a.lease && a.lease.until > Date.now() && a.status === 'running') };
    }
    if (stepName === '__skip') {
      const failedStep = Object.entries(a.steps).find(([, v]) => v.state === 'error');
      if (failedStep && failedStep[0] === 'collect') {
        const fin = await store.update(auditKey(id), (cur) => ({ ...cur, status: 'failed', error: cur.steps.collect.error || 'The website could not be read.', finishedAt: new Date().toISOString(), lease: null }));
        await refund(fin, 'collect failed');
        await indexUpdate(fin);
        return view(await store.read(auditKey(id)));
      }
      continue;
    }

    // 2) run it
    const t0 = Date.now();
    let out = null; let err = null;
    try { out = await runners[stepName](a); } catch (e) { err = e; }

    // 3) save
    const saved = await store.update(auditKey(id), (cur) => {
      if (!cur || !cur.lease || cur.lease.holder !== holder) return undefined; // lost the lease; drop result
      const next = { ...cur, steps: { ...cur.steps }, raw: { ...(cur.raw || {}) }, lease: null, updatedAt: new Date().toISOString() };
      const st = next.steps[stepName];
      if (err) {
        const tries = st.tries + 1;
        next.steps[stepName] = { ...st, state: tries >= MAX_TRIES ? 'error' : 'pending', tries, error: String(err.message || err).slice(0, 300), ms: Date.now() - t0 };
        if (stepName === 'collect' && tries >= MAX_TRIES) {
          next.status = 'failed';
          next.error = `We could not read ${cur.domain}: ${String(err.message || err).slice(0, 200)}`;
          next.finishedAt = new Date().toISOString();
        }
      } else {
        next.steps[stepName] = { ...st, state: 'done', ms: Date.now() - t0, warn: out.warn };
        if (out.raw) Object.assign(next.raw, out.raw);
        if (out.result) {
          next.result = out.result;
          next.status = 'done';
          next.finishedAt = out.result.finishedAt;
          slim(next);
        }
      }
      return next;
    });
    if (!saved) return view(await store.read(auditKey(id)));

    if (saved.status === 'failed') {
      await refund(saved, 'collect failed');
      await indexUpdate(saved);
      return view(await store.read(auditKey(id)));
    }
    if (saved.status === 'done') {
      await indexUpdate(saved);
      const auth = require('../auth');
      const user = await store.read(auth.userKey(saved.email));
      let mail;
      try { mail = await sendReport(saved, user); } catch (e) { mail = { sent: false, reason: e.message }; }
      const fin = await store.update(auditKey(id), (cur) => ({ ...cur, mail }));
      return view(fin);
    }
    if (Date.now() - started > RUN_BUDGET_MS) return view(saved);
  }
}

module.exports = { run, view, auditKey, newId, blankSteps, STEPS, sendReport, refund };
