// POST /api/write  { op: "set"|"update"|"delete", path: "items/2026-12-02-01", data? }
// The only way into the database: the page's public key can read but never write.
import { createClient } from "@supabase/supabase-js";
import { adminState } from "../server/auth.js";
import { secretKey, supabaseUrl } from "../server/env.js";
import { HttpError, fail, json, readJson } from "../server/http.js";
import { checkWrite } from "../server/validate.js";

let client = null;
function db() {
  if (!client) client = createClient(supabaseUrl(), secretKey(), { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return client;
}

const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]); // table or function not created yet

export async function POST(request) {
  try {
    if (!supabaseUrl() || !secretKey()) throw new HttpError(503, "not_configured", "Set SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel, then redeploy.");
    const { op, collection, id, data } = checkWrite(await readJson(request, 400000), adminState(request));
    let res;
    if (op === "set") res = await db().from("docs").upsert({ collection, id, data }, { onConflict: "collection,id" });
    else if (op === "update") res = await db().rpc("merge_doc", { p_collection: collection, p_id: id, p_patch: data });
    else res = await db().from("docs").delete().eq("collection", collection).eq("id", id);
    if (res.error) {
      console.error("write failed", op, collection, id, res.error.code, res.error.message);
      if (MISSING.has(res.error.code)) throw new HttpError(500, "no_table", "The database isn't set up yet. Run supabase/schema.sql in the Supabase SQL Editor.");
      throw new HttpError(502, "unavailable", "The database didn't accept the change. Please try again.");
    }
    if (op === "update" && res.data === false) throw new HttpError(404, "not_found", "That item no longer exists.");
    return json(200, { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return fail(e);
    console.error("write crashed", e);
    return fail(new HttpError(500, "unavailable", "Something went wrong saving that change."));
  }
}
