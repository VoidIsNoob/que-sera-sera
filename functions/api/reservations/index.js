/**
 * POST /api/reservations — record a booking request.
 *
 * Cloudflare Pages Function. The D1 binding is `DB` (see wrangler.toml).
 * This file also holds the field rules and row mapping shared with
 * [id].js, so validation lives in one place.
 *
 * The client sends the same payload it stores on the device, including the
 * reservation ID it generated, so the local record and the database row
 * always share one identifier.
 */

var ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export var ID_PATTERN = /^QSS-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/* Reservations are for restaurant dining only: no bar table booking. */
var DINING_TYPES = { alacarte: true, "set-lunch": true, corporate: true };
var SET_LUNCH_MIN_GUESTS = 5;
var SET_LUNCH_OPEN_MINUTES = 12 * 60;
var SET_LUNCH_CLOSE_MINUTES = 17 * 60;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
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

export function makeId() {
  var bytes = new Uint8Array(6);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  var out = "";
  for (var j = 0; j < bytes.length; j += 1) {
    /* 32 characters, and 256 is a multiple of 32, so this stays unbiased. */
    out += ID_ALPHABET.charAt(bytes[j] % ID_ALPHABET.length);
  }
  return "QSS-" + out;
}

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
  var digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13 || phone.length > 20) {
    errors.phone = "A phone number with 10 to 13 digits is required.";
  }
  value.phone = phone;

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
      if (!isNaN(lunchMinutes) && (lunchMinutes < SET_LUNCH_OPEN_MINUTES || lunchMinutes > SET_LUNCH_CLOSE_MINUTES)) {
        errors.time = "The set lunch is served from 12:00 PM to 5:00 PM.";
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

  var id = typeof source.id === "string" ? source.id.trim().toUpperCase() : "";
  if (id && !ID_PATTERN.test(id)) {
    errors.id = "That reservation ID is not usable.";
  }
  value.id = id;

  return { errors: errors, value: value, ok: Object.keys(errors).length === 0 };
}

export function rowToBooking(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    guests: Number(row.guests),
    date: row.booking_date,
    time: row.booking_time,
    notes: row.notes,
    diningType: row.dining_type || "alacarte",
    createdAt: row.created_at
  };
}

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

  var checked = validateBooking(payload);
  if (!checked.ok) return json({ error: "validation", fields: checked.errors }, 400);

  var value = checked.value;
  var booking = {
    id: value.id || makeId(),
    name: value.name,
    phone: value.phone,
    guests: value.guests,
    date: value.date,
    time: value.time,
    notes: value.notes,
    diningType: value.diningType,
    createdAt: new Date().toISOString()
  };

  try {
    await env.DB.prepare(
      "INSERT INTO reservations (id, name, phone, guests, booking_date, booking_time, notes, dining_type, terms_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        booking.id,
        booking.name,
        booking.phone,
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

export { json };
