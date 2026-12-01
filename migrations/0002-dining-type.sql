-- Que Sera Sera — add the dining type chosen on the reservation form.
--
-- Apply once per existing database, before deploying the API that writes it:
--   npx wrangler d1 execute qss-bookings --remote --file=migrations/0002-dining-type.sql
--
-- Fresh databases get this column from schema.sql. The default keeps every row
-- written before this change on the à la carte menu, which has no party minimum.

ALTER TABLE reservations ADD COLUMN dining_type TEXT NOT NULL DEFAULT 'alacarte';
