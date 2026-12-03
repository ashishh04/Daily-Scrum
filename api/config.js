// GET /api/config: the public connection settings, used when they weren't baked in at build time.
import { adminPasscode, env, publishableKey, supabaseUrl } from "../server/env.js";
import { json } from "../server/http.js";

export function GET() {
  return json(200, {
    supabaseUrl: supabaseUrl(),
    supabaseKey: publishableKey(),
    admin: !!adminPasscode(),
    drafts: !!env("ANTHROPIC_API_KEY")
  });
}
