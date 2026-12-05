/**
 * GET    /api/reservations/:code?phone=…  — read one booking, phone masked.
 * DELETE /api/reservations/:code          — remove the row permanently.
 *
 * A booking code alone is not an access token. Both handlers require the code
 * from the path AND the phone number the table was booked with, so a code
 * seen by someone else cannot be used to read or cancel the booking. Both
 * lookups are counted against the per-IP verification limit.
 *
 * The DELETE is the server half of "cancelling deletes the record": it issues
 * DELETE FROM reservations WHERE booking_code = ? AND phone = ?, so nothing is
 * left behind to be restored. The client only drops its local copy after this
 * returns success (or 404, meaning the row is already gone).
 */

import {
  BOOKING_CODE_PATTERN,
  normalizeCode,
  normalizePhone,
  phoneFromRequest,
  json,
  rateLimit,
  rateLimitedResponse,
  findVerifiedBooking,
  deleteVerifiedBooking,
  toPublicBooking,
  verificationFailed,
  verificationRequired
} from "./index.js";

function codeFrom(params) {
  var raw = params && params.id ? String(params.id) : "";
  return normalizeCode(raw);
}

export async function onRequestGet(context) {
  var request = context.request;
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var code = codeFrom(context.params);
  var phone = normalizePhone(new URL(request.url).searchParams.get("phone"));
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

export async function onRequestDelete(context) {
  var request = context.request;
  var env = context.env;
  if (!env || !env.DB) return json({ error: "unavailable" }, 503);

  var url = new URL(request.url);
  var code = codeFrom(context.params);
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
