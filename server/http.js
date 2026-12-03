// Small helpers shared by the /api routes (Vercel Node functions, Web Request/Response).
export class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

export const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export const fail = e => json(e.status || 500, { ok: false, code: e.code || "unavailable", message: e.message || "" });

export async function readJson(request, maxChars) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxChars * 4) throw new HttpError(413, "too_large", "That request is too large.");
  const text = await request.text();
  if (text.length > maxChars) throw new HttpError(413, "too_large", "That request is too large.");
  try { return JSON.parse(text); } catch { throw new HttpError(400, "bad_request", "Expected a JSON body."); }
}
