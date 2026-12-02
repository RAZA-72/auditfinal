'use strict';
/** UI/UX review by Anthropic Claude: looks at the real mobile + desktop screenshots and the page structure. */
const config = require('../config');

const TOOL = {
  name: 'report_ux',
  description: 'Return the UI/UX review of the website.',
  input_schema: {
    type: 'object',
    properties: {
      score: { type: 'integer', minimum: 0, maximum: 100, description: 'Overall UI/UX score. 90+ excellent, 75-89 good, 50-74 needs work, below 50 poor.' },
      summary: { type: 'string', description: 'Two plain-English sentences a business owner understands.' },
      strengths: { type: 'array', items: { type: 'string' }, maxItems: 4 },
      findings: {
        type: 'array',
        maxItems: 8,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'The problem, specific to this site, max 90 characters.' },
            why: { type: 'string', description: 'Business impact in one sentence.' },
            fix: { type: 'string', description: 'Concrete fix a developer can do, one or two sentences.' },
            priority: { type: 'string', enum: ['high', 'med', 'low'] },
            effort: { type: 'string', enum: ['Easy', 'Medium', 'Hard'] },
          },
          required: ['title', 'why', 'fix', 'priority', 'effort'],
        },
      },
    },
    required: ['score', 'summary', 'findings'],
  },
};

function imageBlock(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl || '');
  return m ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } : null;
}

async function call(model, body, timeout) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(`${config.anthropicBase}/v1/messages`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ ...body, model }),
    });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, json: j };
  } finally { clearTimeout(t); }
}

/**
 * @returns {Promise<{ok, score, summary, strengths, findings, model} | {ok:false, error}>}
 */
async function reviewUx({ domain, mobileShot, desktopShot, home, a11yFails = [] }) {
  if (!config.anthropicKey) return { ok: false, error: 'ANTHROPIC_API_KEY is not set' };
  const images = [imageBlock(mobileShot), imageBlock(desktopShot)].filter(Boolean);
  const facts = {
    domain,
    title: home.title, metaDescription: home.desc, h1: home.h1,
    navigation: home.nav, buttonsAndCtas: home.buttons,
    forms: (home.forms || []).map((f) => ({ inputs: f.inputs, method: f.method })),
    phoneLinks: home.telLinks, whatsappLinks: home.whatsapp, emailLinks: home.mailLinks, searchBox: home.hasSearch,
    viewportMeta: home.viewport || '(missing)', popupLikeElements: home.popups, images: home.images, wordsOnPage: home.words,
    lighthouseAccessibilityFailures: a11yFails.slice(0, 12),
    visibleTextSample: (home.textSample || '').slice(0, 1800),
  };
  const text = `You are a senior UI/UX auditor reviewing ${domain} for an Indian business audience.
${images.length ? `Image 1 is the MOBILE first screen${images.length > 1 ? ', image 2 is the DESKTOP first screen' : ''} (captured by Google Lighthouse).` : 'No screenshot was available: judge from the page facts only and keep the score conservative.'}
Page facts (JSON):
${JSON.stringify(facts)}

Judge: clarity of the value proposition above the fold, visual hierarchy, readability and contrast, mobile layout and tap targets, call-to-action visibility, trust signals (contact details, reviews, certifications), navigation, intrusive pop-ups, and how easy it is to enquire or buy.
Rules: report only problems you can actually see or infer from the facts. Be specific to this site (quote real button or heading text). Do not invent analytics data. Each fix must be practical. Return 3 to 8 findings ordered by business impact. Call the report_ux tool.`;

  const body = {
    max_tokens: 2000,
    temperature: 0.2,
    tools: [TOOL],
    tool_choice: { type: 'tool', name: 'report_ux' },
    messages: [{ role: 'user', content: [...images, { type: 'text', text }] }],
  };

  const models = [config.anthropicModel, config.anthropicFallbackModel].filter((m, i, a) => m && a.indexOf(m) === i);
  let lastErr = '';
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { status, json } = await call(model, body, 80000);
        if (status === 200) {
          const tu = (json.content || []).find((c) => c.type === 'tool_use');
          if (!tu || !tu.input) { lastErr = 'Claude returned no structured result'; break; }
          const inp = tu.input;
          return {
            ok: true,
            model,
            score: Math.max(0, Math.min(100, Math.round(Number(inp.score) || 0))),
            summary: String(inp.summary || '').slice(0, 600),
            strengths: (inp.strengths || []).map(String).slice(0, 4),
            findings: (inp.findings || []).slice(0, 8).map((f) => ({
              title: String(f.title || '').slice(0, 140),
              why: String(f.why || '').slice(0, 300),
              fix: String(f.fix || '').slice(0, 400),
              priority: ['high', 'med', 'low'].includes(f.priority) ? f.priority : 'med',
              effort: ['Easy', 'Medium', 'Hard'].includes(f.effort) ? f.effort : 'Medium',
            })).filter((f) => f.title),
          };
        }
        const type = json && json.error && json.error.type;
        lastErr = `${status} ${type || ''} ${(json && json.error && json.error.message) || ''}`.trim();
        if (status === 404 || type === 'not_found_error') break; // try the fallback model
        if (status === 401 || status === 403 || status === 400) return { ok: false, error: lastErr };
        await new Promise((r) => setTimeout(r, 3000)); // 429 / 5xx / overloaded: wait and retry once
      } catch (e) {
        lastErr = e.name === 'AbortError' ? 'Claude timed out' : e.message;
      }
    }
  }
  return { ok: false, error: lastErr.slice(0, 300) };
}

module.exports = { reviewUx };
