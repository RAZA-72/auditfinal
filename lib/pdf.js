'use strict';
/** Server-side PDF report (PDFKit, pure JavaScript: works on Vercel). */
const path = require('path');
const fs = require('fs');
const config = require('./config');

const CATS = ['Speed', 'UI / UX', 'Technology', 'SEO', 'Security', 'Social media'];
const PURPLE = '#6a2379'; const INK = '#1c1428'; const MUTED = '#675f73'; const LINE = '#ece6f1';
const col = (v) => (v >= 80 ? '#1f8f5c' : v >= 50 ? '#8d3aa0' : '#cf3b3a');
const lab = (v) => (v >= 80 ? 'Good' : v >= 50 ? 'Fair' : 'Needs work');
// Standard PDF fonts only cover Latin-1: replace anything else so text never turns into garbage.
const t = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/₹/g, 'Rs ').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');

function dataUrlToBuf(d) {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(d || '');
  return m ? Buffer.from(m[2], 'base64') : null;
}

function renderPdf(report) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 60, bottom: 60, left: 50, right: 50 }, bufferPages: true, info: { Title: `Website audit - ${report.domain}`, Author: config.brand.name } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width; const M = 50; const CW = W - 2 * M;
    const logoPath = path.join(__dirname, '..', 'site', 'assets', 'img', 'logo.png');
    const logo = fs.existsSync(logoPath) ? logoPath : null;
    const date = new Date(report.finishedAt || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

    const header = () => {
      if (logo) { try { doc.image(logo, M, 22, { height: 24 }); } catch (_) { doc.font('Helvetica-Bold').fontSize(13).fillColor(PURPLE).text(config.brand.name, M, 26); } } else doc.font('Helvetica-Bold').fontSize(13).fillColor(PURPLE).text(config.brand.name, M, 26);
      doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`Website audit report  |  ${date}`, M, 28, { width: CW, align: 'right' });
      doc.rect(M, 50, CW, 0.8).fill(PURPLE);
      doc.fillColor(INK);
    };
    doc.on('pageAdded', () => { header(); doc.y = 66; });
    header();
    doc.y = 70;

    // Title + overall
    doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(t(report.domain), M, 72, { width: CW - 120 });
    doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`Overall score ${report.avg} / 100 (${lab(report.avg)}). ${report.details ? `${report.details.pagesScanned} page(s) scanned, ${report.details.linksChecked} links checked.` : ''}`, M, doc.y + 4, { width: CW - 120 });
    const cx = W - M - 45; const cy = 100;
    doc.circle(cx, cy, 38).fill(col(report.avg));
    doc.font('Helvetica-Bold').fontSize(26).fillColor('#ffffff').text(String(report.avg), cx - 38, cy - 13, { width: 76, align: 'center' });
    doc.font('Helvetica').fontSize(7.5).text('OVERALL', cx - 38, cy + 15, { width: 76, align: 'center' });

    // Category bars
    let y = 160;
    report.scores.forEach((s, i) => {
      doc.font('Helvetica').fontSize(10).fillColor(INK).text(CATS[i] + (report.estimated && report.estimated.includes(i) ? ' *' : ''), M, y, { width: 110 });
      doc.roundedRect(M + 115, y + 2, CW - 165, 8, 4).fill(LINE);
      doc.roundedRect(M + 115, y + 2, Math.max(8, (CW - 165) * s / 100), 8, 4).fill(col(s));
      doc.font('Helvetica-Bold').fontSize(10).fillColor(col(s)).text(String(s), W - M - 40, y, { width: 40, align: 'right' });
      y += 20;
    });
    if (report.estimated && report.estimated.length) { doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text('* Estimated from our own checks because an external measurement was not available for this run.', M, y); y += 12; }

    // Summary
    const issues = report.issues || [];
    const hi = issues.filter((x) => x.pri === 'high').length; const easy = issues.filter((x) => x.eff === 'Easy').length;
    const best = report.scores.indexOf(Math.max(...report.scores)); const worst = report.scores.indexOf(Math.min(...report.scores));
    y += 8;
    doc.roundedRect(M, y, CW, 58, 6).fill('#f6eefa');
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Summary', M + 12, y + 9);
    doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(t(`Strongest area: ${CATS[best]} (${report.scores[best]}). Weakest: ${CATS[worst]} (${report.scores[worst]}). ${issues.length} findings, ${hi} high priority, ${easy} quick to fix. ${report.details && report.details.ux && report.details.ux.summary ? report.details.ux.summary : ''}`), M + 12, y + 24, { width: CW - 24, height: 32, ellipsis: true });
    y += 70;

    // Screenshots
    const shots = report.details && report.details.screenshots ? report.details.screenshots : {};
    const mob = dataUrlToBuf(shots.mobile); const desk = dataUrlToBuf(shots.desktop);
    if (mob || desk) {
      const imgs = [];
      try { if (mob) imgs.push([doc.openImage(mob), M, 110]); } catch (_) { /* unreadable */ }
      try { if (desk) imgs.push([doc.openImage(desk), mob ? M + 130 : M, CW - 130]); } catch (_) { /* unreadable */ }
      if (imgs.length) {
        doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('First screen as visitors see it', M, y); y += 16;
        imgs.forEach(([img, x, w]) => doc.image(img, x, y, { fit: [w, 200] }));
        y += 208;
      }
    }

    // Speed metrics
    const sp = report.details && report.details.speed;
    if (sp && sp.mobile && sp.mobile.metrics) {
      if (y > 640) { doc.addPage(); y = doc.y; }
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Core Web Vitals (lab test, Google Lighthouse)', M, y); y += 16;
      const rows = [['Metric', 'Mobile', 'Desktop'], ['Largest Contentful Paint', 'lcp'], ['Cumulative Layout Shift', 'cls'], ['Total Blocking Time', 'tbt'], ['First Contentful Paint', 'fcp'], ['Speed Index', 'si']];
      rows.forEach((r, i) => {
        const vals = i === 0 ? [r[1], r[2]] : [sp.mobile.metrics[r[1]], sp.desktop && sp.desktop.metrics ? sp.desktop.metrics[r[1]] : null].map((m) => (m ? m.display || '-' : '-'));
        doc.font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(i === 0 ? MUTED : INK);
        doc.text(r[0], M, y, { width: 200 }); doc.text(t(vals[0]), M + 220, y, { width: 120 }); doc.text(t(vals[1]), M + 350, y, { width: 120 });
        y += 14;
      });
      y += 8;
    }

    // Findings
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text('Findings, ranked by impact', M, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text('High priority first, quick wins first within each level.', M, doc.y + 2);
    doc.moveDown(0.6);
    issues.forEach((x) => {
      const pc = x.pri === 'high' ? '#cf3b3a' : x.pri === 'med' ? '#8d3aa0' : '#1f8f5c';
      const titleH = doc.font('Helvetica-Bold').fontSize(10).heightOfString(t(x.t), { width: CW - 62 });
      const body = `${x.why} Fix: ${x.fix}`;
      const bodyH = doc.font('Helvetica').fontSize(8.8).heightOfString(t(body), { width: CW - 62 });
      const evH = x.ev ? Math.min(x.ev.length, 3) * 10 : 0;
      const need = titleH + bodyH + evH + 26;
      if (doc.y + need > doc.page.height - 70) doc.addPage();
      const top = doc.y;
      doc.roundedRect(M, top + 1, 48, 13, 3).fill(pc);
      doc.font('Helvetica-Bold').fontSize(7).fillColor('#ffffff').text(x.pri === 'med' ? 'MEDIUM' : x.pri.toUpperCase(), M, top + 4.5, { width: 48, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(t(x.t), M + 60, top, { width: CW - 62 });
      doc.font('Helvetica').fontSize(8.8).fillColor(MUTED).text(t(body), M + 60, doc.y + 2, { width: CW - 62 });
      if (x.ev) x.ev.slice(0, 3).forEach((e) => doc.font('Courier').fontSize(7.5).fillColor(MUTED).text(t(e).slice(0, 110), M + 60, doc.y + 1, { width: CW - 62, lineBreak: false }));
      doc.font('Helvetica').fontSize(8).fillColor(PURPLE).text(`${CATS[x.c]}  |  Effort: ${x.eff}`, M + 60, doc.y + 3, { width: CW - 62 });
      doc.y += 9;
      doc.rect(M, doc.y - 4, CW, 0.5).fill(LINE);
    });

    // Roadmap
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text('90-day roadmap', M, doc.y);
    doc.moveDown(0.5);
    const plan = [
      ['Weeks 1-2: quick wins', issues.filter((x) => x.eff === 'Easy')],
      ['Days 15-45: build', issues.filter((x) => x.eff === 'Medium' && x.pri !== 'low')],
      ['Days 46-90: improve', issues.filter((x) => x.eff === 'Hard' || (x.eff === 'Medium' && x.pri === 'low'))],
    ];
    plan.forEach(([h, list]) => {
      if (doc.y > doc.page.height - 120) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor(PURPLE).text(h, M, doc.y + 4);
      doc.font('Helvetica').fontSize(9).fillColor(INK);
      (list.length ? list : [{ t: 'Nothing needed in this stage.' }]).forEach((x) => doc.text(t(`-  ${x.t}`), M + 8, doc.y + 2, { width: CW - 8 }));
      doc.moveDown(0.6);
    });

    // Technology
    const tech = report.details && report.details.tech;
    if (tech && (tech.found.length || tech.versions.length)) {
      if (doc.y > doc.page.height - 160) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text('Technology detected', M, doc.y + 10);
      doc.font('Helvetica').fontSize(9).fillColor(INK).text(t(tech.found.map((f) => `${f.name} (${f.category})`).join(',  ') || '-'), M, doc.y + 4, { width: CW });
      tech.versions.forEach((v) => {
        const st = v.status === 'eol' ? 'END OF LIFE' : v.status === 'current' ? 'up to date' : v.status === 'unknown' ? 'status unknown' : `latest ${v.latest}`;
        doc.text(t(`-  ${v.name} ${v.version}: ${st}${v.vulns && v.vulns.length ? ` - known vulnerabilities: ${v.vulns.join('; ')}` : ''}`), M + 8, doc.y + 2, { width: CW - 8 });
      });
    }

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor('#939598').text(t(`${config.brand.name}  |  ${report.domain}  |  Automated, passive audit of public data. Advisory only.`), M, doc.page.height - 38, { width: CW - 40, lineBreak: false });
      doc.text(`${i + 1} / ${range.count}`, W - M - 40, doc.page.height - 38, { width: 40, align: 'right', lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

module.exports = { renderPdf };
