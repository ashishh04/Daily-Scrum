// Reads KEY=VALUE lines from .env.local / .env into process.env (existing values win).
// Values are never printed.
import { existsSync, readFileSync } from "node:fs";

export function loadEnv(files = [".env.local", ".env"]) {
  for (const f of files) {
    const p = new URL(`../${f}`, import.meta.url);
    if (!existsSync(p)) continue;
    for (const raw of readFileSync(p, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const i = line.indexOf("=");
      if (i < 1) continue;
      const key = line.slice(0, i).trim().replace(/^export\s+/, "");
      let val = line.slice(i + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      else val = val.replace(/\s+#.*$/, ""); // inline comment
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}
