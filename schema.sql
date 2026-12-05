-- Que Sera Sera — booking database (Cloudflare D1 / SQLite dialect)
--
-- Create the database, then apply this file to it:
--   npx wrangler d1 create qss-bookings
--   npx wrangler d1 execute qss-bookings --remote --file=schema.sql
-- Put the issued database id in wrangler.toml before deploying.
--
-- Existing databases: this file creates tables, it does not alter them. Apply
-- migrations/0002-dining-type.sql and migrations/0003-booking-codes.sql once to
-- a database created before those changes.
--
-- Only what is needed to hold a table and to delete it again: no accounts,
-- no email, no marketing fields. Cancelling a reservation runs
-- DELETE FROM reservations (see functions/api/reservations/[id].js), which
-- removes the row permanently; there is no "cancelled" state to fall back on.
--
-- booking_code is a high-entropy reference (QSS-8F3K-92LP) generated with
-- crypto.getRandomValues. It is not sufficient on its own: every read and every
-- cancel also requires the normalized phone number on the row.
--
-- phone is stored as the 10 significant digits (e.g. 7700004311) so a lookup
-- matches however the guest typed it. Responses mask it.

CREATE TABLE IF NOT EXISTS reservations (
  booking_code  TEXT PRIMARY KEY,
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL,
  guests        INTEGER NOT NULL,
  booking_date  TEXT    NOT NULL,
  booking_time  TEXT    NOT NULL,
  notes         TEXT    NOT NULL DEFAULT '',
  dining_type   TEXT    NOT NULL DEFAULT 'alacarte',
  terms_version TEXT    NOT NULL,
  created_at    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reservations_date ON reservations (booking_date);
CREATE INDEX IF NOT EXISTS idx_reservations_created ON reservations (created_at);

-- Shared counter behind the 5-attempts-per-minute verification limit. It has to
-- live in D1: Pages Functions run in many isolates, where an in-memory counter
-- would simply multiply the limit by the number of instances.
CREATE TABLE IF NOT EXISTS api_rate_limits (
  ip_key       TEXT PRIMARY KEY,
  hits         INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON api_rate_limits (window_start);
