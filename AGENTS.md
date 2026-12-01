# Que Sera Sera Project Rules
- Stack: Modular vanilla HTML (index.html), CSS (css/styles.css), Vanilla JS (js/main.js), SVG favicon (favicon.svg), Cloudflare Pages Functions, and Cloudflare D1 SQL. Zero paid billing or heavy frameworks.
- Icons: NEVER use emojis anywhere in the code or UI. Use crisp, bespoke inline SVGs only.
- Verified Contacts ONLY: Use +91 77000 04311 (primary) and +91 77000 04322 (secondary) for Que Sera Sera Restaurant & Bar (@QueSeraSeraMumbai), Andheri Lokhandwala, Andheri West, Mumbai 400053 (CID: 2169214017609005499). NEVER invent fake emails, fake FSSAI/GST numbers, or placeholder Grievance Officer details.
- Fonts: Zero external Google Fonts requests (no IP leaks). Self-host .woff2 fonts in fonts/ via @font-face.
- Data Deletion: Cancelling a reservation must permanently DELETE all record of it from both localStorage (qss_reservations) and Cloudflare D1 (DELETE).
