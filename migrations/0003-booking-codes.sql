-- Que Sera Sera — high-entropy booking codes, normalized phones, rate limits.
--
-- Apply once per existing database, before deploying the API that uses it:
--   npx wrangler d1 execute qss-bookings --remote --file=migrations/0003-booking-codes.sql
--
-- Fresh databases get all of this from schema.sql.
--
-- 1. The primary key now holds a booking code (QSS-8F3K-92LP) instead of the
--    old six-character reference. Existing values keep working as codes; they
--    are simply shorter than the new ones.
-- 2. Phone numbers are stored as the 10 significant digits so a verified
--    lookup matches however the guest typed the number.
-- 3. Verification attempts are counted in D1 so the limit is shared by every
--    edge isolate rather than applied per instance.

ALTER TABLE reservations RENAME COLUMN id TO booking_code;

UPDATE reservations SET phone = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
  phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '');

UPDATE reservations SET phone = SUBSTR(phone, -10) WHERE LENGTH(phone) > 10;

CREATE TABLE IF NOT EXISTS api_rate_limits (
  ip_key       TEXT PRIMARY KEY,
  hits         INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reservations_created ON reservations (created_at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON api_rate_limits (window_start);
