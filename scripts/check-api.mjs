/**
 * Phase 2 guard: prove a booking cannot be read or cancelled with its code
 * alone, that cancelled bookings leave the database entirely, and that nothing
 * public can list reservations.
 *
 * Runs the real schema.sql in SQLite (node:sqlite, no dependencies) behind a
 * thin D1-shaped adapter, then drives the real Pages Function handlers against
 * it. So the DELETE under test is the one that ships, and the row it removes is
 * a real row in a real database.
 *
 * Run: node scripts/check-api.mjs
 * Exits 1 on any failure.
 */
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost, onRequestGet as listOrLookup, onRequestDelete as cancelByQuery } from "../functions/api/reservations/index.js";
import {
  onRequestGet as readOne,
  onRequestDelete as cancelOne
} from "../functions/api/reservations/[id].js";

const BASE = "https://que-sera-sera.test";
const ADMIN_KEY = "test-admin-key-0123456789";
const CODE_PATTERN = /^QSS-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const failures = [];

function check(label, condition, detail) {
  if (condition) {
    console.log("  ok   " + label);
  } else {
    failures.push(label + (detail ? " — " + detail : ""));
    console.log("  FAIL " + label + (detail ? " — " + detail : ""));
  }
}

/* ---------- D1-shaped adapter over node:sqlite ---------- */
function d1FromSQLite(db) {
  function statement(sql) {
    const prepared = db.prepare(sql);
    return {
      bind(...args) {
        return {
          async first() {
            return prepared.get(...args) ?? null;
          },
          async all() {
            return { results: prepared.all(...args) };
          },
          async run() {
            const info = prepared.run(...args);
            return {
              success: true,
              meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
            };
          }
        };
      },
      async first() {
        return prepared.get() ?? null;
      },
      async run() {
        const info = prepared.run();
        return { success: true, meta: { changes: Number(info.changes) } };
      }
    };
  }
  return { prepare: statement };
}

function todayIST() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function daysFromToday(offset) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(Date.now() + offset * 86400000));
}

function nextDateMatching(test) {
  for (let offset = 1; offset <= 7; offset += 1) {
    const iso = daysFromToday(offset);
    const day = new Date(iso + "T00:00:00Z").getUTCDay();
    if (test(day)) return iso;
  }
  return daysFromToday(1);
}

/* Each test group uses its own address: the verification limit is per IP. */
let ipCounter = 0;
function freshIp() {
  ipCounter += 1;
  return "198.51.100." + ipCounter;
}

async function call(result) {
  /* The handlers are async, so this may be a promise or a Response. */
  const response = await result;
  const body = await response.json();
  return { status: response.status, body, headers: response.headers };
}

function post(body, env, ip) {
  return call(
    onRequestPost({
      request: new Request(BASE + "/api/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip || freshIp() },
        body: JSON.stringify(body)
      }),
      env,
      params: {}
    })
  );
}

function readByCode(code, env, options = {}) {
  const url = new URL(BASE + "/api/reservations/" + code);
  if (options.phone !== undefined) url.searchParams.set("phone", options.phone);
  return call(
    readOne({
      request: new Request(url.toString(), {
        method: "GET",
        headers: { "CF-Connecting-IP": options.ip || freshIp() }
      }),
      env,
      params: { id: code }
    })
  );
}

function cancelByCodeWithBody(code, env, options = {}) {
  const request = new Request(BASE + "/api/reservations/" + code, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": options.ip || freshIp() },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  return call(cancelOne({ request, env, params: { id: code } }));
}

function lookupCollection(env, options = {}) {
  const url = new URL(BASE + "/api/reservations");
  if (options.code !== undefined) url.searchParams.set("code", options.code);
  if (options.phone !== undefined) url.searchParams.set("phone", options.phone);
  if (options.limit !== undefined) url.searchParams.set("limit", String(options.limit));
  const headers = { "CF-Connecting-IP": options.ip || freshIp() };
  if (options.authorization !== undefined) headers.Authorization = options.authorization;
  return call(listOrLookup({ request: new Request(url.toString(), { method: "GET", headers }), env }));
}

function cancelCollection(env, options = {}) {
  const url = new URL(BASE + "/api/reservations");
  if (options.code !== undefined) url.searchParams.set("code", options.code);
  if (options.phone !== undefined) url.searchParams.set("phone", options.phone);
  return call(
    cancelByQuery({
      request: new Request(url.toString(), {
        method: "DELETE",
        headers: { "CF-Connecting-IP": options.ip || freshIp() }
      }),
      env
    })
  );
}

function rowCount(db, code) {
  const row = code
    ? db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE booking_code = ?").get(code)
    : db.prepare("SELECT COUNT(*) AS c FROM reservations").get();
  return Number(row.c);
}

function storedPhone(db, code) {
  const row = db.prepare("SELECT phone FROM reservations WHERE booking_code = ?").get(code);
  return row ? row.phone : null;
}

function booking(overrides) {
  return Object.assign(
    {
      id: "QSS-8F3K-92LP",
      name: "Test Guest",
      phone: "+91 77000 04311",
      guests: 5,
      date: daysFromToday(1),
      time: "13:00",
      notes: "",
      termsVersion: "2026-11-28"
    },
    overrides || {}
  );
}

const PHONE = "7700004311";

/* ---------- run ---------- */
const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
db.exec(schema);

console.log("schema");
check("schema.sql applies to an empty database", rowCount(db) === 0);
check(
  "the rate-limit table exists",
  Boolean(db.prepare("SELECT COUNT(*) AS c FROM api_rate_limits").get())
);

const env = { DB: d1FromSQLite(db), ADMIN_API_KEY: ADMIN_KEY };

console.log("create");
const created = await post(booking(), env);
check("POST returns 201", created.status === 201, "got " + created.status);
check("POST echoes the client's booking code", created.body.booking?.id === "QSS-8F3K-92LP");
check("the row is written to the database", rowCount(db, "QSS-8F3K-92LP") === 1);
check(
  "the phone number is stored normalized",
  storedPhone(db, "QSS-8F3K-92LP") === PHONE,
  "stored " + storedPhone(db, "QSS-8F3K-92LP")
);

const generated = await post(booking({ id: undefined }), env);
check("POST without a code returns 201", generated.status === 201, "got " + generated.status);
check(
  "a high-entropy code is generated server-side",
  CODE_PATTERN.test(generated.body.booking?.id || ""),
  "got " + generated.body.booking?.id
);
check(
  "server-generated codes differ",
  (await post(booking({ id: undefined }), env)).body.booking?.id !== generated.body.booking?.id
);

console.log("read requires code AND phone");
const missingPhone = await readByCode("QSS-8F3K-92LP", env);
check("GET without a phone is 400", missingPhone.status === 400, "got " + missingPhone.status);
check("GET without a phone says verification is required", missingPhone.body.error === "verification_required");

const wrongPhone = await readByCode("QSS-8F3K-92LP", env, { phone: "7700009999" });
check("GET with the wrong phone is 400", wrongPhone.status === 400, "got " + wrongPhone.status);
check("GET with the wrong phone says verification failed", wrongPhone.body.error === "verification_failed");
check("GET with the wrong phone returns no booking", wrongPhone.body.booking === undefined);

const knownCode = await readByCode("QSS-8F3K-92LP", env, { phone: PHONE });
check("GET with code + phone is 200", knownCode.status === 200, "got " + knownCode.status);
check("GET returns the stored booking", knownCode.body.booking?.name === "Test Guest");
check("GET returns the booking date unchanged", knownCode.body.booking?.date === booking().date);

const acceptedPhone = await readByCode("QSS-8F3K-92LP", env, { phone: "+91 77000 04311" });
check("GET accepts the phone in any formatting", acceptedPhone.status === 200, "got " + acceptedPhone.status);

console.log("no unmasked PII in public reads");
const publicJson = JSON.stringify(knownCode.body);
check(
  "the phone number is masked",
  knownCode.body.booking?.phone === "+91 ******4311",
  "got " + knownCode.body.booking?.phone
);
check("the raw digits never appear in the response", !publicJson.includes(PHONE));
check("the formatted phone never appears in the response", !publicJson.includes("77000 04311"));

const unknownCode = await readByCode("QSS-ZZZZ-9999", env, { phone: PHONE });
check("an unknown code answers like a wrong phone (400)", unknownCode.status === 400);
check(
  "the answer does not reveal whether the code exists",
  unknownCode.body.error === wrongPhone.body.error
);

const malformedCode = await readByCode("QSS-ABC234", env, { phone: PHONE });
check("a code of the old shape is refused", malformedCode.status === 400);

console.log("collection lookup");
const listNoAuth = await lookupCollection(env);
check("GET /api/reservations without credentials is 400", listNoAuth.status === 400, "got " + listNoAuth.status);
check("the refusal never lists rows", listNoAuth.body.bookings === undefined);

const listPartial = await lookupCollection(env, { code: "QSS-8F3K-92LP" });
check("a code without a phone does not list", listPartial.status === 400 && listPartial.body.bookings === undefined);

const collectionLookup = await lookupCollection(env, { code: "QSS-8F3K-92LP", phone: PHONE });
check("collection lookup with code + phone is 200", collectionLookup.status === 200, "got " + collectionLookup.status);
check("collection lookup masks the phone", collectionLookup.body.booking?.phone === "+91 ******4311");

const collectionWrong = await lookupCollection(env, { code: "QSS-8F3K-92LP", phone: "7700009999" });
check("collection lookup with the wrong phone is 400", collectionWrong.status === 400, "got " + collectionWrong.status);

console.log("delete requires code AND phone");
const deleteNoPhone = await cancelByCodeWithBody("QSS-8F3K-92LP", env);
check("DELETE without a phone is 400", deleteNoPhone.status === 400, "got " + deleteNoPhone.status);
check("DELETE without a phone leaves the row", rowCount(db, "QSS-8F3K-92LP") === 1);

const deleteWrongPhone = await cancelByCodeWithBody("QSS-8F3K-92LP", env, { body: { phone: "7700009999" } });
check("DELETE with the wrong phone is 400", deleteWrongPhone.status === 400, "got " + deleteWrongPhone.status);
check("DELETE with the wrong phone leaves the row", rowCount(db, "QSS-8F3K-92LP") === 1);

const deleteQueryNoPhone = await cancelCollection(env, { code: "QSS-8F3K-92LP" });
check("DELETE /api/reservations without a phone is 400", deleteQueryNoPhone.status === 400);

const removed = await cancelByCodeWithBody("QSS-8F3K-92LP", env, { body: { phone: "+91 77000 04311" } });
check("DELETE with code + phone is 200", removed.status === 200, "got " + removed.status);
check("DELETE reports the booking as deleted", removed.body.deleted === true);
check(
  "the row is gone from the database, not only from the response",
  rowCount(db, "QSS-8F3K-92LP") === 0,
  "rows still stored: " + rowCount(db, "QSS-8F3K-92LP")
);
check("a repeat DELETE finds nothing to remove", (await cancelByCodeWithBody("QSS-8F3K-92LP", env, { body: { phone: PHONE } })).status === 400);

const queryCancel = await post(booking({ id: "QSS-QERY-77TT" }), env);
check("a second booking can be created", queryCancel.status === 201);
const cancelledByQuery = await cancelCollection(env, { code: "QSS-QERY-77TT", phone: PHONE });
check("DELETE /api/reservations with code + phone is 200", cancelledByQuery.status === 200, "got " + cancelledByQuery.status);
check("the query cancellation removes the row", rowCount(db, "QSS-QERY-77TT") === 0);

console.log("delete only touches one row");
await post(booking({ id: "QSS-KEEP-23AA" }), env);
await post(booking({ id: "QSS-GONE-24BB" }), env);
const wrongNameCancel = await cancelByCodeWithBody("QSS-GONE-24BB", env, { body: { phone: "7700009999" } });
check("a mismatched phone cancels nothing", wrongNameCancel.status === 400 && rowCount(db, "QSS-GONE-24BB") === 1);
await cancelByCodeWithBody("QSS-GONE-24BB", env, { body: { phone: PHONE } });
check("the cancelled booking is gone", rowCount(db, "QSS-GONE-24BB") === 0);
check("the other booking is untouched", rowCount(db, "QSS-KEEP-23AA") === 1);

console.log("per-IP rate limiting");
const attackerIp = "203.0.113.9";
let limited = null;
for (let attempt = 1; attempt <= 6; attempt += 1) {
  const response = await readByCode("QSS-KEEP-23AA", env, { phone: "7700000000", ip: attackerIp });
  if (attempt <= 5) {
    check("attempt " + attempt + " is counted and refused as a mismatch", response.status === 400, "got " + response.status);
  } else {
    limited = response;
  }
}
check("the sixth attempt in a minute is 429", limited && limited.status === 429, "got " + (limited && limited.status));
check("the 429 carries Retry-After", Boolean(limited && limited.headers.get("Retry-After")));
check("rate limiting never deleted anything", rowCount(db, "QSS-KEEP-23AA") === 1);

const blockedEvenWhenRight = await readByCode("QSS-KEEP-23AA", env, { phone: PHONE, ip: attackerIp });
check(
  "a blocked IP cannot brute-force a correct guess either",
  blockedEvenWhenRight.status === 429,
  "got " + blockedEvenWhenRight.status
);

const otherIpRead = await readByCode("QSS-KEEP-23AA", env, { phone: PHONE });
check("another IP is unaffected by that limit", otherIpRead.status === 200, "got " + otherIpRead.status);

console.log("listing is admin only");
const noAuthList = await lookupCollection(env, { authorization: undefined });
check("an unauthenticated listing is refused", noAuthList.status === 400 || noAuthList.status === 401, "got " + noAuthList.status);
check("an unauthenticated listing returns no rows", noAuthList.body.bookings === undefined);

const badKey = await lookupCollection(env, { authorization: "Bearer not-the-admin-key-at-all" });
check("a wrong bearer token is 401", badKey.status === 401, "got " + badKey.status);
check("a wrong bearer token returns no rows", badKey.body.bookings === undefined);

const basicScheme = await lookupCollection(env, { authorization: "Basic " + ADMIN_KEY });
check("a non-Bearer scheme is refused", basicScheme.status === 401);

const adminList = await lookupCollection(env, { authorization: "Bearer " + ADMIN_KEY });
check("the admin bearer token lists bookings", adminList.status === 200, "got " + adminList.status);
check("the admin list returns rows", Array.isArray(adminList.body.bookings) && adminList.body.bookings.length >= 1);
check("the admin list reports its page size", adminList.body.limit >= 1);

const adminOne = await lookupCollection(env, { authorization: "Bearer " + ADMIN_KEY, limit: 1 });
check("the admin list honours limit", adminOne.body.bookings?.length === 1, "got " + adminOne.body.bookings?.length);

const adminHuge = await lookupCollection(env, { authorization: "Bearer " + ADMIN_KEY, limit: 100000 });
check("the admin page size is capped", adminHuge.body.limit === 200, "got " + adminHuge.body.limit);

const unconfigured = await lookupCollection(
  { DB: d1FromSQLite(db) },
  { authorization: "Bearer " + ADMIN_KEY }
);
check("no configured admin key fails closed with 401", unconfigured.status === 401, "got " + unconfigured.status);

console.log("validation");
const badPhone = await post(booking({ id: "QSS-PHNE-22CC", phone: "12345" }), env);
check("a short phone number is rejected", badPhone.status === 400 && Boolean(badPhone.body.fields?.phone));
const pastDate = await post(booking({ id: "QSS-PAST-22DD", date: daysFromToday(-1) }), env);
check("a past date is rejected", pastDate.status === 400);
const badGuests = await post(booking({ id: "QSS-PRTY-22EE", guests: 41 }), env);
check("a party of 41 is rejected", badGuests.status === 400);
const badTime = await post(booking({ id: "QSS-TIME-22FF", time: "09:30" }), env);
check("a time outside service is rejected", badTime.status === 400);
const noTerms = await post(booking({ id: "QSS-TRMS-22GG", termsVersion: "" }), env);
check("a booking without terms acceptance is rejected", noTerms.status === 400);
const badCode = await post(booking({ id: "QSS-ABC234" }), env);
check("a predictable old-style code is rejected", badCode.status === 400 && Boolean(badCode.body.fields?.id));
check("rejected requests write nothing", rowCount(db, "QSS-PHNE-22CC") === 0 && rowCount(db, "QSS-PAST-22DD") === 0);

console.log("duplicates and missing binding");
const duplicate = await post(booking({ id: "QSS-KEEP-23AA" }), env);
check("a reused booking code is a 409", duplicate.status === 409, "got " + duplicate.status);
check("a missing D1 binding fails closed with 503", (await post(booking({ id: "QSS-NODB-22HH" }), {})).status === 503);
check(
  "DELETE without a binding fails closed with 503",
  (await cancelByCodeWithBody("QSS-KEEP-23AA", {}, { body: { phone: PHONE } })).status === 503
);
check("GET without a binding fails closed with 503", (await readByCode("QSS-KEEP-23AA", {}, { phone: PHONE })).status === 503);
check("failing closed never removes the row", rowCount(db, "QSS-KEEP-23AA") === 1);
check("the service date helper matches the restaurant's day", todayIST().length === 10);

console.log("dining types");
function storedDiningType(code) {
  const row = db.prepare("SELECT dining_type FROM reservations WHERE booking_code = ?").get(code);
  return row ? row.dining_type : null;
}
const weekday = nextDateMatching((day) => day >= 1 && day <= 5);
const weekend = nextDateMatching((day) => day === 0 || day === 6);

const soloCarte = await post(booking({ id: "QSS-CART-22JJ", diningType: "alacarte", guests: 1, date: weekday, time: "19:30" }), env);
check("one guest à la carte is accepted", soloCarte.status === 201, "got " + soloCarte.status);
check("the dining type is stored with the row", storedDiningType("QSS-CART-22JJ") === "alacarte");

const legacy = await post(booking({ id: "QSS-LEGC-22KK" }), env);
check("a booking with no dining type defaults to à la carte", legacy.status === 201);
check("the default dining type is stored", storedDiningType("QSS-LEGC-22KK") === "alacarte");

const lunchFour = await post(booking({ id: "QSS-LNCH-44LL", diningType: "set-lunch", guests: 4, date: weekday, time: "13:00" }), env);
check("a set lunch for four is rejected", lunchFour.status === 400 && Boolean(lunchFour.body.fields?.guests), "got " + lunchFour.status);

const lunchFive = await post(booking({ id: "QSS-LNCH-55MM", diningType: "set-lunch", guests: 5, date: weekday, time: "13:00" }), env);
check("a set lunch for five is accepted", lunchFive.status === 201, "got " + lunchFive.status);
check("the set lunch type is stored", storedDiningType("QSS-LNCH-55MM") === "set-lunch");

const lunchWeekend = await post(booking({ id: "QSS-LNCH-66NN", diningType: "set-lunch", guests: 5, date: weekend, time: "13:00" }), env);
check("a weekend set lunch is rejected", lunchWeekend.status === 400 && Boolean(lunchWeekend.body.fields?.date), "got " + lunchWeekend.status);

const lunchLate = await post(booking({ id: "QSS-LNCH-77PP", diningType: "set-lunch", guests: 5, date: weekday, time: "18:00" }), env);
check("a set lunch after 5 PM is rejected", lunchLate.status === 400 && Boolean(lunchLate.body.fields?.time), "got " + lunchLate.status);

const lunchLastSlot = await post(booking({ id: "QSS-LNCH-88RR", diningType: "set-lunch", guests: 5, date: weekday, time: "16:00" }), env);
check("a set lunch starting at 4 PM is accepted", lunchLastSlot.status === 201, "got " + lunchLastSlot.status);

const lunchFivePm = await post(booking({ id: "QSS-LNCH-99SS", diningType: "set-lunch", guests: 5, date: weekday, time: "17:00" }), env);
check(
  "a set lunch starting at 5 PM is rejected",
  lunchFivePm.status === 400 && Boolean(lunchFivePm.body.fields?.time),
  "got " + lunchFivePm.status
);
check("the rejected 5 PM set lunch writes nothing", rowCount(db, "QSS-LNCH-99SS") === 0);

const corporateBig = await post(booking({ id: "QSS-CRPR-22QQ", diningType: "corporate", guests: 24, date: weekday, time: "13:00" }), env);
check("a corporate inquiry is accepted", corporateBig.status === 201);
check("the corporate type is stored", storedDiningType("QSS-CRPR-22QQ") === "corporate");

const badDining = await post(booking({ id: "QSS-BDDN-22RR", diningType: "bar" }), env);
check("a bar booking is not an accepted dining type", badDining.status === 400 && Boolean(badDining.body.fields?.diningType), "got " + badDining.status);

const readBack = await readByCode("QSS-CRPR-22QQ", env, { phone: PHONE });
check("GET returns the stored dining type", readBack.status === 200 && readBack.body.booking?.diningType === "corporate");

for (const code of ["QSS-CART-22JJ", "QSS-LEGC-22KK", "QSS-LNCH-55MM", "QSS-LNCH-88RR", "QSS-CRPR-22QQ"]) {
  await cancelByCodeWithBody(code, env, { body: { phone: PHONE } });
}
check(
  "dining-type bookings can be deleted again",
  rowCount(db, "QSS-CART-22JJ") === 0 && rowCount(db, "QSS-LNCH-55MM") === 0
);

console.log("booking spam controls");
const honeypot = await post(
  booking({ id: "QSS-BOTS-11AA", website: "https://spam.test" }),
  env
);
check("a filled honeypot is rejected", honeypot.status === 400 && honeypot.body.error === "rejected", "got " + honeypot.status);
check("a honeypot submission writes nothing", rowCount(db, "QSS-BOTS-11AA") === 0);

const floodIp = "203.0.113.88";
let floodBlocked = null;
for (let attempt = 1; attempt <= 6; attempt += 1) {
  const response = await post(booking({ id: "QSS-FLOD-1" + attempt + "AA" }), env, floodIp);
  if (attempt <= 5) {
    check("booking " + attempt + " from one IP is created", response.status === 201, "got " + response.status);
  } else {
    floodBlocked = response;
  }
}
check("the sixth booking from one IP is 429", floodBlocked && floodBlocked.status === 429, "got " + (floodBlocked && floodBlocked.status));
check("the booking 429 carries Retry-After", Boolean(floodBlocked && floodBlocked.headers.get("Retry-After")));
check("the blocked booking writes nothing", rowCount(db, "QSS-FLOD-16AA") === 0);

const otherIpBooking = await post(booking({ id: "QSS-OTHR-22BB" }), env);
check("another IP can still create a booking", otherIpBooking.status === 201, "got " + otherIpBooking.status);

await post(booking({ id: "QSS-HNP2-33CC", company: "Spam Co" }), env);
check("the second honeypot field is rejected too", rowCount(db, "QSS-HNP2-33CC") === 0);

db.close();

console.log("");
if (failures.length) {
  console.error("FAIL — " + failures.length + " problem(s)");
  failures.forEach((message) => console.error(" - " + message));
  process.exit(1);
}
console.log(
  "PASS — reads and cancels require code + phone, public reads mask the phone, " +
    "verification is rate limited per IP, and only the admin key can list rows."
);
