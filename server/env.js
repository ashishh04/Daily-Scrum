// Settings come from Vercel environment variables. Several names are accepted so the
// Supabase <-> Vercel integration's variables work as well as hand-added ones.
export const env = name => String(process.env[name] || "").trim();
const first = (...names) => names.map(env).find(Boolean) || "";

export const supabaseUrl = () => first("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
export const publishableKey = () => first("SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY");
export const secretKey = () => first("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
export const adminPasscode = () => first("ADMIN_PASSCODE", "ADMIN_PIN");
