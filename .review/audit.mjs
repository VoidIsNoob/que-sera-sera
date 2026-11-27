/**
 * Phase 1 review harness: real measurements in headless Chrome.
 * Checks horizontal overflow, text contrast, UI borders, and keyboard focus.
 * Also drives the booking flow against the Phase 2 API and verifies the remote
 * delete actually empties the database.
 *
 * Run: node .review/audit.mjs
 * Not shipped; lives in .review/ alongside the other review artifacts.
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
  onRequestDelete as onRequestBookingDelete
} from "../functions/api/reservations/[id].js";

const ROOT = process.cwd();
const PORT = 4319;
const DEBUG_PORT = 9331;
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium"
].find((candidate) => existsSync(candidate));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2"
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
              meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
            };
          }
        }),
        first: async () => prepared.get() ?? null,
        run: async () => {
          const info = prepared.run();
          return { success: true, meta: { changes: Number(info.changes) } };
        }
      };
    }
  }
};

async function handleApi(req, res, url) {
  const chunks = [];
  for (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks).toString("utf8");

  const request = new Request(`http://127.0.0.1:${PORT}${url}`, {
    method: req.method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body
  });

  let response;
  if (url === "/api/reservations" && req.method === "POST") {
    response = await onRequestPost({ request, env: apiEnv, params: {} });
  } else if (url.startsWith("/api/reservations/")) {
    const context = {
      request,
      env: apiEnv,
      params: { id: url.slice("/api/reservations/".length) }
    };
    if (req.method === "DELETE") response = await onRequestBookingDelete(context);
    else if (req.method === "GET") response = await onRequestBookingGet(context);
  }

  if (!response) {
    response = new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }
  res.writeHead(response.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(await response.text());
}

/* ---------- chrome ---------- */
const profile = await mkdtemp(path.join(os.tmpdir(), "qss-audit-"));
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--hide-scrollbars",
  "about:blank"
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
    userGesture: true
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
  await send("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile
  });
}

/* ---------- in-page audit code ---------- */
const IN_PAGE = `
window.__qss = (function () {
  function parseColor(value) {
    var m = String(value).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    var p = m[1].split(/[,/\\s]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lin(c) {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function lum(c) {
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }
  function blend(fg, bg) {
    if (!fg) return bg;
    var a = fg.a;
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1
    };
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
  function clipped() {
    var docW = document.documentElement.clientWidth;
    var offenders = [];
    document.querySelectorAll("body *").forEach(function (el) {
      if (!visible(el)) return;
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.left === null || r.right === null) return;
      if (r.right > docW + 1 || r.left < -1) {
        offenders.push({
          el: sel(el),
          text: label(el),
          left: Math.round(r.left),
          right: Math.round(r.right),
          clipped: clipAncestors(el).length > 0
        });
      }
    });
    return { offenders: offenders.slice(0, 12) };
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
          offenders.push({
            el: sel(el),
            text: label(el),
            left: Math.round(r.left),
            right: Math.round(r.right),
            clipped: clipAncestors(el).length > 0
          });
        }
      });
    }
    return {
      viewport: docW,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      horizontalScroll: wide,
      offenders: offenders.slice(0, 12)
    };
  }

  function contrast() {
    var failures = [];
    var approximate = [];
    var nodes = 0;
    document.querySelectorAll("body *").forEach(function (el) {
      if (!visible(el)) return;
      if (el.closest(".icon-library")) return;
      if (el.closest("[aria-hidden='true']")) return;
      el.childNodes.forEach(function (node) {
        if (node.nodeType !== 3 || !node.textContent.trim()) return;
        nodes += 1;
        var s = getComputedStyle(el);
        var size = parseFloat(s.fontSize);
        var weight = Number(s.fontWeight) || 400;
        var large = size >= 24 || (size >= 18.66 && weight >= 700);

        var bgEl = el;
        var bg = null;
        var gradient = false;
        var opacity = 1;
        while (bgEl) {
          var bs = getComputedStyle(bgEl);
          opacity *= Number(bs.opacity) || 1;
          if (!bg) {
            var c = parseColor(bs.backgroundColor);
            if (c && c.a > 0) bg = c;
          }
          if (bs.backgroundImage && bs.backgroundImage !== "none") gradient = true;
          if (bg && bg.a >= 1) break;
          bgEl = bgEl.parentElement;
        }
        if (!bg) bg = { r: 255, g: 255, b: 255, a: 1 };
        if (bg.a < 1) bg = blend(bg, { r: 255, g: 255, b: 255, a: 1 });

        var fg = parseColor(s.color);
        if (!fg) return;
        fg = blend(fg, bg);
        if (opacity < 1) {
          fg = blend({ r: fg.r, g: fg.g, b: fg.b, a: opacity }, bg);
        }

        var r = ratio(fg, bg);
        var need = large ? 3 : 4.5;
        var item = {
          el: sel(el),
          text: label(el),
          size: Math.round(size * 10) / 10,
          weight: weight,
          ratio: Math.round(r * 100) / 100,
          need: need,
          fg: "rgb(" + Math.round(fg.r) + "," + Math.round(fg.g) + "," + Math.round(fg.b) + ")",
          bg: "rgb(" + Math.round(bg.r) + "," + Math.round(bg.g) + "," + Math.round(bg.b) + ")"
        };
        if (r < need - 0.01) {
          (gradient || opacity < 1 ? approximate : failures).push(item);
        }
      });
    });
    return { checked: nodes, failures: failures, approximate: approximate };
  }

  function uiBorders() {
    var rows = [];
    document.querySelectorAll("input:not([type=checkbox]):not([type=radio]), textarea, .btn--ghost, .checkbox__box, .switch__track").forEach(function (el) {
      if (!visible(el)) return;
      var s = getComputedStyle(el);
      var bw = parseFloat(s.borderTopWidth);
      if (!bw) return;
      var bgParsed = parseColor(s.backgroundColor);
      var page = el.parentElement;
      var surface = null;
      while (page && !surface) {
        var pc = parseColor(getComputedStyle(page).backgroundColor);
        if (pc && pc.a > 0.9) surface = pc;
        page = page.parentElement;
      }
      if (!surface) surface = { r: 255, g: 255, b: 255, a: 1 };
      var own = bgParsed && bgParsed.a > 0 ? blend(bgParsed, surface) : surface;
      var border = blend(parseColor(s.borderTopColor), surface);
      rows.push({
        el: sel(el),
        width: bw,
        vsFill: Math.round(ratio(border, own) * 100) / 100,
        vsSurface: Math.round(ratio(border, surface) * 100) / 100
      });
    });
    return rows;
  }

  function focusNow() {
    var el = document.activeElement;
    if (!el || el === document.body) return { tag: "BODY" };
    var s = getComputedStyle(el);
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || "",
      cls: (typeof el.className === "string" ? el.className : "").trim().split(/\\s+/).slice(0, 2).join("."),
      text: label(el),
      inert: Boolean(el.closest("[inert]")),
      ariaHidden: Boolean(el.closest("[aria-hidden='true']")),
      inDialog: Boolean(el.closest("dialog[open]")),
      inDrawer: Boolean(el.closest(".drawer.is-open")),
      outline: s.outlineStyle + " " + s.outlineWidth,
      opacity: s.opacity
    };
  }
  return { overflow: overflow, contrast: contrast, uiBorders: uiBorders, clipped: clipped, focusNow: focusNow };
})();
`;

/* ---------- drive the page ---------- */
const BASE = `http://127.0.0.1:${PORT}/`;
const report = {};

await send("Page.enable");
await send("Runtime.enable");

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
    modifiers: options.shift ? 8 : 0
  };
  const down = { type: "keyDown", ...base };
  if (options.text) down.text = options.text;
  await send("Input.dispatchKeyEvent", down);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await new Promise((r) => setTimeout(r, 70));
}

async function tabStops(count, { shift = false } = {}) {
  const stops = [];
  for (let i = 0; i < count; i += 1) {
    await press("Tab", { shift });
    stops.push(await evaluate("__qss.focusNow()"));
  }
  return stops;
}

/* --- 1. layout: overflow at three widths --- */
for (const [w, h, mobile] of [[390, 844, true], [768, 1024, true], [1440, 900, false]]) {
  await resize(w, h, mobile);
  await goto();
  report[`overflow@${w}`] = await evaluate("__qss.overflow()");
}

/* --- 2. contrast: both themes, page and dialogs --- */
await resize(1440, 900, false);
await goto();
report.contrastDark = await evaluate("__qss.contrast()");
report.bordersDark = await evaluate("__qss.uiBorders()");

await evaluate("document.documentElement.setAttribute('data-theme','light')");
report.contrastLight = await evaluate("__qss.contrast()");
report.bordersLight = await evaluate("__qss.uiBorders()");

await evaluate("document.documentElement.setAttribute('data-theme','dark')");
for (const [key, id] of [
  ["terms", "termsModal"],
  ["reservation", "reservationModal"],
  ["manage", "manageModal"],
  ["a11y", "a11yModal"]
]) {
  const el = await evaluate(`(document.getElementById('${id}') ? 1 : 0)`);
  if (!el) continue;
  await evaluate(`document.getElementById('${id}').showModal()`);
  await new Promise((r) => setTimeout(r, 250));
  report[`bordersLight-${key}`] = await evaluate("__qss.uiBorders()");
  await evaluate(`document.getElementById('${id}').close()`);
  await new Promise((r) => setTimeout(r, 120));
}

/* --- 2b. sticky header + clipped content --- */
await resize(1440, 900, false);
await goto();
await evaluate("window.scrollTo(0, 1600)");
await new Promise((r) => setTimeout(r, 250));
report.stickyHeader = await evaluate(`(function () {
  var h = document.getElementById('siteHeader');
  var top = h ? Math.round(h.getBoundingClientRect().top) : -1;
  return { scrollY: Math.round(window.scrollY), headerTop: top, scrolledClass: h ? document.getElementById('siteHeader').classList.contains('is-scrolled') : false };
})()`);
try {
  report.clippedDesktop = await evaluate("__qss.clipped()");
} catch (err) {
  report.clippedDesktop = { error: String(err && err.message || err) };
}
// the desktop pass below is run on a fresh page
await resize(390, 844, true);
await goto();
report.clippedMobile = await evaluate("__qss.clipped()");
await new Promise((r) => setTimeout(r, 200));
try { await evaluate("window.scrollTo(0, 1600)"); } catch {}
await waitReady();

/* --- 2c. light-theme control borders inside dialogs --- */
await evaluate("document.documentElement.setAttribute('data-theme','light')");
for (const [key, id] of [
  ["terms", "termsModal"],
  ["reservation", "reservationModal"],
  ["a11y", "a11yModal"]
]) {
  await evaluate(`document.getElementById('${id}').showModal()`);
  await new Promise((r) => setTimeout(r, 250));
  report[`bordersLight-${key}`] = await evaluate("__qss.uiBorders()");
  await evaluate(`document.getElementById('${id}').close()`);
  await new Promise((r) => setTimeout(r, 120));
}
await evaluate("document.documentElement.setAttribute('data-theme','dark')");

/* --- 3. keyboard: base tab order at 390 --- */
await resize(390, 844, true);
await goto();
report.tabBase = await tabStops(40);

/* --- 4. mobile menu drawer: open, trap, Escape, restore --- */
await goto();
await evaluate("document.getElementById('menuOpen').click()");
await new Promise((r) => setTimeout(r, 400));
report.drawerOpenFocus = await evaluate("__qss.focusNow()");
report.drawerExpanded = await evaluate("document.getElementById('menuOpen').getAttribute('aria-expanded')");
report.drawerTrap = await tabStops(14);
await press("Escape");
await new Promise((r) => setTimeout(r, 450));
report.afterDrawerEscape = {
  focus: await evaluate("__qss.focusNow()"),
  open: await evaluate("document.getElementById('mobileMenu').classList.contains('is-open')")
};

/* --- 5. reservation dialog: focus trap + return --- */
await goto();
await evaluate("document.querySelector('.hero [data-open-reservation]').click()");
await new Promise((r) => setTimeout(r, 400));
report.reservationOpenFocus = await evaluate("__qss.focusNow()");
report.reservationTrap = await tabStops(14);
await press("Escape");
await new Promise((r) => setTimeout(r, 250));
report.afterReservationEscape = await evaluate("__qss.focusNow()");

/* --- 6. consent gate: checkbox reachable, accept disabled until checked --- */
await goto();
await evaluate("document.querySelector('[data-open-terms]').click()");
await new Promise((r) => setTimeout(r, 350));
const gate = { disabledBefore: await evaluate("document.getElementById('termsAccept').disabled") };
let reached = false;
for (let i = 0; i < 30; i += 1) {
  await press("Tab");
  const f = await evaluate("__qss.focusNow()");
  if (f.id === "termsAgree") { reached = true; break; }
}
if (reached) await press(" ", { text: " " });
gate.checkboxReached = reached;
gate.disabledAfterSpace = await evaluate("document.getElementById('termsAccept').disabled");
gate.checked = await evaluate("document.getElementById('termsAgree').checked");
gate.focusRing = await evaluate("__qss.focusNow()");
report.consentGate = gate;

/* --- 7. search drawer after the label restructure --- */
await goto();
await evaluate("document.querySelector('[data-open-search]').click()");
await new Promise((r) => setTimeout(r, 450));
report.search = {
  focus: await evaluate("__qss.focusNow()"),
  label: await evaluate("(document.querySelector('label[for=siteSearch]') || {}).textContent || ''"),
  clearHiddenInitially: await evaluate("document.getElementById('searchClear').hidden"),
  buttonsInsideInputRow: await evaluate("document.querySelectorAll('.search__field button').length"),
  results: await evaluate(`(function () {
    var input = document.getElementById('siteSearch');
    input.value = 'parking';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ count: document.querySelectorAll('.search-result').length, status: document.getElementById('searchStatus').textContent });
      }, 350);
    });
  })()`)
};
await evaluate("document.getElementById('searchClear').click()");
await new Promise((r) => setTimeout(r, 200));
report.search.clearedValue = await evaluate("document.getElementById('siteSearch').value");
report.search.clearHiddenAfter = await evaluate("document.getElementById('searchClear').hidden");

/* --- 8. booking + cancellation wiring, against the real API --- */
async function waitFor(expression, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

await goto();
await evaluate("localStorage.removeItem('qss_reservations'); localStorage.removeItem('qss_terms_accepted');");
apiDb.exec("DELETE FROM reservations");
await goto();
await evaluate("document.querySelector('[data-open-terms]').click()");
await new Promise((r) => setTimeout(r, 300));
await evaluate("document.getElementById('termsAgree').click()");
await evaluate("document.getElementById('termsAccept').click()");
await new Promise((r) => setTimeout(r, 300));

await evaluate(`(function () {
  document.querySelector('.hero [data-open-reservation]').click();
  var set = function (id, value) {
    var el = document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  var d = new Date(Date.now() + 86400000);
  var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  set('resName', 'Review Guest');
  set('resPhone', '9876543210');
  set('resGuests', '5');
  set('resDate', iso);
  set('resTime', '13:00');
  document.getElementById('reservationForm').requestSubmit();
  await new Promise((r) => setTimeout(r, 800));
  const booked = await waitFor("!document.getElementById('reservationSuccess').hidden");
})()`);
const booked = await waitFor("!document.getElementById('reservationSuccess').hidden");
const storedBooking = await evaluate("JSON.parse(localStorage.getItem('qss_reservations') || '[]')");
const serverRow = apiDb.prepare("SELECT id, name FROM reservations").get();
report.booking = {
  successShown: booked,
  stored: storedBooking,
  idShown: await evaluate("document.getElementById('resIdValue').textContent"),
  synced: storedBooking[0] && storedBooking[0].synced,
  serverRows: apiDb.prepare("SELECT COUNT(*) as count FROM reservations").get().count,
  serverIdMatches: Boolean(serverRow && storedBooking[0] && serverRow.id === storedBooking[0].id)
};

await evaluate("document.querySelector('#reservationSuccess [data-close-modal]').click()");
await new Promise((r) => setTimeout(r, 250));
await evaluate("document.querySelector('[data-open-manage]').click()");
await new Promise((r) => setTimeout(r, 350));
await evaluate("document.querySelector('[data-cancel]').click()");
await new Promise((r) => setTimeout(r, 350));
await evaluate("document.getElementById('confirmDelete').click()");
const cancelled = await waitFor("(JSON.parse(localStorage.getItem('qss_reservations') || '[]').length === 0)");
report.cancellation = {
  clearedLocalStorage: cancelled,
  remaining: await evaluate("JSON.parse(localStorage.getItem('qss_reservations') || '[]').length"),
  confirmClosed: await evaluate("!document.getElementById('confirmModal').open"),
  serverRowsAfter: apiDb.prepare("SELECT COUNT(*) as count FROM reservations").get().count,
  serverIdAfter: apiDb.prepare("SELECT id FROM reservations").get() || null
};

console.log(JSON.stringify(report, null, 2));

/* ---------- teardown ---------- */
try { ws.close(); } catch {}
try { chrome.kill(); } catch {}
server.close();
await new Promise((r) => setTimeout(r, 300));
