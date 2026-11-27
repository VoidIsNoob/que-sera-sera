/**
 * GET    /api/reservations/:id — read one booking by its reference.
 * DELETE /api/reservations/:id — remove the row permanently.
 *
 * The DELETE is the server half of "cancelling deletes the record": it issues
 * DELETE FROM reservations, so nothing is left behind to be restored. The
 * client only drops its local copy after this returns success (or 404, meaning
 * the row is already gone).
 */

import { json, rowToBooking, ID_PATTERN } from "./index.js";

function idFrom(params) {
  var raw = params && params.id ? String(params.id) : "";
  return raw.trim().toUpperCase();
}

export async function onRequestGet(context) {
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var id = idFrom(context.params);
  if (!ID_PATTERN.test(id)) return json({ error: "not_found" }, 404);

  var row = await env.DB.prepare("SELECT * FROM reservations WHERE id = ?").bind(id).first();
  if (!row) return json({ error: "not_found" }, 404);

  return json({ booking: rowToBooking(row) });
}

export async function onRequestDelete(context) {
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var id = idFrom(context.params);
  if (!ID_PATTERN.test(id)) return json({ error: "not_found" }, 404);

  var result = await env.DB.prepare("DELETE FROM reservations WHERE id = ?").bind(id).run();
  var changes = result && result.meta ? Number(result.meta.changes) : 0;
  if (!changes) return json({ error: "not_found" }, 404);

  return json({ deleted: true, id: id });
}
