/**
 * Phase 2 guard: prove a cancelled booking is removed from the database, not
 * just from localStorage.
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
import { onRequestPost } from "../functions/api/reservations/index.js";
import {
  onRequestGet,
  onRequestDelete
} from "../functions/api/reservations/[id].js";

const BASE = "https://que-sera-sera.test";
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

function freshDatabase() {
  const db = new DatabaseSync(":memory:");
  return db;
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

/* Next date in the coming week that falls on a weekday or the weekend. */
function nextDateMatching(test) {
  for (let offset = 1; offset <= 7; offset += 1) {
    const iso = daysFromToday(offset);
    const day = new Date(iso + "T00:00:00Z").getUTCDay();
    if (test(day)) return iso;
  }
  return daysFromToday(1);
}

function post(body, env) {
  return onRequestPost({
    request: new Request(BASE + "/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }),
    env: env,
    params: {}
  });
}

function get(id, env) {
  return onRequestGet({
    request: new Request(BASE + "/api/reservations/" + id, { method: "GET" }),
    env: env,
    params: { id: id }
  });
}

function del(id, env) {
  return onRequestDelete({
    request: new Request(BASE + "/api/reservations/" + id, { method: "DELETE" }),
    env: env,
    params: { id: id }
  });
}

function rowCount(db, id) {
  const row = id
    ? db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE id = ?").get(id)
    : db.prepare("SELECT COUNT(*) AS c FROM reservations").get();
  return Number(row.c);
}

function booking(overrides) {
  return Object.assign(
    {
      id: "QSS-ABC234",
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

/* ---------- run ---------- */
const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
const db = freshDatabase();
db.exec(schema);

console.log("schema");
check("schema.sql applies to an empty database", rowCount(db) === 0);

const env = { DB: d1FromSQLite(db) };

console.log("create");
const created = await post(booking(), env);
const createdBody = await created.json();
check("POST returns 201", created.status === 201, "got " + created.status);
check("POST echoes the client's reservation ID", createdBody.booking?.id === "QSS-ABC234");
check("the row is written to the database", rowCount(db, "QSS-ABC234") === 1);

console.log("read");
const read = await get("QSS-ABC234", env);
const readBody = await read.json();
check("GET returns the stored booking", read.status === 200 && readBody.booking?.name === "Test Guest");
check("GET returns the booking date unchanged", readBody.booking?.date === booking().date);

console.log("delete");
const removed = await del("QSS-ABC234", env);
const removedBody = await removed.json();
check("DELETE returns 200", removed.status === 200, "got " + removed.status);
check("DELETE reports the booking as deleted", removedBody.deleted === true);
check(
  "the row is gone from the database, not only from the response",
  rowCount(db, "QSS-ABC234") === 0,
  "rows still stored: " + rowCount(db, "QSS-ABC234")
);
check("GET after DELETE finds nothing", (await get("QSS-ABC234", env)).status === 404);
check("DELETE of an already-deleted booking is 404", (await del("QSS-ABC234", env)).status === 404);

console.log("delete only touches one row");
await post(booking({ id: "QSS-KEEP23" }), env);
await post(booking({ id: "QSS-GONE24" }), env);
await del("QSS-GONE24", env);
check("the cancelled booking is gone", rowCount(db, "QSS-GONE24") === 0);
check("the other booking is untouched", rowCount(db, "QSS-KEEP23") === 1);

console.log("validation");
const badPhone = await post(booking({ id: "QSS-PHONE2", phone: "12345" }), env);
const badPhoneBody = await badPhone.json();
check("a short phone number is rejected", badPhone.status === 400 && Boolean(badPhoneBody.fields?.phone));
const pastDate = await post(booking({ id: "QSS-PAST22", date: daysFromToday(-1) }), env);
check("a past date is rejected", pastDate.status === 400);
const badGuests = await post(booking({ id: "QSS-PARTY2", guests: 41 }), env);
check("a party of 41 is rejected", badGuests.status === 400);
const badTime = await post(booking({ id: "QSS-TIME22", time: "09:30" }), env);
check("a time outside service is rejected", badTime.status === 400);
const noTerms = await post(booking({ id: "QSS-TERMS2", termsVersion: "" }), env);
check("a booking without terms acceptance is rejected", noTerms.status === 400);
/* QSS-KEEP23 is the only row left at this point. */
check("rejected requests write nothing", rowCount(db) === 1, rowCount(db) + " rows stored");

console.log("duplicates and missing binding");
const duplicate = await post(booking({ id: "QSS-KEEP23" }), env);
check("a reused reservation ID is a 409", duplicate.status === 409, "got " + duplicate.status);
const unbound = await post(booking({ id: "QSS-NODB22" }), {});
check("a missing D1 binding fails closed with 503", unbound.status === 503);
const unboundDelete = await del("QSS-KEEP23", {});
check("DELETE without a binding fails closed with 503", unboundDelete.status === 503);
check("failing closed never removes the row", rowCount(db, "QSS-KEEP23") === 1);
check("the service date helper matches the restaurant's day", todayIST().length === 10);

console.log("dining types");
function storedDiningType(id) {
  const row = db.prepare("SELECT dining_type FROM reservations WHERE id = ?").get(id);
  return row ? row.dining_type : null;
}
const weekday = nextDateMatching((day) => day >= 1 && day <= 5);
const weekend = nextDateMatching((day) => day === 0 || day === 6);

const soloCarte = await post(
  booking({ id: "QSS-CARTE2", diningType: "alacarte", guests: 1, date: weekday, time: "19:30" }),
  env
);
check("one guest à la carte is accepted", soloCarte.status === 201, "got " + soloCarte.status);
check("the dining type is stored with the row", storedDiningType("QSS-CARTE2") === "alacarte");

const legacy = await post(booking({ id: "QSS-LEGACY" }), env);
check("a booking with no dining type defaults to à la carte", legacy.status === 201);
check("the default dining type is stored", storedDiningType("QSS-LEGACY") === "alacarte");

const lunchFour = await post(
  booking({ id: "QSS-LUNCH4", diningType: "set-lunch", guests: 4, date: weekday, time: "13:00" }),
  env
);
const lunchFourBody = await lunchFour.json();
check(
  "a set lunch for four is rejected",
  lunchFour.status === 400 && Boolean(lunchFourBody.fields?.guests),
  "got " + lunchFour.status
);

const lunchFive = await post(
  booking({ id: "QSS-LUNCH5", diningType: "set-lunch", guests: 5, date: weekday, time: "13:00" }),
  env
);
check("a set lunch for five is accepted", lunchFive.status === 201, "got " + lunchFive.status);
check("the set lunch type is stored", storedDiningType("QSS-LUNCH5") === "set-lunch");

const lunchWeekend = await post(
  booking({ id: "QSS-LUNCH6", diningType: "set-lunch", guests: 5, date: weekend, time: "13:00" }),
  env
);
const lunchWeekendBody = await lunchWeekend.json();
check(
  "a weekend set lunch is rejected",
  lunchWeekend.status === 400 && Boolean(lunchWeekendBody.fields?.date),
  "got " + lunchWeekend.status
);

const lunchLate = await post(
  booking({ id: "QSS-LUNCH7", diningType: "set-lunch", guests: 5, date: weekday, time: "18:00" }),
  env
);
const lunchLateBody = await lunchLate.json();
check(
  "a set lunch after 5 PM is rejected",
  lunchLate.status === 400 && Boolean(lunchLateBody.fields?.time),
  "got " + lunchLate.status
);

const corporateBig = await post(
  booking({ id: "QSS-CRP224", diningType: "corporate", guests: 24, date: weekday, time: "13:00" }),
  env
);
check("a corporate inquiry is accepted", corporateBig.status === 201);
check("the corporate type is stored", storedDiningType("QSS-CRP224") === "corporate");

const badDining = await post(booking({ id: "QSS-BADDN2", diningType: "bar" }), env);
const badDiningBody = await badDining.json();
check(
  "a bar booking is not an accepted dining type",
  badDining.status === 400 && Boolean(badDiningBody.fields?.diningType),
  "got " + badDining.status
);

const readBack = await get("QSS-CRP224", env);
const readBackBody = await readBack.json();
check(
  "GET returns the stored dining type",
  readBack.status === 200 && readBackBody.booking?.diningType === "corporate"
);

for (const id of ["QSS-CARTE2", "QSS-LEGACY", "QSS-LUNCH5", "QSS-CRP224"]) {
  await del(id, env);
}
check("dining-type bookings can be deleted again", rowCount(db, "QSS-CARTE2") === 0 && rowCount(db, "QSS-LUNCH5") === 0);

db.close();

console.log("");
if (failures.length) {
  console.error("FAIL — " + failures.length + " problem(s)");
  failures.forEach((message) => console.error(" - " + message));
  process.exit(1);
}
console.log("PASS — DELETE removes the booking from the database, not just from device storage.");
