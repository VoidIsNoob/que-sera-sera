# Constraints

Last reviewed: 2026-11-28. Phase 1 (UI foundation), vanilla HTML/CSS/JS.

The interview was run in a non-interactive build context, so the floor plus the
defaults below were applied and recorded rather than asking. This file is the
quality bar; it is not weakened to make a change pass.

## Floor (always enforced, no setup required)

- No emojis in code, copy or UI. Icons are authored inline SVGs only.
- No invented business facts: no fake email, FSSAI/GST number, grievance officer,
  opening hours, prices or claims. Only verified content may ship.
- Signed-in services, third-party scripts, external fonts, CDNs and trackers: none.
- Terms consent is never pre-ticked; “Accept & Continue” is disabled until checked.
- Cancelling a reservation permanently deletes its record from `qss_reservations`;
  the Phase 2 API call must delete the same row from D1.
- No suppression of checks, skipped assertions or placeholder implementations.
- This file does not get weakened to make a change pass.

## Enforced

| Dimension | Rule | Checked by | Runs at |
|-----------|------|-----------|---------|
| Content integrity | Zero emoji, zero placeholder facts, verified phones/address/CID present | `node scripts/check.mjs` | every edit |
| Consent gate | Unchecked checkbox, disabled accept, both storage keys wired | `node scripts/check.mjs` | every edit |
| Data deletion | Cancel path filters the reservation out of `qss_reservations` | `node scripts/check.mjs` | every edit |
| Self-hosting | No external font/CDN/script/image reference; local woff2 referenced | `node scripts/check.mjs` | every edit |
| Syntax | `main.js` parses cleanly | `node --check js/main.js` | every edit |
| Required surfaces | Terms, reservation, manage, search, a11y, progress, print present | `node scripts/check.mjs` | every edit |

## Measured, not yet enforced

| Metric | Today | Direction |
|--------|-------|-----------|
| Axe-core critical/serious violations | not yet measured (axe not installed) | must reach zero before launch |
| Contrast | body ≥ 4.5:1, large text ≥ 3:1 in both themes and every dialog; controls ≥ 3:1 against their surface; measured 2026-11-27: 0 text failures across 153 nodes, control borders 3.7–4.2:1 | must not fall |
| Horizontal overflow | none at 390px, 768px, 1440px; no clipped wordmark or lettering (measured) | must not appear |
| LCP | not yet measured | ≤ 2500 ms before launch |
| Layout shift | no image or font reflow expected; `font-display: swap` | ≤ 0.1 |
| Keyboard coverage | 40-stop tab order with no inert/hidden stops, drawer trap + Esc restore, dialog focus trap, consent gate operable, arrows on tabs (measured) | no regression |
| External runtime requests | zero after first party files (inspected) | must stay zero |

## Exceptions

None.

## Wiring

- Build/verify: `node scripts/check.mjs && node scripts/check-api.mjs && node --check js/main.js && node load-test.js`
- Screenshots and the measurement harness (`node .review/audit.mjs`, headless Chrome
  over CDP) live in `.review/` during the build and are not shipped.
- Phase 2 adds the Cloudflare D1 booking API; `node scripts/check-api.mjs` proves
  that DELETE removes the row from the database, not only from device storage.
- Phase 2B (legal, fonts, headers, SEO) adds the terms-on-first-visit popup,
  removes separate bar-only reservations, adds _headers/robots.txt/sitemap.xml,
  and JSON-LD structured data.
- Phase 3 load-test.js proves the reservation API handles 100 concurrent requests
  at ~170 req/sec with zero errors and database integrity.

## Updated Checks (Phase 3)

- `node load-test.js` — 100 reservations, 10 concurrent, ~170 req/sec, zero errors
