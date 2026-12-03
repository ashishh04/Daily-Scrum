// Turns the artifact data export (export/<collection>/<id>.json) into export/data.sql,
// which loads it into Supabase. Run supabase/schema.sql first, then this file.
//   node tools/export-to-sql.mjs [exportDir] [outFile]
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = process.argv[2] || join(root, "export");
const out = process.argv[3] || join(dir, "data.sql");
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";

const rows = [];
const counts = {};
for (const collection of ["config", "meetings", "items"]) {
  const d = join(dir, collection);
  if (!existsSync(d)) continue;
  for (const f of readdirSync(d).filter(n => n.endsWith(".json")).sort()) {
    const data = JSON.parse(readFileSync(join(d, f), "utf8"));
    rows.push(`(${lit(collection)}, ${lit(f.slice(0, -5))}, ${lit(JSON.stringify(data))}::jsonb)`);
    counts[collection] = (counts[collection] || 0) + 1;
  }
}
if (!rows.length) throw new Error(`No exported documents found under ${dir}`);
const summary = Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ");
writeFileSync(out, `-- Daily Scrum Tracker data (${summary}), exported from the claude.ai artifact.
-- Run AFTER supabase/schema.sql. Safe to run again: it rewrites the same records.
insert into public.docs (collection, id, data) values
${rows.join(",\n")}
on conflict (collection, id) do update set data = excluded.data;
`);
console.log(`wrote ${out} (${summary})`);
