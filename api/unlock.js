// POST /api/unlock with header x-admin-passcode: checks the admin passcode.
import { ADMIN_CODES, ADMIN_MESSAGES, adminState } from "../server/auth.js";
import { json } from "../server/http.js";

export async function POST(request) {
  const state = adminState(request);
  if (state === "ok") return json(200, { ok: true });
  if (state === "wrong") await new Promise(r => setTimeout(r, 800)); // slows down guessing
  return json(state === "disabled" ? 403 : 401, { ok: false, code: ADMIN_CODES[state], message: ADMIN_MESSAGES[state] });
}
