'use strict';
/**
 * Turns the raw measurements into six category scores and a ranked list of findings.
 * Categories: 0 Speed, 1 UI/UX, 2 Technology, 3 SEO, 4 Security, 5 Social.
 * Finding shape (used by the website and the PDF): { c, pri, t, why, fix, eff, ev? }
 */
const C = { SPEED: 0, UX: 1, TECH: 2, SEO: 3, SEC: 4, SOCIAL: 5 };
const CAT_NAMES = ['Speed', 'UI / UX', 'Technology', 'SEO', 'Security', 'Social media'];

/* Fixes for the most common Lighthouse audits (PageSpeed). Unknown ids get a generic fix. */
const LH = {
  'render-blocking-resources': ['Medium', 'Inline the critical CSS, load the rest with media/preload, and add defer to scripts that are not needed for the first screen.'],
  'render-blocking-insight': ['Medium', 'Inline the critical CSS, load the rest with media/preload, and add defer to scripts that are not needed for the first screen.'],
  'unused-javascript': ['Medium', 'Remove unused plugins and libraries, split bundles by page, and load third-party widgets only where they are used.'],
  'unused-css-rules': ['Medium', 'Remove unused CSS (theme/plugin styles you do not use) or generate page-level critical CSS.'],
  'modern-image-formats': ['Easy', 'Serve images as WebP or AVIF (most image plugins and CDNs can convert automatically).'],
  'uses-optimized-images': ['Easy', 'Compress images (target under 150 KB for photos) before uploading or with an optimisation plugin.'],
  'offscreen-images': ['Easy', 'Add loading="lazy" to images below the first screen.'],
  'uses-responsive-images': ['Medium', 'Serve resized images with srcset/sizes so phones do not download desktop-sized files.'],
  'image-delivery-insight': ['Easy', 'Compress images, serve WebP/AVIF and size them to the space they are shown in.'],
  'efficient-animated-content': ['Easy', 'Replace large GIFs with MP4/WebM video.'],
  'uses-text-compression': ['Easy', 'Enable Brotli or Gzip compression on the server or CDN.'],
  'document-latency-insight': ['Medium', 'Enable compression, avoid redirects on the first request and speed up the server response (caching, better hosting, CDN).'],
  'server-response-time': ['Medium', 'Add full-page caching (LiteSpeed Cache / WP Rocket / Redis), upgrade hosting or put a CDN in front of the site.'],
  redirects: ['Easy', 'Link directly to the final URL so the browser does not follow extra redirects.'],
  'uses-long-cache-ttl': ['Easy', 'Set long Cache-Control max-age (for example one year) on versioned CSS, JS, fonts and images.'],
  'cache-insight': ['Easy', 'Set long Cache-Control max-age (for example one year) on versioned CSS, JS, fonts and images.'],
  'total-byte-weight': ['Medium', 'Reduce page weight: compress images, remove unused scripts and fonts, and lazy-load media.'],
  'dom-size': ['Hard', 'Simplify the page structure: fewer nested wrappers, paginate long lists and remove hidden duplicate menus.'],
  'dom-size-insight': ['Hard', 'Simplify the page structure: fewer nested wrappers, paginate long lists and remove hidden duplicate menus.'],
  'bootup-time': ['Medium', 'Reduce JavaScript: remove unused plugins and delay chat, analytics and social widgets until after load.'],
  'mainthread-work-breakdown': ['Medium', 'Reduce JavaScript and complex CSS work on load; delay non-essential scripts.'],
  'third-party-summary': ['Medium', 'Delay or remove heavy third-party scripts (chat, maps, social embeds) until the user interacts.'],
  'third-parties-insight': ['Medium', 'Delay or remove heavy third-party scripts (chat, maps, social embeds) until the user interacts.'],
  'largest-contentful-paint-element': ['Medium', 'Make the hero image/heading load first: preload it, do not lazy-load it, and compress it.'],
  'lcp-discovery-insight': ['Easy', 'Preload the hero image, add fetchpriority="high" and remove loading="lazy" from it.'],
  'lcp-phases-insight': ['Medium', 'Speed up the largest element: faster server response, preload the hero image and avoid render-blocking resources.'],
  'prioritize-lcp-image': ['Easy', 'Preload the hero image and add fetchpriority="high".'],
  'layout-shifts': ['Medium', 'Reserve space for images, ads and embeds (width/height or aspect-ratio) and avoid inserting content above existing content.'],
  'cls-culprits-insight': ['Medium', 'Reserve space for images, ads and embeds (width/height or aspect-ratio) and load web fonts with font-display: swap.'],
  'unsized-images': ['Easy', 'Add width and height attributes to every image.'],
  'font-display': ['Easy', 'Add font-display: swap to @font-face rules (for Google Fonts add &display=swap).'],
  'font-display-insight': ['Easy', 'Add font-display: swap to @font-face rules (for Google Fonts add &display=swap).'],
  'unminified-javascript': ['Easy', 'Minify JavaScript files (build step or optimisation plugin).'],
  'unminified-css': ['Easy', 'Minify CSS files (build step or optimisation plugin).'],
  'legacy-javascript': ['Medium', 'Stop shipping old-browser polyfills to modern browsers (update the build target).'],
  'legacy-javascript-insight': ['Medium', 'Stop shipping old-browser polyfills to modern browsers (update the build target).'],
  'duplicated-javascript': ['Medium', 'Remove duplicate copies of the same library loaded by different plugins.'],
  'duplicated-javascript-insight': ['Medium', 'Remove duplicate copies of the same library loaded by different plugins.'],
  'uses-rel-preconnect': ['Easy', 'Add <link rel="preconnect"> for the most important third-party origins (fonts, CDN).'],
  'network-dependency-tree-insight': ['Medium', 'Shorten chains of critical requests: preconnect to key origins and inline or preload critical files.'],
  'forced-reflow-insight': ['Hard', 'Avoid JavaScript that reads layout (offsetWidth etc.) right after changing styles.'],
  'non-composited-animations': ['Medium', 'Animate only transform and opacity.'],
  'viewport-insight': ['Easy', 'Use <meta name="viewport" content="width=device-width, initial-scale=1">.'],
  'color-contrast': ['Easy', 'Darken light-grey text or lighten backgrounds so text meets a 4.5:1 contrast ratio.'],
  'link-name': ['Easy', 'Give every link readable text or an aria-label (icon-only links need one).'],
  'button-name': ['Easy', 'Give every button readable text or an aria-label.'],
  label: ['Easy', 'Add a visible <label> (or aria-label) to every form field.'],
  'target-size': ['Easy', 'Make buttons and links at least 44 x 44 px and space them apart on mobile.'],
  'tap-targets': ['Easy', 'Make buttons and links at least 44 x 44 px and space them apart on mobile.'],
  'heading-order': ['Easy', 'Use headings in order (H1, then H2, then H3) without skipping levels.'],
  'meta-viewport': ['Easy', 'Remove user-scalable=no / maximum-scale so visitors can zoom.'],
  'link-in-text-block': ['Easy', 'Underline links inside paragraphs so they are not identified by colour only.'],
  'frame-title': ['Easy', 'Add a title attribute to every iframe (maps, videos).'],
  'aria-allowed-attr': ['Easy', 'Remove ARIA attributes that are not allowed on these elements.'],
  'select-name': ['Easy', 'Add a label to every dropdown.'],
  'image-redundant-alt': ['Easy', 'Do not repeat the surrounding text in image alt text.'],
  'link-text': ['Easy', 'Replace "click here" / "read more" with descriptive link text.'],
  'crawlable-anchors': ['Easy', 'Use real href URLs on links instead of javascript: or empty hrefs.'],
  'is-crawlable': ['Easy', 'Remove the noindex directive (meta robots or X-Robots-Tag) from pages that should appear in Google.'],
  'http-status-code': ['Medium', 'Make sure the page returns HTTP 200.'],
  'robots-txt': ['Easy', 'Fix the syntax errors in robots.txt.'],
  hreflang: ['Medium', 'Fix the hreflang tags so each points to a valid page and language code.'],
  canonical: ['Easy', 'Point the canonical tag to the page itself (absolute URL) or to the true original.'],
  'errors-in-console': ['Medium', 'Fix the JavaScript errors shown in the browser console (broken plugins, missing files).'],
  deprecations: ['Medium', 'Update code and plugins that use deprecated browser APIs before browsers remove them.'],
  'inspector-issues': ['Medium', 'Fix the issues listed in Chrome DevTools > Issues (cookies, mixed content, CORS).'],
  'image-aspect-ratio': ['Easy', 'Show images at their natural aspect ratio (fix width/height or object-fit).'],
  'image-size-responsive': ['Easy', 'Upload images large enough for high-density screens (2x the display size).'],
  doctype: ['Easy', 'Add <!DOCTYPE html> as the first line of the page.'],
  charset: ['Easy', 'Declare <meta charset="utf-8"> near the top of <head>.'],
  'valid-source-maps': ['Easy', 'Publish source maps for large first-party scripts, or ignore if not needed.'],
  'third-party-cookies': ['Medium', 'Reduce third-party cookies (Chrome is restricting them); review embeds and trackers.'],
  'paste-preventing-inputs': ['Easy', 'Allow pasting into password and email fields.'],
  'geolocation-on-start': ['Easy', 'Ask for location only after the user clicks something that needs it.'],
  'notification-on-start': ['Easy', 'Ask for notification permission only after a user action.'],
};
const LH_SECURITY = new Set(['is-on-https', 'redirects-http', 'csp-xss', 'has-hsts', 'origin-isolation', 'clickjacking-mitigation', 'trusted-types-xss', 'no-vulnerable-libraries']);
// PageSpeed audits that duplicate our own checks (keep ours, they carry better advice)
const LH_DUP = { 'meta-description': 'seo:desc', 'document-title': 'seo:title', 'image-alt': 'seo:alt', 'html-has-lang': 'seo:lang', 'csp-xss': 'sec:csp', 'has-hsts': 'sec:hsts', 'clickjacking-mitigation': 'sec:xfo', 'is-on-https': 'sec:mixed', 'redirects-http': 'sec:httpredirect', 'structured-data': 'seo:jsonld', 'is-crawlable': 'seo:noindex' };

function penaltyScore(findings, { high = 14, med = 7, low = 3, floor = 5 } = {}) {
  const p = findings.reduce((s, f) => s + (f.pri === 'high' ? high : f.pri === 'med' ? med : low), 0);
  return Math.max(floor, Math.min(100, 100 - p));
}

function analyze({ site, mobile, desktop, ux, versions }) {
  const findings = [];
  const keys = new Set();
  const add = (c, pri, key, t, why, fix, eff = 'Easy', ev) => {
    if (key && keys.has(key)) return;
    if (key) keys.add(key);
    findings.push({ c, pri, t, why, fix, eff, ...(ev && ev.length ? { ev: ev.slice(0, 4) } : {}) });
  };
  const home = site.home || {};
  const h = site.headers || {};
  const pages = [home, ...(site.pages || []).filter((p) => p && p.status >= 200 && p.status < 300 && p.title !== undefined)];

  /* --------------------------------- SECURITY --------------------------------- */
  if (!site.https) add(C.SEC, 'high', 'sec:https', 'The website is not served over HTTPS', 'Browsers label it "Not secure" and Google ranks it lower; form data travels unencrypted.', 'Install a free SSL certificate (Let\'s Encrypt / cPanel AutoSSL) and redirect every http:// URL to https://.', 'Easy');
  const hc = site.httpCheck || {};
  if (site.https && hc.finalUrl && !/^https:/i.test(hc.finalUrl)) add(C.SEC, 'high', 'sec:httpredirect', 'http:// version does not redirect to https://', 'Visitors who type the address without https stay on an insecure connection, and Google sees two copies of the site.', 'Add a permanent (301) redirect from http:// to https:// in .htaccess, the server config or your CDN.', 'Easy');
  const tls = site.tls || {};
  if (site.https && tls.ok) {
    if (tls.authorized === false) add(C.SEC, 'high', 'sec:cert', 'SSL certificate is not trusted', `Browsers may show a full-page warning (${tls.authError || 'certificate error'}).`, 'Reissue the certificate for this exact domain (include www and non-www) and install the full certificate chain.', 'Easy');
    if (tls.daysLeft !== null && tls.daysLeft < 0) add(C.SEC, 'high', 'sec:certexp', 'SSL certificate has expired', 'Every visitor sees a security warning and most will leave.', 'Renew the certificate now and turn on auto-renewal.', 'Easy');
    else if (tls.daysLeft !== null && tls.daysLeft < 14) add(C.SEC, 'high', 'sec:certexp', `SSL certificate expires in ${tls.daysLeft} days`, 'When it lapses browsers show a "Not secure" warning.', 'Renew the certificate and enable auto-renewal (AutoSSL / certbot).', 'Easy');
    else if (tls.daysLeft !== null && tls.daysLeft < 30) add(C.SEC, 'med', 'sec:certexp', `SSL certificate expires in ${tls.daysLeft} days`, 'If auto-renewal fails the site will show a security warning.', 'Confirm auto-renewal is working, or renew manually this week.', 'Easy');
    if (tls.protocol && /TLSv1(\.0|\.1)?$/.test(tls.protocol)) add(C.SEC, 'high', 'sec:tlsold', `Outdated encryption protocol (${tls.protocol})`, 'Old TLS versions are insecure and blocked by modern browsers.', 'Enable TLS 1.2 and 1.3 only on the server/CDN.', 'Medium');
  }
  if (site.https && !h['strict-transport-security']) add(C.SEC, 'med', 'sec:hsts', 'HSTS header is missing', 'Without it a visitor on public Wi-Fi can be pushed onto an insecure connection.', 'Send Strict-Transport-Security: max-age=31536000; includeSubDomains (after confirming every subdomain works on HTTPS).', 'Easy');
  if (!h['content-security-policy']) add(C.SEC, 'med', 'sec:csp', 'No Content-Security-Policy header', 'A CSP is the main browser defence against injected scripts (XSS, card skimmers).', 'Start with Content-Security-Policy-Report-Only listing your script/style sources, then enforce it.', 'Medium');
  const csp = String(h['content-security-policy'] || '');
  if (!h['x-frame-options'] && !/frame-ancestors/i.test(csp)) add(C.SEC, 'med', 'sec:xfo', 'Site can be embedded in other sites (clickjacking)', 'Attackers can load your pages in a hidden frame to trick users into clicking.', 'Send X-Frame-Options: SAMEORIGIN (or CSP frame-ancestors \'self\').', 'Easy');
  if (!/nosniff/i.test(h['x-content-type-options'] || '')) add(C.SEC, 'low', 'sec:xcto', 'X-Content-Type-Options header is missing', 'Browsers may guess file types, which can be abused to run scripts.', 'Send X-Content-Type-Options: nosniff.', 'Easy');
  if (!h['referrer-policy']) add(C.SEC, 'low', 'sec:refpol', 'Referrer-Policy header is missing', 'Full page URLs (sometimes with private parameters) leak to other websites.', 'Send Referrer-Policy: strict-origin-when-cross-origin.', 'Easy');
  if (!h['permissions-policy']) add(C.SEC, 'low', 'sec:permpol', 'Permissions-Policy header is missing', 'Embedded scripts can request camera, microphone or location without limits.', 'Send Permissions-Policy: camera=(), microphone=(), geolocation=() (allow only what you use).', 'Easy');
  const leak = [h.server && /\d/.test(h.server) ? `Server: ${h.server}` : null, h['x-powered-by'] ? `X-Powered-By: ${h['x-powered-by']}` : null, h['x-aspnet-version'] ? `X-AspNet-Version: ${h['x-aspnet-version']}` : null].filter(Boolean);
  if (leak.length) add(C.SEC, 'low', 'sec:leak', 'Server software versions are publicly visible', 'Attackers use exact version numbers to look up known exploits.', 'Hide version headers (ServerTokens Prod / expose_php = Off / remove X-Powered-By).', 'Easy', leak);
  const badCookies = (site.cookies || []).filter((c) => site.https && (!/;\s*secure/i.test(c) || !/;\s*httponly/i.test(c) || !/;\s*samesite/i.test(c)))
    .map((c) => c.split('=')[0]).filter((n) => /sess|auth|token|login|ci_session|laravel|phpsessid|wordpress_logged/i.test(n));
  if (badCookies.length) add(C.SEC, 'med', 'sec:cookies', 'Session cookies are missing security flags', 'Without Secure, HttpOnly and SameSite, session cookies are easier to steal.', 'Set Secure; HttpOnly; SameSite=Lax on session and login cookies.', 'Easy', badCookies);
  const mixed = pages.flatMap((p) => p.mixed || []);
  if (mixed.length) add(C.SEC, 'high', 'sec:mixed', 'Insecure (http://) files on secure pages', 'Browsers block or warn about mixed content; images or scripts may not load and the padlock disappears.', 'Change these URLs to https:// (search-replace the database on WordPress).', 'Easy', mixed);
  const insecureForms = pages.flatMap((p) => (p.forms || []).filter((f) => f.insecure).map((f) => f.action));
  if (insecureForms.length) add(C.SEC, 'high', 'sec:forms', 'Forms send data over plain http://', 'Names, phone numbers or passwords are sent unencrypted.', 'Change the form action URLs to https://.', 'Easy', insecureForms);
  (versions || []).filter((v) => v.vulns && v.vulns.length).forEach((v) => add(C.SEC, 'high', `sec:vuln:${v.key}`, `${v.name} ${v.version} has known security vulnerabilities`, `Public advisories: ${v.vulns.join('; ')}.`, `Update ${v.name} to ${v.latest || 'the latest version'} and retest the pages that use it.`, 'Medium'));

  /* -------------------------------- TECHNOLOGY -------------------------------- */
  (versions || []).forEach((v) => {
    if (v.status === 'eol') add(C.TECH, 'high', `tech:eol:${v.key}`, `${v.name} ${v.version} is end-of-life`, `It no longer receives security fixes${v.eol && v.eol !== 'yes' ? ` (support ended ${v.eol})` : ''}.`, `Upgrade ${v.name} to a supported version${v.latest ? ` (latest ${v.latest})` : ''}; test on a staging copy first.`, v.key === 'php' || v.key === 'wordpress' ? 'Medium' : 'Hard');
    else if (v.status === 'major-behind') add(C.TECH, 'med', `tech:old:${v.key}`, `${v.name} ${v.version} is a major version behind (latest ${v.latest})`, 'Older major versions miss performance and security improvements and get harder to upgrade over time.', `Plan an upgrade of ${v.name} to ${v.latest}.`, 'Medium');
    else if (v.status === 'minor-behind' && ['wordpress', 'php', 'nginx', 'apache'].includes(v.key)) add(C.TECH, 'low', `tech:minor:${v.key}`, `${v.name} ${v.version} is not the latest release (${v.latest})`, 'Point releases usually contain security fixes.', `Update ${v.name} to ${v.latest}.`, 'Easy');
  });
  const techNames = (site.tech && site.tech.found ? site.tech.found : []).map((t) => t.name);
  if (techNames.includes('Universal Analytics (retired)')) add(C.TECH, 'med', 'tech:ua', 'Old Google Analytics (Universal Analytics) tag is still installed', 'Google stopped collecting data for Universal Analytics in 2023, so this tag records nothing.', 'Remove the UA- tag and install Google Analytics 4 (or confirm GA4 is already collecting).', 'Easy');
  if (!techNames.some((n) => /Analytics 4|Tag Manager|Clarity|Hotjar|Pixel/.test(n))) add(C.TECH, 'low', 'tech:noanalytics', 'No analytics detected', 'You cannot see where visitors come from or which pages bring enquiries.', 'Install Google Analytics 4 (free) and Google Search Console.', 'Easy');
  if (techNames.includes('jQuery') && techNames.some((n) => /React|Vue|Next|Nuxt|Angular/.test(n))) add(C.TECH, 'low', 'tech:mixedfw', 'jQuery is loaded alongside a modern framework', 'Two UI libraries mean extra JavaScript to download and run.', 'Remove jQuery if the remaining code no longer needs it.', 'Medium');
  if (home.scriptsCount > 30) add(C.TECH, 'low', 'tech:scripts', `${home.scriptsCount} separate script files on the home page`, 'Every extra script adds download and processing time, especially on phones.', 'Remove unused plugins and combine or defer the rest.', 'Medium');

  /* ----------------------------------- SEO ----------------------------------- */
  if (!home.title) add(C.SEO, 'high', 'seo:title', 'Home page has no <title>', 'The title is the blue link in Google results; without it Google invents one.', 'Write a unique 50-60 character title with your main service and city, e.g. "Brand | Service in City".', 'Easy');
  else if (home.title.length < 25 || home.title.length > 65) add(C.SEO, 'low', 'seo:titlelen', `Home page title is ${home.title.length} characters long`, home.title.length > 65 ? 'Google cuts long titles off in results.' : 'Short titles waste space that could describe your service.', 'Keep titles between 30 and 60 characters with the main keyword first.', 'Easy', [home.title]);
  if (!home.desc) add(C.SEO, 'med', 'seo:desc', 'Home page has no meta description', 'Google shows random page text instead of a persuasive summary, lowering clicks.', 'Add a 120-155 character meta description with a clear benefit and call to action.', 'Easy');
  else if (home.desc.length < 70 || home.desc.length > 165) add(C.SEO, 'low', 'seo:desclen', `Meta description is ${home.desc.length} characters`, 'Descriptions outside 70-160 characters are cut off or look thin in results.', 'Rewrite it to 120-155 characters.', 'Easy');
  if (!home.headings || !home.headings.h1) add(C.SEO, 'med', 'seo:h1', 'Home page has no H1 heading', 'The H1 tells Google and visitors what the page is about.', 'Add one H1 that states your main service, e.g. "Interior designers in Lucknow".', 'Easy');
  else if (home.headings.h1 > 1) add(C.SEO, 'low', 'seo:h1multi', `Home page has ${home.headings.h1} H1 headings`, 'Several H1s dilute the main topic of the page.', 'Keep one H1 and change the others to H2.', 'Easy', home.h1);
  if (/noindex/.test(home.robots || '') || /noindex/i.test(h['x-robots-tag'] || '')) add(C.SEO, 'high', 'seo:noindex', 'Home page tells Google not to index it (noindex)', 'The page cannot appear in Google search results.', 'Remove noindex from the meta robots tag / X-Robots-Tag header (WordPress: Settings > Reading > untick "Discourage search engines").', 'Easy');
  if (site.robots && site.robots.disallowAll) add(C.SEO, 'high', 'seo:robotsall', 'robots.txt blocks all search engines', '"Disallow: /" stops Google from crawling the whole site.', 'Remove "Disallow: /" from robots.txt.', 'Easy');
  else if (site.robots && !site.robots.present) add(C.SEO, 'low', 'seo:robots', 'No robots.txt file', 'Search engines get no crawl guidance or sitemap location.', 'Add a robots.txt with "User-agent: *", "Allow: /" and a Sitemap: line.', 'Easy');
  if (!site.sitemap || !site.sitemap.present) add(C.SEO, 'med', 'seo:sitemap', 'No XML sitemap found', 'Google discovers new and updated pages more slowly.', 'Generate sitemap.xml (Yoast / Rank Math / your framework), link it in robots.txt and submit it in Google Search Console.', 'Easy');
  if (!home.canonical) add(C.SEO, 'low', 'seo:canonical', 'No canonical tag on the home page', 'Duplicate URLs (with/without www, ?utm= links) can split ranking signals.', 'Add <link rel="canonical" href="https://yourdomain/"> to every page, pointing to itself.', 'Easy');
  else {
    try {
      const cu = new URL(home.canonical, site.finalUrl);
      if (cu.hostname.replace(/^www\./, '') !== site.host.replace(/^www\./, '')) add(C.SEO, 'med', 'seo:canonicalext', 'Canonical tag points to a different domain', 'Google may index the other domain instead of yours.', 'Point the canonical to this page on your own domain.', 'Easy', [home.canonical]);
    } catch (_) { /* malformed */ }
  }
  const imgs = pages.reduce((s, p) => s + (p.images || 0), 0);
  const noAlt = pages.reduce((s, p) => s + (p.imgNoAlt || 0), 0);
  if (noAlt > 0) add(C.SEO, noAlt / Math.max(1, imgs) > 0.3 ? 'med' : 'low', 'seo:alt', `${noAlt} of ${imgs} images have no alt text`, 'Google Images and screen readers cannot understand these images.', 'Add short, descriptive alt text to meaningful images (alt="" for decorative ones).', 'Easy');
  if (!home.lang) add(C.SEO, 'low', 'seo:lang', 'Page language is not declared', 'Search engines and screen readers may guess the wrong language.', 'Add lang="en" (or hi / en-IN) to the <html> tag.', 'Easy');
  if (!home.jsonld || !home.jsonld.length) add(C.SEO, 'low', 'seo:jsonld', 'No structured data (schema.org)', 'You miss rich results such as star ratings, FAQs and business details in Google.', 'Add LocalBusiness/Organization JSON-LD with name, address, phone, logo and opening hours.', 'Easy');
  else if (home.jsonld.includes('INVALID_JSON')) add(C.SEO, 'med', 'seo:jsonldbad', 'Structured data contains invalid JSON', 'Google ignores broken structured data.', 'Fix the JSON-LD block and test it in Google\'s Rich Results Test.', 'Easy');
  if (home.words && home.words < 250) add(C.SEO, 'low', 'seo:thin', `Home page has only about ${home.words} words of text`, 'Thin pages give Google little to rank and visitors little to trust.', 'Add useful text: services, areas served, proof (reviews, clients) and FAQs.', 'Medium');
  const titles = {}; const descs = {};
  pages.forEach((p) => { if (p.title) (titles[p.title] ||= []).push(p.url); if (p.desc) (descs[p.desc] ||= []).push(p.url); });
  const dupT = Object.entries(titles).filter(([, v]) => v.length > 1);
  if (dupT.length) add(C.SEO, 'med', 'seo:duptitle', `${dupT.reduce((s, [, v]) => s + v.length, 0)} pages share the same title`, 'Google cannot tell these pages apart and may show the wrong one.', 'Give every page a unique title describing that page.', 'Easy', dupT.flatMap(([, v]) => v));
  const dupD = Object.entries(descs).filter(([, v]) => v.length > 1);
  if (dupD.length) add(C.SEO, 'low', 'seo:dupdesc', 'Several pages share the same meta description', 'Duplicate descriptions reduce click-through from search results.', 'Write a unique description for each important page.', 'Easy', dupD.flatMap(([, v]) => v));
  const innerNoTitle = (site.pages || []).filter((p) => p.status >= 200 && p.status < 300 && p.title === '').map((p) => p.url);
  if (innerNoTitle.length) add(C.SEO, 'med', 'seo:innertitle', `${innerNoTitle.length} inner pages have no title`, 'These pages show poorly (or not at all) in Google.', 'Add a unique title to each page.', 'Easy', innerNoTitle);
  const innerNoDesc = (site.pages || []).filter((p) => p.status >= 200 && p.status < 300 && p.title !== undefined && !p.desc).map((p) => p.url);
  if (innerNoDesc.length) add(C.SEO, 'low', 'seo:innerdesc', `${innerNoDesc.length} inner pages have no meta description`, 'Google writes its own snippet, which usually converts worse.', 'Add a meta description to each important page.', 'Easy', innerNoDesc);
  const broken = (site.links || []);
  const brokenInt = broken.filter((l) => { try { return new URL(l.url).hostname.replace(/^www\./, '') === site.host.replace(/^www\./, ''); } catch (_) { return false; } });
  const brokenExt = broken.filter((l) => !brokenInt.includes(l));
  if (brokenInt.length) add(C.SEO, brokenInt.length > 2 ? 'high' : 'med', 'seo:broken', `${brokenInt.length} broken internal link${brokenInt.length > 1 ? 's' : ''}`, 'Visitors hit error pages and Google wastes crawl budget.', 'Fix or redirect (301) these URLs.', 'Easy', brokenInt.map((l) => `${l.url} (${l.status || l.error || 'no response'})`));
  if (brokenExt.filter((l) => l.status >= 400 && l.status !== 403 && l.status !== 429 && l.status !== 999).length) add(C.SEO, 'low', 'seo:brokenext', 'Broken links to other websites', 'Dead outbound links look neglected to visitors.', 'Update or remove these links.', 'Easy', brokenExt.map((l) => `${l.url} (${l.status})`));
  const ww = site.wwwCheck || {};
  if (ww.finalUrl && ww.status && ww.status < 400) {
    try { if (new URL(ww.finalUrl).hostname !== site.host) add(C.SEO, 'low', 'seo:www', `Both ${site.host} and ${ww.host} load without redirecting`, 'Two versions of the same site split ranking signals.', `301-redirect ${ww.host} to ${site.host} (or the other way round).`, 'Easy'); } catch (_) { /* ignore */ }
  }

  /* ---------------------------------- SOCIAL ---------------------------------- */
  const og = home.og || {}; const tw = home.twitter || {};
  if (!og.title) add(C.SOCIAL, 'med', 'soc:ogtitle', 'No Open Graph title (og:title)', 'WhatsApp, Facebook and LinkedIn previews fall back to a guessed title.', 'Add <meta property="og:title" content="..."> to every page.', 'Easy');
  if (!og.description) add(C.SOCIAL, 'med', 'soc:ogdesc', 'No Open Graph description (og:description)', 'Shared links show no summary, so fewer people tap them.', 'Add <meta property="og:description" content="..."> (under 160 characters).', 'Easy');
  if (!og.image && !tw.image) add(C.SOCIAL, 'high', 'soc:ogimg', 'No share image (og:image)', 'Links shared on WhatsApp, Facebook and LinkedIn appear without a picture and get far fewer clicks.', 'Create a 1200 x 630 px image and add <meta property="og:image" content="https://.../share.jpg">.', 'Easy');
  const oi = site.ogImage;
  if (oi) {
    if (!oi.status || oi.status >= 400) add(C.SOCIAL, 'high', 'soc:ogbroken', 'The share image does not load', 'Social networks show a blank preview.', 'Fix the og:image URL so it returns the image publicly over https.', 'Easy', [oi.url]);
    else {
      if (oi.w && oi.h && (oi.w < 600 || oi.h < 315)) add(C.SOCIAL, 'med', 'soc:ogsmall', `Share image is small (${oi.w} x ${oi.h} px)`, 'Small images show as a tiny thumbnail instead of a large preview card.', 'Use at least 1200 x 630 px.', 'Easy', [oi.url]);
      else if (oi.w && oi.h && Math.abs(oi.w / oi.h - 1.91) > 0.45) add(C.SOCIAL, 'low', 'soc:ogratio', `Share image ratio is ${oi.w} x ${oi.h}`, 'Previews crop images that are not about 1.91:1, cutting off text or logos.', 'Use a 1200 x 630 px image.', 'Easy', [oi.url]);
      if (oi.bytes && oi.bytes > 600 * 1024) add(C.SOCIAL, 'low', 'soc:ogheavy', `Share image is heavy (${Math.round(oi.bytes / 1024)} KB)`, 'WhatsApp often skips preview images that are too large.', 'Compress the share image to under 300 KB (JPEG/WebP).', 'Easy');
    }
  }
  if (og.image && !/^https?:\/\//i.test(og.image)) add(C.SOCIAL, 'med', 'soc:ogrel', 'Share image URL is relative', 'Facebook and WhatsApp need a full https:// URL and may ignore a relative one.', 'Use an absolute URL in og:image.', 'Easy', [og.image]);
  if (!og.url) add(C.SOCIAL, 'low', 'soc:ogurl', 'No og:url tag', 'Shares of the same page with tracking parameters are counted separately.', 'Add <meta property="og:url"> with the canonical URL.', 'Easy');
  if (!og.type || !og.site_name) add(C.SOCIAL, 'low', 'soc:ogtype', 'og:type or og:site_name is missing', 'Previews show less context about your brand.', 'Add og:type (website) and og:site_name (your brand).', 'Easy');
  if (!tw.card) add(C.SOCIAL, 'low', 'soc:twcard', 'No Twitter / X card tag', 'Links shared on X show as a plain link instead of a card with an image.', 'Add <meta name="twitter:card" content="summary_large_image">.', 'Easy');
  const socialLinks = Object.keys(home.social || {});
  if (!socialLinks.length) add(C.SOCIAL, 'low', 'soc:profiles', 'No links to your social media profiles', 'Visitors cannot find you on Instagram, LinkedIn or YouTube, a common trust check.', 'Add icons linking to your active profiles in the header or footer.', 'Easy');
  if (!home.favicon) add(C.SOCIAL, 'low', 'soc:favicon', 'No favicon declared', 'Browser tabs, bookmarks and Google mobile results show a blank icon.', 'Add <link rel="icon" href="/favicon.png"> (at least 48 x 48 px).', 'Easy');
  if (!home.appleIcon) add(C.SOCIAL, 'low', 'soc:apple', 'No apple-touch-icon', 'When saved to a phone home screen the site shows a screenshot instead of your logo.', 'Add <link rel="apple-touch-icon" href="/apple-touch-icon.png"> (180 x 180 px).', 'Easy');

  /* ----------------------------------- UI/UX ---------------------------------- */
  if (!home.viewport) add(C.UX, 'high', 'ux:viewport', 'Page is not set up for mobile screens', 'Phones show a zoomed-out desktop page that is hard to read and tap.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> and a responsive layout.', 'Medium');
  if (!home.telLinks && !home.whatsapp && !home.mailLinks && !(home.forms || []).length) add(C.UX, 'med', 'ux:contact', 'No one-tap way to call, WhatsApp or email from the home page', 'Mobile visitors who want to enquire have to search for contact details.', 'Add a click-to-call (tel:) button and a WhatsApp (wa.me) link in the header or a sticky bar.', 'Easy');
  if (ux && ux.ok) ux.findings.forEach((f, i) => add(C.UX, f.priority, `ux:ai:${i}`, f.title, f.why, f.fix, f.effort));

  /* ------------------------------ PageSpeed audits ------------------------------ */
  const psiFails = [];
  if (mobile && mobile.ok) psiFails.push(...mobile.failed.map((f) => ({ ...f, from: 'mobile' })));
  if (desktop && desktop.ok) desktop.failed.forEach((f) => { if (!psiFails.some((x) => x.id === f.id)) psiFails.push({ ...f, from: 'desktop' }); });
  psiFails.forEach((f) => {
    if (LH_DUP[f.id] && keys.has(LH_DUP[f.id])) return;
    let c;
    if (f.cat === 'performance') c = C.SPEED;
    else if (f.cat === 'accessibility') c = C.UX;
    else if (f.cat === 'seo') c = C.SEO;
    else c = LH_SECURITY.has(f.id) ? C.SEC : C.TECH;
    let pri;
    if (c === C.SPEED) pri = f.savingsMs >= 1000 || (f.score < 0.5 && f.weight > 0) ? 'high' : f.savingsMs >= 300 || f.score < 0.5 ? 'med' : 'low';
    else pri = f.weight >= 7 && f.score === 0 ? 'high' : f.weight >= 3 ? 'med' : 'low';
    const known = LH[f.id];
    const saving = f.savingsMs >= 100 ? ` Potential saving: about ${(f.savingsMs / 1000).toFixed(1)} s${f.from === 'mobile' ? ' on mobile' : ''}.` : f.savingsBytes > 50000 ? ` Potential saving: about ${Math.round(f.savingsBytes / 1024)} KB.` : '';
    const title = f.display && !/^\d+$/.test(f.display) ? `${f.title} (${f.display})` : f.title;
    add(c, pri, `lh:${f.id}`, title, (f.desc.split(/(?<=\.)\s/)[0] || f.desc) + saving, known ? known[1] : `Follow the guidance in Lighthouse for "${f.title}" and re-test.`, known ? known[0] : 'Medium', f.evidence);
  });

  /* -------------------------------- SPEED extras -------------------------------- */
  const mf = mobile && mobile.ok ? mobile.field : null;
  if (mf && mf.overall === 'SLOW') add(C.SPEED, 'high', 'speed:field', 'Real visitors on Chrome experience slow loading', `Google's field data (CrUX) rates this ${mf.origin ? 'site' : 'page'} as failing Core Web Vitals, which affects rankings.`, 'Fix the speed findings below, starting with the largest image and server response time; field data updates over 28 days.', 'Medium');
  if (!/br|gzip|deflate|zstd/i.test(h['content-encoding'] || '') && (site.bytes || 0) > 15000) add(C.SPEED, 'med', 'speed:compress', 'HTML is sent without compression', 'Uncompressed pages take longer to download on mobile data.', 'Enable Brotli or Gzip on the server (cPanel: Optimize Website) or CDN.', 'Easy');
  if (!(mobile && mobile.ok) && site.ms > 1500) add(C.SPEED, 'high', 'speed:ttfb', `Home page took ${(site.ms / 1000).toFixed(1)} s to download`, 'Slow pages lose visitors before they see anything.', 'Add page caching, a CDN, and review hosting performance.', 'Medium');

  /* ---------------------------------- scores ---------------------------------- */
  const of = (c) => findings.filter((f) => f.c === c);
  const ms = mobile && mobile.ok ? mobile.scores : {};
  const ds = desktop && desktop.ok ? desktop.scores : {};
  const blend = (a, b, wa) => (a === undefined ? b : b === undefined ? a : Math.round(a * wa + b * (1 - wa)));
  const scores = [];
  const estimated = [];
  // Speed
  if (ms.performance !== undefined) scores[C.SPEED] = blend(ms.performance, ds.performance, 0.6);
  else { scores[C.SPEED] = penaltyScore(of(C.SPEED), { high: 25, med: 12, low: 4 }); estimated.push(C.SPEED); }
  // UI/UX
  const a11y = blend(ms.accessibility, ds.accessibility, 0.6);
  if (ux && ux.ok) scores[C.UX] = blend(ux.score, a11y, 0.65);
  else { scores[C.UX] = blend(penaltyScore(of(C.UX)), a11y, 0.5); estimated.push(C.UX); }
  // Technology
  scores[C.TECH] = blend(penaltyScore(of(C.TECH), { high: 18, med: 9, low: 3 }), blend(ms.bestPractices, ds.bestPractices, 0.5), 0.6);
  // SEO
  scores[C.SEO] = blend(penaltyScore(of(C.SEO), { high: 16, med: 8, low: 3 }), blend(ms.seo, ds.seo, 0.5), 0.55);
  // Security & Social
  scores[C.SEC] = penaltyScore(of(C.SEC), { high: 18, med: 9, low: 3 });
  scores[C.SOCIAL] = penaltyScore(of(C.SOCIAL), { high: 22, med: 11, low: 4 });
  const fixed = scores.map((s) => Math.max(1, Math.min(100, Math.round(s))));
  const avg = Math.round(fixed.reduce((a, b) => a + b, 0) / fixed.length);

  const order = { high: 0, med: 1, low: 2 };
  const effOrder = { Easy: 0, Medium: 1, Hard: 2 };
  findings.sort((a, b) => order[a.pri] - order[b.pri] || effOrder[a.eff] - effOrder[b.eff] || a.c - b.c);
  return { scores: fixed, avg, issues: findings, estimated };
}

module.exports = { analyze, CAT_NAMES, penaltyScore };
