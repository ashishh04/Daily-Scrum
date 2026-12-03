// node tools/build.mjs artifact  -> app.js + harness.html (the claude.ai artifact, unchanged)
// node tools/build.mjs web       -> dist/ (the Vercel site: index.html, app.js, thumb.png)
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./load-env.mjs";

const root = new URL("../", import.meta.url);
const at = p => fileURLToPath(new URL(p, root));
const target = process.argv[2] || "artifact";
const dev = process.argv.includes("--dev");
const common = {
  bundle: true, minify: !dev, sourcemap: dev ? "inline" : false, format: "iife", jsx: "automatic",
  legalComments: "none", logLevel: "warning",
  define: { "process.env.NODE_ENV": dev ? '"development"' : '"production"' }
};

if (target === "artifact") {
  await build({ ...common, target: "es2020", entryPoints: [at("src/main.jsx")], outfile: at("app.js") });
  await import("./make-harness.mjs");
  console.log("artifact build: app.js");
} else if (target === "web") {
  // --fake: local fake backend; leave the settings out so the page asks /api/config.
  const fakeRun = process.argv.includes("--fake");
  if (!fakeRun) loadEnv();
  const env = n => (fakeRun && !["SITE_URL"].includes(n) ? "" : String(process.env[n] || "").trim());
  const url = env("SUPABASE_URL") || env("NEXT_PUBLIC_SUPABASE_URL");
  const key = env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY") || env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (/^sb_secret_/.test(key) || /service_role/.test(key)) throw new Error("The publishable key variable holds a secret key. Never ship the secret key to the browser.");
  rmSync(at("dist"), { recursive: true, force: true });
  mkdirSync(at("dist"), { recursive: true });
  await build({
    ...common, target: "es2022", entryPoints: [at("src/web.js")], outfile: at("dist/app.js"),
    define: { ...common.define, "process.env.SCRUM_SUPABASE_URL": JSON.stringify(url), "process.env.SCRUM_SUPABASE_KEY": JSON.stringify(key) }
  });

  // The artifact page is a fragment; wrap it in a full document with link-preview tags.
  const page = readFileSync(at("index.html"), "utf8")
    .replace(/<link rel="artifact-thumbnail"[^>]*>\s*/, "")
    .replace(/<meta name="claude:[^>]*>\s*/g, "");
  const split = page.indexOf('<div id="root">');
  if (split < 0 || !page.includes('<script src="app.js"></script>')) throw new Error("index.html layout changed; update tools/build.mjs");
  const head = page.slice(0, split).replace(/<title>[^<]*<\/title>\s*/, "");
  const body = page.slice(split).replace('<script src="app.js"></script>', '<script src="/app.js"></script>');
  const host = env("SITE_URL").replace(/\/+$/, "") || (env("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${env("VERCEL_PROJECT_PRODUCTION_URL")}` : "");
  const title = "Daily Scrum Tracker";
  const desc = "Minutes, action points and owner updates from the morning scrum, live for the whole team.";
  const img = `${host}/thumb.png`;
  const icon = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1240e0"/><path d="M18 34l9 9 19-21" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>');
  const doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta name="theme-color" content="#1240e0">
<meta name="robots" content="noindex">
<link rel="icon" href="${icon}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Daily Scrum Tracker: a status bar over the day's action items">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${img}">
${head.trim()}
</head>
<body>
${body.trim()}
</body>
</html>
`;
  writeFileSync(at("dist/index.html"), doc);
  copyFileSync(at("thumb.png"), at("dist/thumb.png"));
  console.log(`web build: dist/ (Supabase settings ${url && key ? "built in" : "read at runtime from /api/config"}; preview image ${host ? img : "relative, set SITE_URL for an absolute link"})`);
} else {
  throw new Error(`Unknown target "${target}". Use artifact or web.`);
}
