/**
 * End-to-end browser verification for the five upgrades.
 * Starts a local HTTP+API server, opens headless Chrome, drives the booking
 * flow, and checks overflow / console errors at three widths.
 *
 * Run: node .review/verify.mjs
 * Not shipped with the project; lives in .review/ only.
 */
import http from "node:http";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost } from "../functions/api/reservations/index.js";
import {
  onRequestGet as onRequestBookingGet,
  onRequestDelete as onRequestBookingDelete,
} from "../functions/api/reservations/[id].js";

const ROOT = process.cwd();
const PORT = 4319;
const DEBUG_PORT = 9331;
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((candidate) => existsSync(candidate));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/* ---------- static server ---------- */
const server = http.createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url.startsWith("/api/")) {
    await handleApi(req, res, url);
    return;
  }
  const rel = url === "/" ? "index.html" : url.replace(/^\/+/, "");
  try {
    const body = await readFile(path.join(ROOT, rel));
    res.writeHead(200, { "Content-Type": MIME[path.extname(rel)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});

/* ---------- the real booking API, backed by node:sqlite ---------- */
const apiDb = new DatabaseSync(":memory:");
apiDb.exec(await readFile("schema.sql", "utf8"));

const apiEnv = {
  DB: {
    prepare(sql) {
      const prepared = apiDb.prepare(sql);
      return {
        bind: (...args) => ({
          first: async () => prepared.get(...args) ?? null,
          all: async () => ({ results: prepared.all(...args) }),
          run: async () => {
            const info = prepared.run(...args);
            return {
              success: true,
              meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
            };
          },
        }),
        first: async () => prepared.get() ?? null,
        run: async () => {
          const info = prepared.run();
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
    },
  },
};

async function handleApi(req, res, url) {
  let body = "";
  try {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }
    body = Buffer.concat(chunks).toString("utf8");
  } catch {}


    const request = new Request(`http://127.0.0.1:${PORT}${url}`, {
    method: req.method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  if (url === "/api/reservations" && req.method === "POST") {
    console.log("HARNESS POST requestContent-Type header seen:", body ? body.slice(0, 200) : "(empty)");
  }

  let response;
  if (url === "/api/reservations" && req.method === "POST") {
    response = await onRequestPost({ request, env: apiEnv, params: {} });
  } else if (url.startsWith("/api/reservations/")) {
    const context = {
      request,
      env: apiEnv,
      params: { id: url.slice("/api/reservations/".length) },
    };
    if (req.method === "DELETE") response = await onRequestBookingDelete(context);
    else if (req.method === "GET") response = await onRequestBookingGet(context);
  }

  if (!response) {
    response = new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }
    res.writeHead(response.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  const respText = await response.text();
  if (url === "/api/reservations" && req.method === "POST") {
    console.log("HARNESS POST response status:", response.status, "body:", respText.slice(0, 800));
  }
  res.end(respText);
}

/* ---------- chrome ---------- */
const profile = await mkdtemp(path.join(os.tmpdir(), "qss-verify-"));
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--hide-scrollbars",
  "about:blank",
], { stdio: "ignore" });

async function targetUrl() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("chrome did not expose a page target");
}

const ws = new WebSocket(await targetUrl());
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  // Ignore unsolicited method-not-found errors (e.g. Console.clear on some
  // Chrome builds) that arrive without a matching pending command.
  if (msg.error) {
    if (!msg.id) return;
    console.warn("unhandled CDP error:", JSON.stringify(msg.error));
  }
});

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const out = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || "eval failed");
  return out.result.value;
}

async function waitReady() {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await evaluate("document.readyState")) === "complete") break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 350));
}

async function resize(width, height, mobile) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
}

async function takeScreenshot(name) {
  const b64 = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  const buf = Buffer.from(b64.data, "base64");
  const dest = path.join(ROOT, ".review", `${name}.png`);
  await writeFile(dest, buf);
  console.log(`screenshot -> ${dest}`);
}

/* ---------- in-page audit + booking helpers ---------- */
const IN_PAGE = `
window.__qss = (function () {
  function parseColor(value) {
    var m = String(value).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    var p = m[1].split(/[,\\s]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lin(c) { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function lum(c) { return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b); }
  function blend(fg, bg) {
    if (!fg) return bg;
    var a = fg.a;
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  }
  function ratio(a, b) {
    var l1 = Math.max(lum(a), lum(b));
    var l2 = Math.min(lum(a), lum(b));
    return (l1 + 0.05) / (l2 + 0.05);
  }
  function sel(el) {
    var out = el.tagName.toLowerCase();
    if (el.id) out += "#" + el.id;
    if (el.className && typeof el.className === "string") {
      out += "." + el.className.trim().split(/\\s+/).slice(0, 3).join(".");
    }
    return out;
  }
  function label(el) {
    var t = (el.textContent || "").trim().replace(/\\s+/g, " ");
    return t.length > 48 ? t.slice(0, 48) + "…" : t;
  }
  function visible(el) {
    var s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
    if (el.getClientRects().length === 0) return false;
    return true;
  }
  function clipAncestors(el) {
    var out = [];
    var node = el.parentElement;
    while (node && node !== document.documentElement) {
      var s = getComputedStyle(node);
      if (/hidden|clip|auto|scroll/.test(s.overflowX)) out.push(node);
      node = node.parentElement;
    }
    return out;
  }
  function overflow() {
    var docW = document.documentElement.clientWidth;
    var wide = document.documentElement.scrollWidth > docW + 1;
    var offenders = [];
    if (wide) {
      document.querySelectorAll("body *").forEach(function (el) {
        if (!visible(el)) return;
        var r = el.getBoundingClientRect();
        if (r.width === 0 || r.left === null || r.right === null) return;
        if (r.right > docW + 1 || r.left < -1) {
          offenders.push({ el: sel(el), text: label(el), left: Math.round(r.left), right: Math.round(r.right), clipped: clipAncestors(el).length > 0 });
        }
      });
    }
    return { viewport: docW, scrollWidth: document.documentElement.scrollWidth, horizontalScroll: wide, offenders: offenders.slice(0, 12) };
  }
  function setText(id, value) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.value = value;
    return true;
  }
  function clickId(id) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.click();
    return true;
  }
  function openManage() {
    var btn = document.querySelector('[data-open-manage]');
    if (btn) { btn.click(); return true; }
    return false;
  }
  function confirmDelete() {
    var btn = document.getElementById('confirmDelete');
    if (btn) { btn.click(); return true; }
    return false;
  }
  function pendingCancel() {
    var row = document.querySelector('[data-cancel]');
    return row ? row.getAttribute('data-cancel') || '' : '';
  }
  function localList() {
    try { return JSON.parse(localStorage.getItem('qss_reservations') || '[]'); } catch (e) { return []; }
  }
    function diningChecked() {
    var c = document.querySelector('input[name="diningType"]:checked');
    return c ? c.value : '';
  }
  function termsAccepted() {
    var rec = null;
    try { rec = JSON.parse(localStorage.getItem('qss_terms_accepted') || 'null'); } catch (e) { rec = null; }
    return Boolean(rec && rec.acceptedAt);
  }
  function clickTermsAccept() {
    var btn = document.getElementById('termsAccept');
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  }
  function setTermsAgree(checked) {
    var el = document.getElementById('termsAgree');
    if (!el) return false;
    el.checked = Boolean(checked);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function lastBookingId() {
    var list = localList();
    return list.length ? list[0].id : '';
  }
  return {
    overflow: overflow,
    setText: setText,
    clickId: clickId,
    openManage: openManage,
    confirmDelete: confirmDelete,
    pendingCancel: pendingCancel,
    localList: localList,
    diningChecked: diningChecked,
    termsAccepted: termsAccepted,
    clickTermsAccept: clickTermsAccept,
    setTermsAgree: setTermsAgree,
    lastBookingId: lastBookingId,
  };
})();
`;

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${PORT}/`;

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");

const consoleErrors = [];
const networkPosts = [];
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    consoleErrors.push(msg.params);
  }
  if (msg.method === "Network.responseReceived") {
    const req = msg.params.requestId;
    const url = msg.params.response.url;
    if (url && url.includes("/api/reservations") && (url.includes("/api/reservations") && !url.includes("/api/reservations/"))) {
      networkPosts.push({ url, status: msg.params.response.status, statusText: msg.params.response.statusText });
    }
  }
});

async function goto(url = BASE) {
  await send("Page.navigate", { url });
  await waitReady();
  await evaluate(IN_PAGE);
}

async function press(key, options = {}) {
  const vk = { Tab: 9, Escape: 27, Enter: 13, " ": 32 }[key];
  const base = {
    key,
    code: key === " " ? "Space" : key,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    modifiers: options.shift ? 8 : 0,
  };
  const down = { type: "keyDown", ...base };
  if (options.text) down.text = options.text;
  await send("Input.dispatchKeyEvent", down);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await new Promise((r) => setTimeout(r, 70));
}


/* ---------- run ---------- */
console.log("starting server + chrome");
await goto();

const afterLoad = await evaluate("__qss.overflow()");
console.log("page overflow @ 1024:", JSON.stringify({ wide: afterLoad.horizontalScroll, offenders: afterLoad.offenders }));

await takeScreenshot("full-light");
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
const mobile390 = await evaluate("__qss.overflow()");
console.log("mobile 390 overflow:", JSON.stringify({ wide: mobile390.horizontalScroll, offenders: mobile390.offenders }));
await takeScreenshot("mobile-390-light");

await send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
const mid768 = await evaluate("__qss.overflow()");
console.log("mid 768 overflow:", JSON.stringify({ wide: mid768.horizontalScroll, offenders: mid768.offenders }));
await takeScreenshot("mid-768-light");

await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const desk1440 = await evaluate("__qss.overflow()");
console.log("desktop 1440 overflow:", JSON.stringify({ wide: desk1440.horizontalScroll, offenders: desk1440.offenders }));
await takeScreenshot("desktop-1440-light");


await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });

await evaluate("document.getElementById('resName').value = ''");
await evaluate("document.getElementById('resPhone').value = ''")
await evaluate("document.getElementById('resGuests').value = '1'")
await evaluate("document.getElementById('resDate').value = ''")
await evaluate("document.getElementById('resTime').value = ''")

await goto();

// Open reservation from a CTA
await evaluate("document.querySelector('[data-open-reservation]').click()");
await waitReady();
const modalOpenAfterOpen = await evaluate("document.getElementById('reservationModal').open");
console.log("reservation modal open:", modalOpenAfterOpen);

// Accept terms if needed
const needTerms = await evaluate("!__qss.termsAccepted()");
console.log("terms already accepted:", !needTerms);

if (needTerms) {
  const checked = await evaluate("document.getElementById('termsAgree').checked");
  console.log("terms checkbox checked before:", checked);
  await evaluate("document.getElementById('termsAgree').click()");
  await waitReady();
  const ok = await evaluate("__qss.clickTermsAccept()");
  await waitReady();
  const acceptedAfter = await evaluate("__qss.termsAccepted()");
  console.log("terms accept clicked:", ok, "terms accepted after:", acceptedAfter);
}

// Now fill and submit
await evaluate("document.getElementById('resName').value = 'Amit Joshi'");
await evaluate("document.getElementById('resPhone').value = '+917700004311'");
await evaluate("document.getElementById('resGuests').value = '1'");
await evaluate("document.getElementById('resDate').value = '2026-12-03'");
await evaluate("document.getElementById('resTime').value = '13:00'");
await waitReady();

await evaluate("document.getElementById('reservationForm').requestSubmit();");
await waitReady();

const bookingId = await evaluate("__qss.lastBookingId()");
console.log("booking id after submit:", bookingId);

const localAfterSubmit = await evaluate("__qss.localList()");
console.log("localStorage after submit:", JSON.stringify(localAfterSubmit));

const diningAfterSubmit = await evaluate("__qss.diningChecked()");
console.log("dining type selected (alacarte expected):", diningAfterSubmit);

// Verify the confirm link carries the booking
const confirmHref = await evaluate("document.getElementById('resWhatsappConfirm').getAttribute('href')");
console.log("resWhatsappConfirm href:", confirmHref);
const hrefHasBookingId = confirmHref.includes(bookingId);
console.log("confirm href contains booking id:", hrefHasBookingId);
const hrefHasDining = confirmHref.includes("%0A%0ADining%3A") || confirmHref.includes("+Dining%3A");
console.log("confirm href contains dining label line:", hrefHasDining);
const hrefHasBookingIdLine = confirmHref.includes("Booking%20ID") || confirmHref.includes("%20ID%3A");
console.log("confirm href contains Booking ID line:", hrefHasBookingIdLine);

// Verify D1
console.log("browser POST /api/reservations responses:", JSON.stringify(networkPosts));
const d1AfterSubmit = await fetch(`http://127.0.0.1:${PORT}/api/reservations/${encodeURIComponent(bookingId)}`).then((r) => r.json());
console.log("D1 GET after submit:", JSON.stringify(d1AfterSubmit));
const d1HasDiningType = d1AfterSubmit.booking && d1AfterSubmit.booking.diningType === "alacarte";
console.log("D1 GET booking has diningType alacarte:", d1HasDiningType);

// Open manage, confirm cancel, delete, verify both removed
await evaluate("window.__qss.openManage()");
await waitReady();
await waitReady();
const cancelTarget = await evaluate("__qss.pendingCancel()");
console.log("pending cancel id from manage:", cancelTarget);

if (cancelTarget) {
  // Click the cancel row first: that sets pendingCancelId and opens the confirm dialog.
  await evaluate("document.querySelector('[data-cancel]').click()");
  await waitReady();
  await waitReady();
  const dialogOpen = await evaluate("document.getElementById('confirmModal').open");
  console.log("confirm dialog open after row click:", dialogOpen);
  await evaluate("window.__qss.confirmDelete()");
  await waitReady();
  await waitReady();

  const localAfterDelete = await evaluate("__qss.localList()");
  console.log("localStorage after cancel:", JSON.stringify(localAfterDelete));
  const localEmpty = localAfterDelete.length === 0;
  console.log("localStorage empty after cancel:", localEmpty);

  const d1AfterDelete = await fetch(`http://127.0.0.1:${PORT}/api/reservations/${encodeURIComponent(cancelTarget)}`).then((r) => r.json());
  console.log("D1 GET after cancel:", JSON.stringify(d1AfterDelete));
  const d1Gone = d1AfterDelete.error === "not_found" || !d1AfterDelete.booking;
  console.log("D1 row gone after cancel:", d1Gone);
}

await goto();
await evaluate("document.querySelector('[data-open-reservation]').click()");
await waitReady();
const beforeProbe = await evaluate("(__qss.selectedDiningType && __qss.selectedDiningType()) || (function(){var r=document.querySelector('input[name=diningType]:checked'); return {selected:(r||{}).value, guests:document.getElementById('resGuests').value, hintHidden:document.getElementById('setLunchHint').hidden};})();");
console.log("before set-lunch probe:", JSON.stringify(beforeProbe));

await evaluate("document.querySelector('input[name=diningType][value=set-lunch]').click()");
await waitReady();
const setLunchProbe = await evaluate("(__qss.selectedDiningType && __qss.selectedDiningType()) || (function(){var r=document.querySelector('input[name=diningType][value=set-lunch]'); return {checked: r && r.checked, value: r ? r.value : null, guests: document.getElementById('resGuests').value, selected: (document.querySelector('input[name=diningType]:checked')||{}).value};})();");
console.log("set lunch probe:", JSON.stringify(setLunchProbe));
const guestsAfterSetLunch = await evaluate("document.getElementById('resGuests').value");
console.log("guests after selecting set lunch (expect 5):", guestsAfterSetLunch);
const hintVisible = await evaluate("document.getElementById('setLunchHint').hidden === false");
console.log("set lunch hint visible:", hintVisible);

await evaluate("document.getElementById('resName').value = 'Mini Team'");
await evaluate("document.getElementById('resPhone').value = '+917700004311'");
await evaluate("document.getElementById('resGuests').value = '4'");
await evaluate("document.getElementById('resDate').value = '2026-12-03'");
await evaluate("document.getElementById('resTime').value = '13:00'");
await waitReady();
await evaluate("qssValidateReservation()");
await waitReady();
const guestInvalid = await evaluate("document.getElementById('resGuests').getAttribute('aria-invalid') === 'true'");
console.log("4-guest set lunch flagged invalid:", guestInvalid);

// Now try a 4-guest set lunch on a weekday
await evaluate("document.getElementById('resName').value = 'Mini Team'");
await evaluate("document.getElementById('resPhone').value = '+917700004311'");
await evaluate("document.getElementById('resGuests').value = '4'");
await evaluate("document.getElementById('resDate').value = '2026-12-03'");
await evaluate("document.getElementById('resTime').value = '13:00'");
await waitReady();

const invalidBefore = await evaluate("document.getElementById('resGuests').getAttribute('aria-invalid') === 'true'");
console.log("4-guest set lunch flagged invalid before submit:", invalidBefore);

// Weekend set lunch date should be rejected by validation
await evaluate("document.getElementById('resDate').value = '2026-12-05'");
await waitReady();
await evaluate("qssValidateReservation()");
await waitReady();
const dateInvalid = await evaluate("document.getElementById('resDate').getAttribute('aria-invalid') === 'true'");
console.log("weekend set lunch date flagged invalid:", dateInvalid);

// After-5 set lunch time should be rejected by validation
await evaluate("document.getElementById('resTime').value = '18:00'");
await waitReady();
await evaluate("qssValidateReservation()");
await waitReady();
const timeInvalid = await evaluate("document.getElementById('resTime').getAttribute('aria-invalid') === 'true'");
console.log("after-5 set lunch time flagged invalid:", timeInvalid);

// Switch back to alacarte: all set-lunch errors should clear
await evaluate("document.querySelector('input[name=diningType][value=alacarte]').click()");
await waitReady();
const errorsCleared = await evaluate("document.getElementById('resGuests').getAttribute('aria-invalid') === null && document.getElementById('resDate').getAttribute('aria-invalid') === null && document.getElementById('resTime').getAttribute('aria-invalid') === null");
console.log("set lunch errors cleared after switching to alacarte:", errorsCleared);


const corporateGood = await fetch(`http://127.0.0.1:${PORT}/api/reservations`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    id: "QSS-CORP01",
    name: "Corporate",
    phone: "+917700004311",
    guests: 10,
    date: "2026-12-03",
    time: "13:00",
    notes: "",
    diningType: "corporate",
    termsVersion: "2026-11-29",
  }),
}).then((r) => r.json());
console.log("corporate accepted at API:", JSON.stringify(corporateGood));

const barBad = await fetch(`http://127.0.0.1:${PORT}/api/reservations`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    id: "QSS-BAR01",
    name: "Bar",
    phone: "+917700004311",
    guests: 2,
    date: "2026-12-03",
    time: "13:00",
    notes: "",
    diningType: "bar",
    termsVersion: "2026-11-29",
  }),
}).then((r) => r.json());
console.log("bar rejected at API:", JSON.stringify(barBad));

/* ---- verify no console errors during the whole run ---- */
console.log("console errors during run:", JSON.stringify(consoleErrors));

/* ---------- light mode check ---- */
await goto("http://127.0.0.1:4319/?theme=light");
await waitReady();
await evaluate("document.getElementById('themeToggle').click()");
await waitReady();
const lightTheme = await evaluate("document.documentElement.getAttribute('data-theme')");
console.log("theme after toggle attempt:", lightTheme);

const lightOverflow = await evaluate("__qss.overflow()");
console.log("light mode overflow:", JSON.stringify({ wide: lightOverflow.horizontalScroll, offenders: lightOverflow.offenders }));
await takeScreenshot("full-light-after-toggle");

await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
const mobileLight = await evaluate("__qss.overflow()");
console.log("light mobile 390 overflow:", JSON.stringify({ wide: mobileLight.horizontalScroll, offenders: mobileLight.offenders }));
await takeScreenshot("mobile-390-light-after-toggle");

await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const deskLight = await evaluate("__qss.overflow()");
console.log("light desktop 1440 overflow:", JSON.stringify({ wide: deskLight.horizontalScroll, offenders: deskLight.offenders }));
await takeScreenshot("desktop-1440-light-after-toggle");


try { ws.close(); } catch {}
try { chrome.kill(); } catch {}
server.close();
await new Promise((r) => setTimeout(r, 300));
console.log("done");
