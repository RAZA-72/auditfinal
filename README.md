# Milleniance Audit

Website audit SaaS: **Speed, UI/UX, Technology, SEO, Security, Social** in one scan, with a ranked fix list,
a 90-day roadmap and a PDF report by email.

- **First audit free** for every account, then **₹99 per audit** (GST included) through **Razorpay**. India only.
- **No database.** Every record (user, audit, order) is a **JSON file**.
- Built for **Vercel** (push to GitHub, Vercel deploys). Also runs locally with `npm run dev`.

| Area | How it is measured |
|---|---|
| Speed | Google PageSpeed Insights (Lighthouse) on mobile + desktop, Core Web Vitals, CrUX real-user data |
| UI / UX | Anthropic Claude looks at the real mobile + desktop screenshots + page structure, plus Lighthouse accessibility |
| Technology | CMS / framework / server detection, versions checked live against npm and endoflife.date |
| SEO | Title, description, H1, canonical, robots, sitemap, structured data, duplicates, broken links (home + inner pages) |
| Security | SSL validity and expiry, HTTP to HTTPS redirect, security headers, cookie flags, mixed content, vulnerable libraries |
| Social | Open Graph / Twitter cards, share image size and loading, profile links, icons |

---

## 1. Deploy on Vercel (step by step)

1. **GitHub**: create a new private repo and push this folder (`git init && git add . && git commit -m "init" && git push`).
   `.env`, `data/` and `public/` are ignored on purpose.
2. **Vercel** → Add New → Project → import the repo. Framework preset: **Other**. Leave build settings as they are
   (`vercel.json` already sets them).
3. **Storage (the JSON files)**: Vercel project → **Storage** → Create → **Blob** → choose **Private** → connect it to the project.
   Vercel adds `BLOB_READ_WRITE_TOKEN` automatically. (Why: a deployed Vercel site's own disk is read-only and
   resets on every request, so files written there would disappear. Blob is Vercel's file storage; records stay plain JSON files.)
4. **Environment variables**: Settings → Environment Variables. Copy every line from `.env.example` and fill it in:
   `SITE_URL`, `SESSION_SECRET`, `GOOGLE_API_KEY`, `ANTHROPIC_API_KEY`, `SMTP_*`, `RAZORPAY_*`, `ADMIN_EMAILS`.
5. **Redeploy** (Deployments → ... → Redeploy) so the variables are used.
6. **Razorpay webhook**: Razorpay Dashboard → Webhooks → Add
   URL `https://YOUR-DOMAIN/api/pay/webhook`, events `payment.captured`, `order.paid`, `payment.authorized`, and the same secret as `RAZORPAY_WEBHOOK_SECRET`.
7. **Check**: open `https://YOUR-DOMAIN/api/health`. Every item should be `true` (and `razorpay: "test"` or `"live"`).
8. **Test with Razorpay TEST keys first** (`rzp_test_...`): sign up, verify the email code, run the free audit,
   then run a second audit and pay ₹99 with a test card / UPI `success@razorpay`. When everything works, switch to LIVE keys and redeploy.
9. Custom domain: Vercel → Settings → Domains (for example `audit.milleniance.com`), then update `SITE_URL`.

> **Vercel plan:** Vercel's Hobby (free) plan is for non-commercial use only. Because this site takes payments,
> use the **Pro** plan for the live product. Function time limit used here is 300 s, which works on both.

## 2. Run on your computer

```bash
npm install
cp .env.example .env      # fill in what you have; everything is optional locally
npm run build             # copies site/ to public/
npm run dev               # http://localhost:3000
```

Locally, data is saved in `./data/*.json`. Without SMTP the email code is shown on screen and emails are saved in `./outbox`.

```bash
npm test         # 57 end-to-end checks with fake website, PageSpeed, Claude and Razorpay (no internet needed)
npm run check    # tests your real keys: SMTP login, PageSpeed, Claude model, Razorpay keys
```

## 3. How it works

**Accounts**: sign up → 6-digit code by email (SMTP) → verified. Passwords are hashed with scrypt, login is a signed
HttpOnly cookie, 8 wrong passwords lock the account for 15 minutes, "Forgot password" uses an email code.

**Who pays what**
- First audit free per account. The free audit is also locked to the real inbox (Gmail dots and `+tags` count as the same
  person) and temporary-email domains are refused, so new accounts cannot farm free audits.
- After that the API answers `402` and the site opens checkout: Razorpay order for ₹99 → payment → signature + amount +
  currency checked with Razorpay → **1 credit** → the audit starts immediately.
- A credit is given **exactly once** per payment, whether it arrives from the browser, the webhook, or the automatic
  re-check when the user opens the dashboard (covers "paid, but closed the tab").
- If an audit fails (site down, cannot be read), the credit or free audit is **returned automatically**.
- The site is checked before charging: an unreachable domain is refused with no charge. Double clicks within 10 minutes reuse the same audit.
- `ADMIN_EMAILS` accounts audit free, unlimited.
- `INDIA_ONLY=true` blocks sign-up, audits and payments from outside India (Vercel's visitor-country header).

**Audit runner (fits Vercel limits)**: an audit is 5 short steps (read site → PageSpeed mobile + desktop → technology
versions → Claude UI/UX → score + PDF + email). The report page calls `/api/audits/:id/run` in a loop; each call runs
the next step under a lock, so two tabs never run the same step. Closing the tab pauses the audit; opening the report resumes it.
If PageSpeed or Claude is unavailable, the audit still completes and that category is marked "estimated".

**Storage layout** (JSON files)

```
users/<sha256(email)>.json   account, credits, audit index, payments
audits/<id>.json             steps, results, report
orders/<razorpay order>.json payment status (idempotent credits)
free/<hash>.json             free-audit claims
contact/*.json               contact form messages
newsletter/subscribers.json  newsletter emails
ratelimit/...                short-lived counters
```

## 4. Project layout

```
api/index.js        the single Vercel Function (all /api routes)
lib/                config, storage, auth, mail, payments, PDF, routes
lib/audit/          site reader, PageSpeed, Claude, technology, scoring, step runner
site/               the website source (HTML + assets/js/app.js + style.css)
public/             build output (generated, not in git)
scripts/            build, prerender (SEO HTML), selftest, check
server.js           local server
vercel.json         build, function time limit, rewrites, security headers
```

Edit the website in `site/assets/js/app.js`, then run `npm run prerender` (needs `npm install` with dev dependencies)
so the static HTML that search engines read matches the page.

## 5. API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | status of storage, SMTP, keys |
| GET | `/api/config` | price, free audits, Razorpay key id |
| POST | `/api/auth/register` `login` `logout` `verify` `resend` `forgot` `reset` `profile` `password` | |
| GET | `/api/auth/me` | current user (also credits missed payments) |
| POST | `/api/audits` `{url}` | starts an audit (`402` = payment needed) |
| GET | `/api/audits`, `/api/audits/:id` | list, status / result |
| POST | `/api/audits/:id/run` | runs the next steps |
| GET | `/api/audits/:id/pdf` | PDF |
| POST | `/api/audits/:id/email` | email the PDF again |
| POST | `/api/pay/order`, `/api/pay/verify`, `/api/pay/webhook` | Razorpay |
| GET | `/api/pay/history` | payments |
| POST | `/api/contact`, `/api/newsletter` | |

## 6. Before launch

- Fill the bracketed placeholders in Privacy and Terms (legal entity, address, grievance officer, court city) and have them reviewed.
- Replace hello@ / privacy@ / security@milleniance.com on the contact page if those inboxes do not exist.
- Razorpay: enable auto-capture (Settings → Payment capture) and add the webhook.
