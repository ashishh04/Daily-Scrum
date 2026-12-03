// Sets up the Supabase database from this PC (an alternative to pasting the files into the SQL Editor).
//   npm run db:setup              applies supabase/schema.sql (safe to repeat)
//   npm run db:setup -- --data    also loads export/data.sql, only while the table is still empty
//   npm run db:setup -- --check   only prints what's in the table
// Connection: SUPABASE_DB_URL (Supabase > Connect > Direct connection string) from the environment or
// .env.local, or the standard PGHOST/PGUSER/PGPASSWORD variables. The site itself never needs this password.
import pg from "pg";
import { readFileSync } from "node:fs";
import { loadEnv } from "./load-env.mjs";

loadEnv();
const args = process.argv.slice(2);
const file = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

function connection() {
  const url = (process.env.SUPABASE_DB_URL || process.env.DATABASE_URL || "").trim();
  if (!url) return {};
  // Split by hand so a password containing @ or : works without URL-encoding.
  const m = /^postgres(?:ql)?:\/\/([^:/]+):(.*)@([^@/:]+)(?::(\d+))?(?:\/([^?]*))?/.exec(url);
  if (!m) throw new Error("SUPABASE_DB_URL should look like postgresql://postgres:PASSWORD@db.REF.supabase.co:5432/postgres");
  let password = m[2];
  if (/^\[.*\]$/.test(password)) password = password.slice(1, -1); // the dashboard's [YOUR-PASSWORD] brackets
  if (/%[0-9A-Fa-f]{2}/.test(password)) { try { password = decodeURIComponent(password); } catch { /* keep as typed */ } }
  return { user: decodeURIComponent(m[1]), password, host: m[3], port: Number(m[4] || 5432), database: m[5] || "postgres" };
}

const conn = connection();
if (!conn.host && !process.env.PGHOST) {
  console.error("Set SUPABASE_DB_URL first (Supabase > Connect > Direct connection string, with your database password).");
  process.exit(1);
}
// Encrypted; the certificate isn't checked because Supabase signs it with its own CA (downloadable in the dashboard).
const client = new pg.Client({ ...conn, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 20000 });
const counts = async () => (await client.query("select collection, count(*)::int as n from public.docs group by 1 order by 1")).rows;
const hasTable = async () => (await client.query("select to_regclass('public.docs') is not null as ok")).rows[0].ok;

try {
  await client.connect();
  console.log(`connected to ${conn.host || process.env.PGHOST}`);
  if (!args.includes("--check")) {
    await client.query(file("supabase/schema.sql"));
    console.log("schema: applied supabase/schema.sql");
  }
  if (args.includes("--data")) {
    if ((await counts()).length) console.log("data: skipped. The table already has records, and export/data.sql would overwrite them.");
    else { await client.query(file("export/data.sql")); console.log("data: loaded export/data.sql"); }
  }
  if (await hasTable()) {
    const rows = await counts();
    console.log(rows.length ? "records: " + rows.map(r => `${r.collection} ${r.n}`).join(", ") : "records: none yet");
    const rt = await client.query("select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs'");
    console.log(`live updates: ${rt.rowCount ? "on" : "OFF (run the schema again)"}`);
  } else console.log("The docs table doesn't exist yet. Run without --check to create it.");
} catch (e) {
  const hint = e.code === "28P01" ? " (wrong database password)" : e.code === "ENOTFOUND" ? " (host not found; check the connection string)" : "";
  console.error(`db:setup failed: ${e.message}${hint}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
