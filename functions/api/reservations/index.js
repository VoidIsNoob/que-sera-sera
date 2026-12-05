/**
 * /api/reservations — booking creation, verified lookup and verified cancel.
 *
 * Cloudflare Pages Function. The D1 binding is `DB` (see wrangler.toml).
 * This file also holds the field rules, the booking-code rules and the row
 * mapping shared with [id].js, so validation lives in one place.
 *
 * Access model
 * ------------
 * A booking code is never enough on its own. Reading or cancelling a booking
 * requires BOTH the code and the phone number the table was booked with, so a
 * code that leaks (a screenshot, a shared message) cannot be replayed by
 * someone who does not hold the phone. Codes are generated with
 * crypto.getRandomValues, so they cannot be enumerated either.
 *
 * The only endpoint that returns many rows is the admin list, which requires
 * `Authorization: Bearer <ADMIN_API_KEY>` and is compared in constant time.
 * There is no unauthenticated listing path.
 */

var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/* 8 characters in two groups, e.g. QSS-8F3K-92LP. */
export var BOOKING_CODE_PATTERN = /^QSS-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
/* Kept as an alias for modules written against the old name. */
export var ID_PATTERN = BOOKING_CODE_PATTERN;

/* Reservations are for restaurant dining only: no bar table booking. */
var DINING_TYPES = { alacarte: true, "set-lunch": true, corporate: true };
var SET_LUNCH_MIN_GUESTS = 5;
var SET_LUNCH_OPEN_MINUTES = 12 * 60;
/* The set lunch ends at 5:00 PM, so 4:00 PM is the last start time. */
var SET_LUNCH_LAST_START_MINUTES = 16 * 60;

/* Verification attempts: 5 per IP per rolling minute. */
var RATE_WINDOW_MS = 60 * 1000;
var RATE_MAX_ATTEMPTS = 5;
var RATE_RETENTION_MS = 10 * 60 * 1000;

/* Booking creation: 5 per IP per 10 minutes, enough for a household or a
   restaurant host filling in bookings, far too few for a bot flood. */
var POST_RATE_WINDOW_MS = 10 * 60 * 1000;
var POST_RATE_MAX_ATTEMPTS = 5;

var ADMIN_PAGE_DEFAULT = 50;
var ADMIN_PAGE_MAX = 200;
/* A short key is a misconfiguration, not a secret. Fail closed. */
var ADMIN_KEY_MIN_LENGTH = 16;

export function json(body, status, extraHeaders) {
  var headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
  if (extraHeaders) {
    Object.keys(extraHeaders).forEach(function (name) {
      headers[name] = extraHeaders[name];
    });
  }
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: headers
  });
}

/* The restaurant's day, not the caller's device clock. */
function todayISO() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function isISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var parts = value.split("-").map(Number);
  var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return (
    date.getUTCFullYear() === parts[0] &&
    date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2]
  );
}

function minutesSinceMidnight(value) {
  var match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/* Mirrors the time input on the form: 12:00 to 23:30. */
function isServiceTime(value) {
  var minutes = minutesSinceMidnight(value);
  return !isNaN(minutes) && minutes >= 12 * 60 && minutes <= 23 * 60 + 30;
}

function isWeekend(isoDate) {
  var parts = isoDate.split("-").map(Number);
  var day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
  return day === 0 || day === 6;
}

/* ---------- phone helpers ---------- */

/* One canonical form for storage and comparison: the 10 significant digits.
   "+91 77000 04311" and "917700004311" both become "7700004311". */
export function normalizePhone(value) {
  var digits = String(value == null ? "" : value).replace(/\D/g, "");
  digits = digits.replace(/^0+/, "");
  if (digits.length > 10) digits = digits.slice(-10);
  return digits.length === 10 ? digits : "";
}

export function formatPhone(normalized) {
  if (!normalized || normalized.length !== 10) return "";
  return "+91 " + normalized.slice(0, 5) + " " + normalized.slice(5);
}

/* Public responses never carry the full number. */
export function maskPhone(normalized) {
  if (!normalized || normalized.length !== 10) return "";
  return "+91 ******" + normalized.slice(-4);
}

/* ---------- booking codes ---------- */

export function makeBookingCode() {
  var cryptoImpl = globalThis.crypto;
  if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== "function") {
    /* Fail closed: a predictable code would defeat the point of the code. */
    throw new Error("secure_random_unavailable");
  }
  var bytes = new Uint8Array(8);
  cryptoImpl.getRandomValues(bytes);
  var out = "";
  for (var i = 0; i < bytes.length; i += 1) {
    /* 32 characters, and 256 is a multiple of 32, so this stays unbiased. */
    out += CODE_ALPHABET.charAt(bytes[i] % CODE_ALPHABET.length);
  }
  return "QSS-" + out.slice(0, 4) + "-" + out.slice(4);
}

export function normalizeCode(value) {
  return String(value == null ? "" : value).trim().toUpperCase();
}

/* ---------- validation ---------- */

export function validateBooking(input) {
  var source = input && typeof input === "object" ? input : {};
  var errors = {};
  var value = {};

  var name = typeof source.name === "string" ? source.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    errors.name = "Please give a name of 2 to 80 characters.";
  }
  value.name = name;

  var phone = typeof source.phone === "string" ? source.phone.trim() : "";
  var phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 10 || phoneDigits.length > 13 || phone.length > 20) {
    errors.phone = "A phone number with 10 to 13 digits is required.";
  }
  /* Stored normalized so a lookup with any equivalent formatting matches. */
  value.phone = normalizePhone(phone);
  if (!value.phone && !errors.phone) {
    errors.phone = "A phone number with 10 to 13 digits is required.";
  }

  /* Older clients send no dining type; the safe default is the à la carte
     menu, which carries no party minimum. */
  var diningType = typeof source.diningType === "string" ? source.diningType.trim() : "";
  if (!diningType) diningType = "alacarte";
  if (!Object.prototype.hasOwnProperty.call(DINING_TYPES, diningType)) {
    errors.diningType = "That dining type cannot be requested here.";
  }
  value.diningType = diningType;

  var guests = Number(source.guests);
  if (!Number.isInteger(guests) || guests < 1 || guests > 40) {
    errors.guests = "Parties of 1 to 40 can be requested here.";
  }
  value.guests = guests;

  var date = typeof source.date === "string" ? source.date : "";
  if (!isISODate(date)) {
    errors.date = "A date in YYYY-MM-DD form is required.";
  } else if (date < todayISO()) {
    errors.date = "That date has passed.";
  }
  value.date = date;

  var time = typeof source.time === "string" ? source.time : "";
  if (!isServiceTime(time)) {
    errors.time = "A time between 12:00 and 23:30 is required.";
  }
  value.time = time;

  /* The five-guest minimum and the weekday 12:00–5:00 PM window belong to
     the set lunch package alone. */
  if (diningType === "set-lunch") {
    if (!errors.guests && guests < SET_LUNCH_MIN_GUESTS) {
      errors.guests = "The set lunch is for five guests or more.";
    }
    if (!errors.date && isWeekend(date)) {
      errors.date = "The set lunch is served Monday to Friday.";
    }
    if (!errors.time) {
      var lunchMinutes = minutesSinceMidnight(time);
      if (!isNaN(lunchMinutes) && (lunchMinutes < SET_LUNCH_OPEN_MINUTES || lunchMinutes > SET_LUNCH_LAST_START_MINUTES)) {
        errors.time = "The set lunch is served from 12:00 PM to 5:00 PM, with the last start time at 4:00 PM.";
      }
    }
  }

  var notes = typeof source.notes === "string" ? source.notes.trim() : "";
  if (notes.length > 240) {
    errors.notes = "Notes are limited to 240 characters.";
  }
  value.notes = notes;

  var termsVersion = typeof source.termsVersion === "string" ? source.termsVersion.trim() : "";
  if (!termsVersion || termsVersion.length > 32) {
    errors.termsVersion = "Terms acceptance is required.";
  }
  value.termsVersion = termsVersion;

  var code = normalizeCode(source.bookingCode || source.id);
  if (code && !BOOKING_CODE_PATTERN.test(code)) {
    errors.id = "That booking code is not usable.";
  }
  value.code = code;

  return { errors: errors, value: value, ok: Object.keys(errors).length === 0 };
}

/* ---------- row mapping ---------- */

function baseBooking(row) {
  return {
    id: row.booking_code,
    name: row.name,
    guests: Number(row.guests),
    date: row.booking_date,
    time: row.booking_time,
    notes: row.notes,
    diningType: row.dining_type || "alacarte",
    createdAt: row.created_at
  };
}

/* The guest who just created the booking gets their own number back, in a
   readable form, because the confirmation screen shows it. */
export function rowToBooking(row) {
  var booking = baseBooking(row);
  var phone = normalizePhone(row.phone);
  booking.phone = formatPhone(phone) || String(row.phone || "");
  return booking;
}

/* Anything read back later is masked: enough to recognise the booking, not
   enough to be worth harvesting. */
export function toPublicBooking(row) {
  var booking = baseBooking(row);
  booking.phone = maskPhone(normalizePhone(row.phone));
  return booking;
}

/* ---------- IP rate limiting ---------- */

export function clientIp(request) {
  var headers = request.headers;
  var raw = headers.get("CF-Connecting-IP") || headers.get("X-Forwarded-For") || "";
  var first = String(raw).split(",")[0].trim();
  return (first || "unknown").slice(0, 64);
}

/**
 * Counts one attempt for this IP in the current window of its scope.
 * Returns { limited, retryAfter } or { error: true } when the shared counter
 * cannot be written. A limiter that silently stops counting is worse than no
 * limiter, so callers fail closed on `error`.
 *
 * The scope keeps verification attempts and booking creations in separate
 * buckets, so a lookup cannot use up a guest's ability to book.
 */
async function countAttempt(env, request, scope, windowMs, max) {
  var windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  var key = scope + "|" + clientIp(request) + "|" + windowStart;
  try {
    await env.DB.prepare(
      "INSERT INTO api_rate_limits (ip_key, hits, window_start) VALUES (?, 1, ?) " +
        "ON CONFLICT(ip_key) DO UPDATE SET hits = hits + 1"
    )
      .bind(key, windowStart)
      .run();
    var row = await env.DB.prepare("SELECT hits FROM api_rate_limits WHERE ip_key = ?").bind(key).first();
    var hits = row ? Number(row.hits) : max + 1;

    if (hits === 1) {
      /* New window: drop counters nobody can be inside of any more. */
      await env.DB.prepare("DELETE FROM api_rate_limits WHERE window_start < ?")
        .bind(windowStart - RATE_RETENTION_MS)
        .run();
    }

    if (hits > max) {
      var retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - Date.now()) / 1000));
      return { limited: true, retryAfter: retryAfter };
    }
    return { limited: false };
  } catch (error) {
    return { error: true };
  }
}

/* Reads and cancels: 5 attempts per IP per minute. */
export function rateLimit(env, request) {
  return countAttempt(env, request, "verify", RATE_WINDOW_MS, RATE_MAX_ATTEMPTS);
}

/* Booking creation: 5 rows per IP per 10 minutes. */
export function postRateLimit(env, request) {
  return countAttempt(env, request, "post", POST_RATE_WINDOW_MS, POST_RATE_MAX_ATTEMPTS);
}

/* A hidden input no guest can see or tab to. Only scripted form fillers put
   anything in it, so a filled field is a bot. */
var HONEYPOT_FIELDS = ["website", "company"];

export function isHoneypotTripped(payload) {
  if (!payload || typeof payload !== "object") return false;
  return HONEYPOT_FIELDS.some(function (field) {
    return typeof payload[field] === "string" && payload[field].trim().length > 0;
  });
}

export function rateLimitedResponse(retryAfter) {
  return json(
    { error: "rate_limited", message: "Too many attempts. Please wait a minute and try again." },
    429,
    { "Retry-After": String(retryAfter) }
  );
}

/* ---------- admin authentication ---------- */

async function constantTimeEqual(a, b) {
  var encoder = new TextEncoder();
  var pair = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b))
  ]);
  var left = new Uint8Array(pair[0]);
  var right = new Uint8Array(pair[1]);
  var diff = 0;
  for (var i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

/**
 * Checks `Authorization: Bearer <ADMIN_API_KEY>`. Both sides are hashed first,
 * so the comparison never depends on length, and every byte is always read.
 * A missing or undersized key fails closed: with no key configured there is
 * no way to list reservations at all.
 */
export async function isAuthorizedAdmin(request, env) {
  var expected = env && typeof env.ADMIN_API_KEY === "string" ? env.ADMIN_API_KEY : "";
  if (expected.length < ADMIN_KEY_MIN_LENGTH) return false;
  var header = request.headers.get("Authorization") || "";
  var match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return false;
  try {
    return await constantTimeEqual(match[1], expected);
  } catch (error) {
    return false;
  }
}

/* ---------- shared verified lookup / delete ---------- */

/* DELETE bodies are allowed, but the query string is the fallback. */
export async function phoneFromRequest(request, url) {
  var fromQuery = normalizePhone(url.searchParams.get("phone"));
  if (fromQuery) return fromQuery;
  try {
    var payload = await request.json();
    return normalizePhone(payload && payload.phone);
  } catch (error) {
    return "";
  }
}

export function verificationRequired() {
  return json(
    {
      error: "verification_required",
      message: "A booking code and the phone number used to book are both required."
    },
    400
  );
}

/* Deliberately identical for "no such booking" and "wrong phone": the caller
   learns whether their pair is right, never whether a code exists. */
export function verificationFailed() {
  return json(
    {
      error: "verification_failed",
      message: "That booking code and phone number do not match a booking."
    },
    400
  );
}

export async function findVerifiedBooking(env, code, phone) {
  return env.DB.prepare("SELECT * FROM reservations WHERE booking_code = ? AND phone = ?")
    .bind(code, phone)
    .first();
}

export async function deleteVerifiedBooking(env, code, phone) {
  var result = await env.DB.prepare("DELETE FROM reservations WHERE booking_code = ? AND phone = ?")
    .bind(code, phone)
    .run();
  return result && result.meta ? Number(result.meta.changes) : 0;
}

/* ---------- handlers ---------- */

export async function onRequestPost(context) {
  var request = context.request;
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var payload;
  try {
    payload = await request.json();
  } catch (error) {
    return json({ error: "invalid_json" }, 400);
  }

  if (isHoneypotTripped(payload)) {
    return json(
      { error: "rejected", message: "This request could not be processed." },
      400
    );
  }

  var gate = await postRateLimit(env, request);
  if (gate.error) return json({ error: "unavailable" }, 503);
  if (gate.limited) return rateLimitedResponse(gate.retryAfter);

  var checked = validateBooking(payload);
  if (!checked.ok) return json({ error: "validation", fields: checked.errors }, 400);

  var value = checked.value;
  var code;
  try {
    code = value.code || makeBookingCode();
  } catch (error) {
    return json({ error: "unavailable" }, 503);
  }

  var booking = {
    id: code,
    name: value.name,
    phone: formatPhone(value.phone),
    guests: value.guests,
    date: value.date,
    time: value.time,
    notes: value.notes,
    diningType: value.diningType,
    createdAt: new Date().toISOString()
  };

  try {
    await env.DB.prepare(
      "INSERT INTO reservations (booking_code, name, phone, guests, booking_date, booking_time, notes, dining_type, terms_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        booking.id,
        booking.name,
        value.phone,
        booking.guests,
        booking.date,
        booking.time,
        booking.notes,
        booking.diningType,
        value.termsVersion,
        booking.createdAt
      )
      .run();
  } catch (error) {
    if (/unique|constraint/i.test(String(error && error.message))) {
      return json({ error: "duplicate" }, 409);
    }
    return json({ error: "store_failed" }, 500);
  }

  return json({ booking: booking }, 201);
}

/**
 * GET /api/reservations
 *   ?code=QSS-…&phone=…        one booking, phone masked (5 attempts/minute/IP)
 *   Authorization: Bearer …    the full list (admin only, paginated)
 * Anything else is refused: there is no public listing.
 */
export async function onRequestGet(context) {
  var request = context.request;
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var url = new URL(request.url);

  if (request.headers.has("Authorization")) {
    if (!(await isAuthorizedAdmin(request, env))) {
      return json({ error: "unauthorized" }, 401);
    }
    var requested = Number(url.searchParams.get("limit"));
    var limit =
      Number.isFinite(requested) && requested > 0
        ? Math.min(Math.floor(requested), ADMIN_PAGE_MAX)
        : ADMIN_PAGE_DEFAULT;
    var rows;
    try {
      rows = await env.DB.prepare("SELECT * FROM reservations ORDER BY created_at DESC LIMIT ?")
        .bind(limit)
        .all();
    } catch (error) {
      return json({ error: "lookup_failed" }, 500);
    }
    var list = rows && rows.results ? rows.results : [];
    return json({ bookings: list.map(rowToBooking), count: list.length, limit: limit });
  }

  var code = normalizeCode(url.searchParams.get("code") || url.searchParams.get("id"));
  var phone = normalizePhone(url.searchParams.get("phone"));
  if (!code || !phone) return verificationRequired();
  if (!BOOKING_CODE_PATTERN.test(code)) return verificationFailed();

  var gate = await rateLimit(env, request);
  if (gate.error) return json({ error: "unavailable" }, 503);
  if (gate.limited) return rateLimitedResponse(gate.retryAfter);

  var row;
  try {
    row = await findVerifiedBooking(env, code, phone);
  } catch (error) {
    return json({ error: "lookup_failed" }, 500);
  }
  if (!row) return verificationFailed();
  return json({ booking: toPublicBooking(row) });
}

/**
 * DELETE /api/reservations?code=…&phone=…
 * Cancels only when the code AND the phone match the row, then deletes the row
 * outright. There is no soft-delete: a cancelled booking leaves nothing behind.
 */
export async function onRequestDelete(context) {
  var request = context.request;
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var url = new URL(request.url);
  var code = normalizeCode(url.searchParams.get("code") || url.searchParams.get("id"));
  var phone = await phoneFromRequest(request, url);
  if (!code || !phone) return verificationRequired();
  if (!BOOKING_CODE_PATTERN.test(code)) return verificationFailed();

  var gate = await rateLimit(env, request);
  if (gate.error) return json({ error: "unavailable" }, 503);
  if (gate.limited) return rateLimitedResponse(gate.retryAfter);

  var changes;
  try {
    changes = await deleteVerifiedBooking(env, code, phone);
  } catch (error) {
    return json({ error: "delete_failed" }, 500);
  }
  if (!changes) return verificationFailed();
  return json({ deleted: true, id: code });
}
