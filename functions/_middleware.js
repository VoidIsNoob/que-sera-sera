/* ============================================================
   Que Sera Sera — error pages middleware
   Static HTML cannot cover 500-class responses, so page requests
   that fail are rewritten to the matching branded static page
   (400.html, 429.html, 500.html, ...) while keeping the status.
   API routes are left untouched: they speak JSON.
   ============================================================ */

const SPECIFIC_PAGES = new Set([400, 401, 403, 405, 429, 500, 502, 503, 504]);

function pageForStatus(status) {
  if (SPECIFIC_PAGES.has(status)) return status;
  /* 404s are served by Pages itself from /404.html. */
  if (status === 404) return null;
  if (status >= 500) return 500;
  if (status >= 400) return 400;
  return null;
}

const FALLBACK = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

async function errorPage(env, request, status, headers) {
  const requestHeaders = new Headers(FALLBACK);
  const retryAfter = headers && headers.get("Retry-After");
  if (retryAfter) requestHeaders.set("Retry-After", retryAfter);

  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    return new Response("Error " + status + ". Please call +91 77000 04311.", {
      status,
      headers: requestHeaders
    });
  }

  try {
    /* Pages serves HTML at its extension-less path; fall back to the file
       itself in case a local runtime resolves assets differently. */
    let asset = await env.ASSETS.fetch(new URL("/" + status, request.url).toString());
    if (!asset.ok) {
      asset = await env.ASSETS.fetch(new URL("/" + status + ".html", request.url).toString());
    }
    if (!asset.ok) throw new Error("error page asset unavailable");
    const responseHeaders = new Headers(asset.headers);
    responseHeaders.set("Cache-Control", "no-store");
    if (retryAfter) responseHeaders.set("Retry-After", retryAfter);
    return new Response(request.method === "HEAD" ? null : asset.body, {
      status,
      headers: responseHeaders
    });
  } catch (err) {
    return new Response("Error " + status + ". Please call +91 77000 04311.", {
      status,
      headers: requestHeaders
    });
  }
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const path = new URL(request.url).pathname;

  /* Booking API clients expect JSON, never an HTML error page. */
  if (path === "/api" || path.startsWith("/api/")) return next();

  let response;
  try {
    response = await next();
  } catch (err) {
    return errorPage(env, request, 500);
  }

  const page = pageForStatus(response.status);
  if (!page) return response;

  const accept = request.headers.get("Accept") || "";
  if (!accept.includes("text/html")) return response;

  return errorPage(env, request, page, response.headers);
}
