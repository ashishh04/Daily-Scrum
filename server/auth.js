import { createHash, timingSafeEqual } from "node:crypto";
import { adminPasscode } from "./env.js";

const digest = s => createHash("sha256").update(String(s), "utf8").digest();

// "ok" | "none" (no passcode sent) | "wrong" | "disabled" (ADMIN_PASSCODE not set: admin actions stay off).
// The page sends the passcode URI-encoded in x-admin-passcode so any characters survive the header.
export function adminState(request) {
  const want = adminPasscode();
  if (!want) return "disabled";
  let got = request.headers.get("x-admin-passcode") || "";
  try { got = decodeURIComponent(got); } catch { return "wrong"; }
  if (!got) return "none";
  return timingSafeEqual(digest(got), digest(want)) ? "ok" : "wrong";
}

export const ADMIN_CODES = { none: "admin_required", wrong: "wrong_passcode", disabled: "admin_disabled" };
export const ADMIN_MESSAGES = {
  none: "Only the scrum admin can do that. Unlock admin mode with the passcode first.",
  wrong: "The admin passcode isn't right.",
  disabled: "Admin actions are off because ADMIN_PASSCODE isn't set in Vercel."
};
