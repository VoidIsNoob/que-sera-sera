# Que Sera Sera v4 — Post-Deploy Checklist

**Last updated:** 2026-11-28
**Version:** 4.0

---

## Pre-Deploy Verification (Run Locally)

Before uploading to GitHub, verify everything passes:

```bash
# Full test suite
node scripts/check.mjs && node scripts/check-api.mjs && node --check js/main.js && node load-test.js
```

Expected output: All PASS, load test shows ~170 req/sec with 0 errors.

---

## 1. Upload Files to GitHub (VoidIsNoob/que-sera-sera)

### Files to Upload

| File/Folder | Purpose | Required |
|------------|---------|----------|
| `index.html` | Main page with modals, SEO meta, JSON-LD | ✅ |
| `css/styles.css` | All styles, @font-face declarations | ✅ |
| `js/main.js` | Interaction layer, terms popup, reservations | ✅ |
| `favicon.svg` | SVG favicon (also used as OG image) | ✅ |
| `fonts/*.woff2` | Self-hosted fonts (5 files) | ✅ |
| `_headers` | Security headers, CSP, caching | ✅ |
| `robots.txt` | Crawl directives | ✅ |
| `sitemap.xml` | Sitemap for search engines | ✅ |
| `functions/api/reservations/index.js` | POST /api/reservations | ✅ |
| `functions/api/reservations/[id].js` | GET/DELETE /api/reservations/:id | ✅ |
| `schema.sql` | D1 database schema | ✅ |
| `wrangler.toml` | Cloudflare config (update database_id) | ✅ |
| `package.json` | npm scripts | ✅ |
| `scripts/check.mjs` | Static content/security checks | ✅ |
| `scripts/check-api.mjs` | API + D1 deletion verification | ✅ |
| `load-test.js` | Performance/load test | ✅ |
| `.review/` | Audit harness (not shipped, but commit for reference) | Optional |
| `CONSTRAINTS.md` | Quality bar documentation | ✅ |
| `AGENTS.md` | Project rules | ✅ |
| `POST-DEPLOY-CHECKLIST.md` | This file | ✅ |

### Files NOT to Upload

- `.env`, `.env.local`, `.env.production` — never commit secrets
- `.git/` — handled by Git itself
- `node_modules/` — should be in .gitignore
- Any files containing API keys, tokens, or credentials

### Upload Steps

1. Commit all changes:
   ```bash
   git add -A
   git commit -m "Phase 3: Security headers, SEO, load test, and deployment prep"
   ```

2. Push to GitHub:
   ```bash
   git push origin main
   ```

3. Verify the push on GitHub (https://github.com/VoidIsNoob/que-sera-sera)

---

## 2. Cloudflare D1 Database Setup

### Create the Database (One-Time)

```bash
npx wrangler d1 create qss-bookings
```

This outputs a `database_id`. Copy it.

### Update wrangler.toml

Replace the placeholder `database_id` in `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "qss-bookings"
database_id = "YOUR_ACTUAL_DATABASE_ID_HERE"
```

### Apply the Schema

```bash
npx wrangler d1 execute qss-bookings --remote --file=schema.sql
```

### Verify the Schema

```bash
npx wrangler d1 execute qss-bookings --remote --command "SELECT * FROM reservations LIMIT 1;"
```

Expected: No rows (empty database ready for bookings).

---

## 3. Cloudflare Pages Deployment

### Deploy via GitHub Integration

1. Go to Cloudflare Dashboard → Pages → Select `que-sera-sera` project
2. Ensure the GitHub integration is connected to `VoidIsNoob/que-sera-sera`
3. The `wrangler.toml` should be in the root of the repository
4. Trigger a deployment (usually automatic on push to main)

### Deploy via Wrangler CLI (Alternative)

```bash
npx wrangler pages deploy . --project-name que-sera-sera
```

### Post-Deploy Verification

1. Visit `https://que-sera-sera.pages.dev/`
2. Verify:
   - Page loads without errors
   - Terms & Privacy popup appears on first visit (if localStorage is empty)
   - Theme toggle (dark/light) works
   - Accessibility panel works
   - Reservation form works
   - Manage/cancel flow works

### Security Headers Verification

Use curl to verify headers:

```bash
curl -I https://que-sera-sera.pages.dev/
```

Expected headers:
- `content-security-policy: default-src 'self'; ... font-src 'self'; ...`
- `x-content-type-options: nosniff`
- `x-frame-options: DENY`
- `referrer-policy: strict-origin-when-cross-origin`

### Font Caching Verification

```bash
curl -I https://que-sera-sera.pages.dev/fonts/bodoni-moda-700.woff2
```

Expected: `cache-control: public, max-age=31536000, immutable`

---

## 4. DNS & Custom Domain (Hostinger → Cloudflare)

### If Using Custom Domain (que-sera-sera.com or similar)

1. **Add Custom Domain in Cloudflare Pages:**
   - Pages Dashboard → Settings → Domains → Add custom domain
   - Enter your domain (e.g., `que-sera-sera.com`)

2. **Update DNS Records at Hostinger:**
   - Log in to Hostinger hPanel
   - Go to DNS Zone Editor
   - Add/Update the following records:

   | Type | Name | Value | TTL |
   |------|------|-------|-----|
   | CNAME | @ | `que-sera-sera.pages.dev` | Auto |
   | CNAME | www | `que-sera-sera.pages.dev` | Auto |
   | TXT | `@` | `v=spf1 include:_spf.google.com ~all` | Auto (if using Gmail) |

3. **Remove Old/Dangling Records:**
   - Delete any A records pointing to old servers
   - Delete any old CNAME records for the domain
   - Delete any MX records if not using email (or update them to your email provider)

4. **Verify DNS Propagation:**
   ```bash
   dig que-sera-sera.com CNAME
   dig www.que-sera-sera.com CNAME
   ```

   Expected: Both should resolve to `que-sera-sera.pages.dev`.

---

## 5. WhatsApp Link Preview

### Test the WhatsApp Link

1. Visit `https://wa.me/917700004311` in a browser
2. Expected: WhatsApp Web opens with a pre-filled message to +91 77000 04311
3. Verify the link preview on social media (if shared):
   - The OG image should be the favicon.svg
   - Title: "Que Sera Sera Restaurant & Bar — Andheri Lokhandwala, Mumbai"
   - Description: "An all-day eatery, European fine-dining kitchen and cocktail bar..."

### Test the WhatsApp Link on the Site

1. Visit `https://que-sera-sera.pages.dev/`
2. Scroll to the Visit section
3. Click "WhatsApp us"
4. Expected: Opens WhatsApp with the phone number pre-filled

---

## 6. Uptime Monitoring

### Recommended Free Options

1. **UptimeRobot** (https://uptimerobot.com/)
   - Free tier: 50 monitors, 5-minute check interval
   - Add monitor: `https://que-sera-sera.pages.dev/`
   - Set up alerts for downtime

2. **Better Stack** (https://betterstack.com/)
   - Free tier available
   - More detailed incident management

3. **Cloudflare Built-in:**
   - Pages provides basic analytics
   - Check the "Analytics" tab in Pages dashboard

### Setup Steps (UptimeRobot Example)

1. Create account at uptimerobot.com
2. Add new monitor:
   - Type: HTTP(s)
   - URL: `https://que-sera-sera.pages.dev/`
   - Friendly Name: "Que Sera Sera Website"
   - Interval: 5 minutes
   - Alert contacts: Add your email/phone

---

## 7. Post-Launch Smoke Test

### On Desktop (Chrome, Firefox, Safari)

- [ ] Page loads with dark theme by default
- [ ] Theme toggle switches to light mode
- [ ] Scroll progress bar appears at top
- [ ] Terms & Privacy popup appears on first visit
- [ ] Accept terms → popup closes, "Terms accepted" toast appears
- [ ] Reservation form opens from hero button
- [ ] Fill form → submit → success state shows reservation ID
- [ ] Manage/cancel → find booking → cancel → confirmed deleted
- [ ] Accessibility panel → toggle contrast/large text/motion → changes apply
- [ ] Search drawer → type "parking" → results appear
- [ ] Mobile menu drawer → open → trap focus → Escape closes
- [ ] Copy buttons work (reservation ID, address, phone)

### On Mobile (iOS Safari, Android Chrome)

- [ ] Page is responsive, no horizontal overflow
- [ ] Touch targets are appropriately sized
- [ ] Theme toggle works
- [ ] Reservation form works
- [ ] Terms popup appears
- [ ] WhatsApp link opens WhatsApp app

### SEO Verification

- [ ] VIEW SOURCE shows JSON-LD structured data
- [ ] VIEW SOURCE shows OG meta tags
- [ ] VIEW SOURCE shows Twitter Card meta tags
- [ ] robots.txt is accessible at `/robots.txt`
- [ ] sitemap.xml is accessible at `/sitemap.xml`
- [ ] Google Search Console can fetch the page

---

## 8. Database Backup & Restore Commands

### Export Database (Backup)

```bash
# Export to local SQL file
npx wrangler d1 execute qss-bookings --remote --file=backup-$(date +%Y%m%d).sql --command ".dump reservations"
```

Or use the Cloudflare Dashboard:
1. Go to D1 dashboard
2. Select `qss-bookings`
3. Click "Export database"
4. Download the SQL file

### Restore Database (From Backup)

```bash
# Restore from SQL file
npx wrangler d1 execute qss-bookings --remote --file=backup-20261128.sql
```

Or via Dashboard:
1. Go to D1 dashboard
2. Select `qss-bookings`
3. Click "Import database"
4. Upload the SQL file

### Regular Backup Schedule

- **Recommended:** Weekly automated exports (via cron + wrangler CLI)
- **Before deployments:** Always backup before major changes
- **After incidents:** Immediate manual backup if data corruption suspected

---

## 9. Rollback Plan

If something goes wrong after deployment:

### Quick Rollback (Cloudflare Pages)

1. Go to Cloudflare Pages → Deployment history
2. Find the previous working deployment
3. Click "Rollback" to revert to that version

### Database Rollback

- If database schema needs to change, create a new migration
- D1 doesn't support transactional schema migrations like some databases
- Always backup before schema changes

### DNS Rollback

- Revert DNS records to point to previous hosting
- Reduce TTL beforehand if expecting issues

---

## 10. Final Sign-Off

Before considering the launch complete:

- [ ] All automated tests pass (check.mjs, check-api.mjs, load-test.js)
- [ ] Site is accessible at https://que-sera-sera.pages.dev/
- [ ] Security headers are present (verified via curl)
- [ ] WhatsApp link works
- [ ] Terms popup appears on first visit
- [ ] Reservation flow works end-to-end
- [ ] Cancellation deletes from both localStorage and D1
- [ ] SEO meta tags are present (OG, Twitter, JSON-LD)
- [ ] robots.txt and sitemap.xml are accessible
- [ ] Uptime monitoring is configured
- [ ] DNS is propagated (if using custom domain)
- [ ] No console errors in browser DevTools
- [ ] No external font/script requests (verified via Network tab)

---

## Quick Reference Commands

```bash
# Run all checks
node scripts/check.mjs && node scripts/check-api.mjs && node --check js/main.js && node load-test.js

# Verify headers
curl -I https://que-sera-sera.pages.dev/
curl -I https://que-sera-sera.pages.dev/fonts/bodoni-moda-700.woff2

# Verify SEO files
curl https://que-sera-sera.pages.dev/robots.txt
curl https://que-sera-sera.pages.dev/sitemap.xml

# Database backup
npx wrangler d1 execute qss-bookings --remote --file=backup-$(date +%Y%m%d).sql --command ".dump reservations"

# Database restore
npx wrangler d1 execute qss-bookings --remote --file=backup-20261128.sql
```

---

**Post-deploy contact:** If issues arise, check Cloudflare Pages logs and D1 query logs. For urgent issues, contact the team at +91 77000 04311.
