/**
 * Content and craft guards for Que Sera Sera.
 * Run: node scripts/check.mjs
 * No dependencies; exits 1 on any violation.
 */
import { readFile } from "node:fs/promises";

const files = {
  html: "public/index.html",
  css: "public/css/styles.css",
  js: "public/js/main.js"
};

const sources = Object.fromEntries(
  await Promise.all(
    Object.entries(files).map(async ([key, path]) => [key, await readFile(path, "utf8")])
  )
);

const combined = Object.values(sources).join("\n");
const failures = [];

function fail(message) {
  failures.push(message);
}

function requireText(text, label) {
  if (!text.includes(label)) fail(`missing required content: ${label}`);
}

/* 1. No emoji anywhere in delivered code or copy. */
const emoji = /[\u{1F000}-\u{1FAFF}\u{1F900}-\u{1F9FF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const emojiMatch = combined.match(emoji);
if (emojiMatch) fail(`emoji found: ${emojiMatch[0]}`);

/* 2. No placeholder or invented business facts. */
const banned = [
  "lorem ipsum",
  "example.com",
  "example.invalid",
  "placeholder@",
  "you@example",
  "FSSAI",
  "GSTIN",
  "Grievance Officer",
  "000-000",
  "555-"
];
banned.forEach((term) => {
  if (combined.toLowerCase().includes(term.toLowerCase())) {
    fail(`placeholder or invented fact present: "${term}"`);
  }
});

/* 3. Verified contact details and address. */
["+91 77000 04311", "+91 77000 04322", "2169214017609005499", "400053", "Andheri Lokhandwala"].forEach((fact) =>
  requireText(sources.html, fact)
);

/* 4. Zero external assets: fonts, styles, scripts, images. */
/* A canonical or alternate link names a URL, it never loads one, so it is not
   an external asset request. */
const withoutMetaLinks = combined.replace(/<link[^>]*\brel=["'](?:canonical|alternate)["'][^>]*>/gi, "");
const externalPatterns = [
  /<script[^>]+src=["']https?:/i,
  /<link[^>]+href=["']https?:/i,
  /@import\s+url\(\s*["']?https?:/i,
  /url\(\s*["']?https?:\/\//i,
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /cdn\.jsdelivr\.net/i,
  /unpkg\.com/i
];
externalPatterns.forEach((pattern) => {
  if (pattern.test(withoutMetaLinks)) fail(`external asset reference matched ${pattern}`);
});

/* 5. Self-hosted faces actually referenced. */
requireText(sources.css, "../fonts/bodoni-moda-700.woff2");
requireText(sources.css, "../fonts/jost-variable.woff2");

/* 6. Terms gate: never pre-ticked, accept starts disabled. */
const consentInput = sources.html.match(/<input[^>]*id="termsAgree"[^>]*>/)?.[0] || "";
if (!consentInput || !/type="checkbox"/.test(consentInput)) fail("terms checkbox missing");
if (/id="termsAgree"[^>]*checked/.test(sources.html)) fail("terms checkbox is pre-ticked");
if (!/id="termsAccept"[^>]*disabled/.test(sources.html)) fail("accept button is not disabled by default");

/* 7. Required interaction surfaces. */
[
  'id="termsModal"',
  'id="reservationModal"',
  'id="manageModal"',
  'id="searchDrawer"',
  'id="mobileMenu"',
  'id="a11yModal"',
  'id="scrollProgress"',
  "data-open-reservation",
  "data-open-manage",
  "data-open-search",
  "data-open-terms",
  "openDrawer",
  "localStorage"
].forEach((marker) => requireText(combined, marker));

/* 8. Storage keys and permanent local deletion. */
["qss_reservations", "qss_terms_accepted", "qss_theme", "qss_a11y"].forEach((key) => requireText(sources.js, key));
if (!/filter\(function \(booking\) \{\s*return booking\.id !== id;/.test(sources.js)) {
  fail("cancel flow does not permanently delete the reservation record");
}
if (!/var REMOTE_API = "\/api";/.test(sources.js)) {
  fail("booking API base is not wired into the client");
}
if (!/deleteReservationRemotely\(id,\s*stored && stored\.phone\)/.test(sources.js)) {
  fail("cancel flow does not send the booking phone number with the delete");
}
if (!/crypto\.getRandomValues/.test(sources.js)) {
  fail("booking codes are not generated from crypto.getRandomValues");
}
/* 1b. No executable inline script: the CSP is script-src 'self' with no hash.
   JSON-LD data blocks are not executable and are allowed. */
const executableInline = sources.html.match(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/gi);
if (executableInline) fail("executable inline <script> present: " + executableInline.join(", "));
if (!/href="https:\/\/wa\.me\/917700004311\?text=[^"]*Set%20Lunch/.test(sources.html)) {
  fail("set lunch WhatsApp link has no working fallback URL");
}
if (!/postReservation\(booking\)/.test(sources.js)) {
  fail("reservation submit does not write through to the booking API");
}

/* 9. Accessibility scaffolding. */
[
  'class="skip-link"',
  'aria-live="polite"',
  "aria-expanded",
  "aria-modal",
  "prefers-reduced-motion"
].forEach((marker) => requireText(combined, marker));

/* 10. Print, last-updated stamp, light theme. */
requireText(sources.css, "@media print");
requireText(sources.html, "Last updated: November 29, 2026");
requireText(sources.css, '[data-theme="light"]');

if (failures.length) {
  console.error("FAIL");
  failures.forEach((message) => console.error(` - ${message}`));
  process.exit(1);
}

console.log("PASS — content facts, consent gate, local deletion, self-hosted assets and required surfaces verified.");
