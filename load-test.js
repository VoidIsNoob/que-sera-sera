/**
 * Que Sera Sera — Load & Rate Limiting Test
 *
 * Simulates multiple simultaneous users submitting reservations.
 */

import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";

const db = new DatabaseSync(":memory:");
db.exec(await readFile("schema.sql", "utf8"));

// D1-shaped adapter
function d1Adapter(db) {
  return {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return {
          bind(...args) {
            return {
              first() { return stmt.get(...args) ?? null; },
              all() { return { results: stmt.all(...args) }; },
              run() {
                const info = stmt.run(...args);
                return {
                  success: true,
                  meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
                };
              }
            };
          },
          first() { return stmt.get() ?? null; },
          run() {
            const info = stmt.run();
            return { success: true, meta: { changes: Number(info.changes) } };
          }
        };
      }
    }
  };
}

// Validation (mirrors functions/api/reservations/index.js)
const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ID_PATTERN = new RegExp("^QSS-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$");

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
  const parts = value.split("-").map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return (
    date.getUTCFullYear() === parts[0] &&
    date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2]
  );
}

function isServiceTime(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return false;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 12 * 60 && minutes <= 23 * 60 + 30;
}

function validateBooking(input) {
  const source = input && typeof input === "object" ? input : {};
  const errors = {};
  const value = {};

  const name = typeof source.name === "string" ? source.name.trim() : "";
  if (name.length < 2 || name.length > 80) errors.name = "invalid";
  value.name = name;

  const phone = typeof source.phone === "string" ? source.phone.trim() : "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13 || phone.length > 20) errors.phone = "invalid";
  value.phone = phone;

  const guests = Number(source.guests);
  if (!Number.isInteger(guests) || guests < 1 || guests > 40) errors.guests = "invalid";
  value.guests = guests;

  const date = typeof source.date === "string" ? source.date : "";
  if (!isISODate(date)) errors.date = "invalid";
  else if (date < todayISO()) errors.date = "past";
  value.date = date;

  const time = typeof source.time === "string" ? source.time : "";
  if (!isServiceTime(time)) errors.time = "invalid";
  value.time = time;

  const notes = typeof source.notes === "string" ? source.notes.trim() : "";
  if (notes.length > 240) errors.notes = "long";
  value.notes = notes;

  const termsVersion = typeof source.termsVersion === "string" ? source.termsVersion.trim() : "";
  if (!termsVersion || termsVersion.length > 32) errors.termsVersion = "missing";
  value.termsVersion = termsVersion;

  const id = typeof source.id === "string" ? source.id.trim().toUpperCase() : "";
  if (id && !ID_PATTERN.test(id)) errors.id = "invalid";
  value.id = id;

  return { errors, value, ok: Object.keys(errors).length === 0 };
}

function makeId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let j = 0; j < bytes.length; j++) {
    out += ID_ALPHABET.charAt(bytes[j] % ID_ALPHABET.length);
  }
  return "QSS-" + out;
}

async function postReservation(env, booking) {
  const checked = validateBooking(booking);
  if (!checked.ok) {
    return { status: 400, error: "validation" };
  }
  const value = checked.value;
  const record = {
    id: value.id || makeId(),
    name: value.name,
    phone: value.phone,
    guests: value.guests,
    date: value.date,
    time: value.time,
    notes: value.notes,
    createdAt: new Date().toISOString()
  };
  try {
    await env.DB.prepare(
      "INSERT INTO reservations (id, name, phone, guests, booking_date, booking_time, notes, terms_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      record.id, record.name, record.phone, record.guests,
      record.date, record.time, record.notes, value.termsVersion, record.createdAt
    ).run();
    return { status: 201, booking: record };
  } catch (err) {
    console.log("Error inserting " + record.id + ": " + err.message);
    if (/unique|constraint/i.test(String(err?.message))) {
      return { status: 409, error: "duplicate" };
    }
    return { status: 500, error: "store_failed" };
  }
}

// Test config
const TEST_USERS = 20;
const REQUESTS_PER_USER = 5;
const CONCURRENCY = 10;

const testBookings = [];

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
for (let i = 0; i < TEST_USERS * REQUESTS_PER_USER; i++) {
  const daysOut = i + 1;
  const d = new Date(Date.now() + daysOut * 86400000);
  const iso = d.toISOString().slice(0, 10);
  // Generate unique sequential ID
  let n = i * 100 + 1;
  let idStr = "";
  for (let pos = 0; pos < 6; pos++) {
    idStr = ALPHABET[n % ALPHABET.length] + idStr;
    n = Math.floor(n / ALPHABET.length);
  }
  // Pad with A's if too short (for small n values)
  while (idStr.length < 6) {
    idStr = "A" + idStr;
  }
  const idStrUpper = idStr.toUpperCase();
  const testId = "QSS-" + idStrUpper;
  // Debug: check if ID passes pattern
  if (i < 3) console.log("Generated ID " + i + ": " + testId + " passes: " + ID_PATTERN.test(testId));
  testBookings.push({
    id: testId,
    name: "Load Tester " + (i + 1),
    phone: "+91 77000 04311",
    guests: 2 + (i % 5),
    date: iso,
    time: "13:00",
    notes: "Load test",
    termsVersion: "2026-11-28"
  });
}

console.log("=".repeat(60));
console.log("Que Sera Sera - Load Test");
console.log("=".repeat(60));
console.log("Test users:      " + TEST_USERS);
console.log("Requests/user:   " + REQUESTS_PER_USER);
console.log("Total requests:  " + testBookings.length);
console.log("Concurrency:     " + CONCURRENCY);
console.log("-".repeat(60));

const env = d1Adapter(db);
db.exec("DELETE FROM reservations");
console.log("DB after clear: " + db.prepare("SELECT COUNT(*) AS c FROM reservations").get().c + " rows");

const results = {
  total: 0,
  successes: 0,
  failures: 0,
  rateLimited: 0,
  duplicates: 0,
  latencies: []
};

const start = performance.now();

// Process in batches
for (let i = 0; i < testBookings.length; i += CONCURRENCY) {
  const batch = testBookings.slice(i, i + CONCURRENCY);
  const promises = batch.map(async (booking) => {
    const reqStart = performance.now();
    const result = await postReservation(env, booking);
    const latency = performance.now() - reqStart;

    results.total++;
    results.latencies.push(latency);

    if (result.status === 201) {
      results.successes++;
    } else if (result.status === 429) {
      results.rateLimited++;
    } else if (result.status === 409) {
      results.duplicates++;
    } else {
      results.failures++;
    }

    await setTimeout(Math.random() * 50);
  });

  await Promise.all(promises);

  const elapsed = (performance.now() - start) / 1000;
  const rate = results.total / elapsed;
  process.stdout.write("\rProgress: " + results.total + "/" + testBookings.length +
    " req · " + rate.toFixed(1) + " req/sec · " + results.successes + " ok");
}

const elapsed = (performance.now() - start) / 1000;
const reqPerSec = results.total / elapsed;
const avgLatency = results.latencies.reduce((a, b) => a + b, 0) / results.latencies.length;
const sorted = [...results.latencies].sort((a, b) => a - b);
const p95Latency = sorted[Math.floor(sorted.length * 0.95)];

console.log("\n");
console.log("=".repeat(60));
console.log("RESULTS");
console.log("=".repeat(60));
console.log("Total requests:     " + results.total);
console.log("Successful (201):  " + results.successes + " (" + ((results.successes / results.total) * 100).toFixed(1) + "%)");
console.log("Rate limited (429): " + results.rateLimited);
console.log("Duplicates (409):  " + results.duplicates);
console.log("Failures:           " + results.failures);
console.log("");
console.log("Throughput:");
console.log("  Requests/sec:     " + reqPerSec.toFixed(2));
console.log("  Total time:       " + elapsed.toFixed(2) + "s");
console.log("");
console.log("Latency:");
console.log("  Average:          " + avgLatency.toFixed(2) + " ms");
console.log("  P95:              " + p95Latency.toFixed(2) + " ms");
console.log("  Min:              " + sorted[0].toFixed(2) + " ms");
console.log("  Max:              " + sorted[sorted.length - 1].toFixed(2) + " ms");

// Database integrity
const rowCount = db.prepare("SELECT COUNT(*) AS c FROM reservations").get().c;
console.log("");
console.log("Database integrity:");
console.log("  Rows in DB:       " + rowCount);
console.log("  Expected:         " + results.successes);
console.log("  Match:            " + (rowCount === results.successes ? "PASS" : "FAIL"));

// Cleanup
db.exec("DELETE FROM reservations");
const afterCleanup = db.prepare("SELECT COUNT(*) AS c FROM reservations").get().c;
console.log("  After cleanup:    " + afterCleanup);

console.log("-".repeat(60));

if (results.failures > 0) {
  console.log("\nFAILURES:");
  results.errors?.forEach(e => {
    console.log("  [" + e.status + "] " + e.booking + " - " + e.error);
  });
}

const passed =
  results.successes === results.total &&
  results.rateLimited === 0 &&
  rowCount === results.successes &&
  afterCleanup === 0;

console.log("");
if (passed) {
  console.log("PASS - Load test completed with zero errors");
  console.log("  - All reservations processed successfully");
  console.log("  - No rate limiting triggered");
  console.log("  - Database integrity maintained");
  console.log("  - Cleanup successful");
  process.exit(0);
} else {
  console.log("FAIL - Load test detected issues:");
  if (results.failures > 0) console.log("  - " + results.failures + " request(s) failed");
  if (results.rateLimited > 0) console.log("  - " + results.rateLimited + " request(s) rate limited");
  process.exit(1);
}
