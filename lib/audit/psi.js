'use strict';
/** Google PageSpeed Insights (Lighthouse in Google's cloud) - speed, accessibility, best practices, SEO, screenshot. */
const config = require('../config');

const CAT_KEYS = { performance: 'performance', accessibility: 'accessibility', 'best-practices': 'bestPractices', seo: 'seo' };

const strip = (s) => String(s || '')
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\s*Learn (more|how)[^.]*\.?/gi, '')
  .replace(/\s+/g, ' ')
  .trim();

function evidence(details) {
  const items = (details && Array.isArray(details.items) ? details.items : []).slice(0, 4);
  return items.map((it) => {
    const v = it.url || (it.source && it.source.url) || (it.node && (it.node.selector || it.node.snippet)) || it.label || it.entity || '';
    return typeof v === 'string' ? v.slice(0, 160) : (v && v.text) ? String(v.text).slice(0, 160) : '';
  }).filter(Boolean);
}

function compact(json, strategy) {
  const lh = json.lighthouseResult || {};
  const audits = lh.audits || {};
  const cats = lh.categories || {};
  const scores = {};
  Object.entries(CAT_KEYS).forEach(([k, out]) => {
    if (cats[k] && typeof cats[k].score === 'number') scores[out] = Math.round(cats[k].score * 100);
  });
  const m = (id) => {
    const a = audits[id];
    return a ? { value: a.numericValue ?? null, display: a.displayValue || '', score: a.score } : null;
  };
  const metrics = {
    fcp: m('first-contentful-paint'), lcp: m('largest-contentful-paint'), tbt: m('total-blocking-time'),
    cls: m('cumulative-layout-shift'), si: m('speed-index'), tti: m('interactive'), ttfb: m('server-response-time'),
  };
  const le = json.loadingExperience && json.loadingExperience.metrics ? json.loadingExperience : (json.originLoadingExperience || {});
  const fm = le.metrics || {};
  const f = (k) => (fm[k] ? { p75: fm[k].percentile, cat: fm[k].category } : null);
  const field = fm && Object.keys(fm).length ? {
    origin: le === json.originLoadingExperience,
    overall: le.overall_category || null,
    lcp: f('LARGEST_CONTENTFUL_PAINT_MS'), inp: f('INTERACTION_TO_NEXT_PAINT'), cls: f('CUMULATIVE_LAYOUT_SHIFT_SCORE'),
    fcp: f('FIRST_CONTENTFUL_PAINT_MS'), ttfb: f('EXPERIMENTAL_TIME_TO_FIRST_BYTE'),
  } : null;

  const failed = [];
  const seen = new Set();
  Object.entries(cats).forEach(([catId, cat]) => {
    (cat.auditRefs || []).forEach((ref) => {
      if (ref.group === 'metrics' || ref.group === 'hidden' || seen.has(ref.id)) return;
      const a = audits[ref.id];
      if (!a || a.score === null || a.score === undefined) return;
      if (!['binary', 'numeric', 'metricSavings'].includes(a.scoreDisplayMode)) return;
      if (a.score >= 0.9) return;
      seen.add(ref.id);
      const d = a.details || {};
      failed.push({
        id: ref.id,
        cat: CAT_KEYS[catId] || catId,
        title: strip(a.title),
        desc: strip(a.description).slice(0, 400),
        display: a.displayValue || '',
        score: a.score,
        weight: ref.weight || 0,
        savingsMs: Math.round(d.overallSavingsMs || (a.metricSavings && (a.metricSavings.LCP || a.metricSavings.FCP || a.metricSavings.TBT)) || 0),
        savingsBytes: Math.round(d.overallSavingsBytes || 0),
        evidence: evidence(d),
      });
    });
  });

  const libs = audits['js-libraries'] && audits['js-libraries'].details && Array.isArray(audits['js-libraries'].details.items)
    ? audits['js-libraries'].details.items.map((i) => ({ name: (i.name || '').toString(), version: i.version || null })).filter((x) => x.name)
    : [];
  const shot = audits['final-screenshot'] && audits['final-screenshot'].details ? audits['final-screenshot'].details.data : null;

  return {
    ok: true,
    strategy,
    lhVersion: lh.lighthouseVersion || '',
    finalUrl: lh.finalDisplayedUrl || lh.finalUrl || json.id || '',
    runWarnings: (lh.runWarnings || []).slice(0, 3).map(strip),
    scores,
    metrics,
    field,
    failed,
    libraries: libs,
    screenshot: shot && shot.length < 400000 ? shot : null,
  };
}

async function runPsi(url, strategy = 'mobile', { categories = ['performance', 'accessibility', 'best-practices', 'seo'], timeout = 110000 } = {}) {
  const qs = new URLSearchParams({ url, strategy, locale: 'en' });
  categories.forEach((c) => qs.append('category', c));
  if (config.googleApiKey) qs.set('key', config.googleApiKey);
  const endpoint = `${config.psiEndpoint}?${qs}`;
  let lastErr = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(endpoint, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      const j = await r.json().catch(() => ({}));
      clearTimeout(timer);
      if (r.ok && j.lighthouseResult) return compact(j, strategy);
      lastErr = (j.error && j.error.message) || `HTTP ${r.status}`;
      // 400 = Lighthouse could not load the page; retrying will not help
      if (r.status === 400 || r.status === 403) break;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e.name === 'AbortError' ? 'PageSpeed timed out' : e.message;
    }
    await new Promise((res) => setTimeout(res, 2500));
  }
  return { ok: false, strategy, error: lastErr.replace(/key=[^&\s]+/g, 'key=***').slice(0, 300) };
}

module.exports = { runPsi, strip };
