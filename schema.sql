-- Que Sera Sera — booking database (Cloudflare D1 / SQLite dialect)
--
-- Create the database, then apply this file to it:
--   npx wrangler d1 create qss-bookings
--   npx wrangler d1 execute qss-bookings --remote --file=schema.sql
-- Put the issued database id in wrangler.toml before deploying.
--
-- Existing databases: this file creates a table, it does not alter one. Apply
-- migrations/0002-dining-type.sql once to add the dining type to a database
-- created before that column existed.
--
-- Only what is needed to hold a table and to delete it again: no accounts,
-- no email, no marketing fields. Cancelling a reservation runs
-- DELETE FROM reservations (see functions/api/reservations/[id].js), which
-- removes the row permanently; there is no "cancelled" state to fall back on.

CREATE TABLE IF NOT EXISTS reservations (
  id            TEXT PRIMARY KEY,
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
