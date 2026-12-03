// Local server for the Vercel site: serves dist/ and runs api/*.js the way Vercel does
// (Web Request in, Response out, streaming included).
//   node tools/dev-server.mjs          uses .env.local (your real Supabase / Anthropic keys)
//   node tools/dev-server.mjs --fake   fake Supabase + fake Claude with fictional data, no keys needed
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadEnv } from "./load-env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const fake = process.argv.includes("--fake");
let backend = null;

if (fake) {
  const { createFakeBackend, loadFixtures } = await import("./fake-backend.mjs");
  backend = createFakeBackend(loadFixtures(join(root, "test", "fixtures.js")));
  Object.assign(process.env, {
    SUPABASE_URL: `http://localhost:${PORT}`, SUPABASE_PUBLISHABLE_KEY: "fake-publishable", SUPABASE_SECRET_KEY: "fake-secret",
    ADMIN_PASSCODE: process.env.ADMIN_PASSCODE || "scrum admin test", ANTHROPIC_API_KEY: "fake-key", ANTHROPIC_BASE_URL: `http://localhost:${PORT}/fake-anthropic`
  });
  globalThis.__fakeBackend = backend;
} else {
  loadEnv();
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml" };
const SKIP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"]);

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

async function runApi(req, res, url, body) {
  const name = url.pathname.slice(5).replace(/\/$/, "");
  if (!/^[a-z-]+$/.test(name)) { res.writeHead(404); res.end(); return; }
  let mod;
  try { mod = await import(pathToFileURL(join(root, "api", `${name}.js`)).href); }
  catch { res.writeHead(404, { "content-type": "application/json" }); res.end('{"ok":false,"code":"no_api"}'); return; }
  const handler = mod[req.method];
  if (typeof handler !== "function") { res.writeHead(405); res.end(); return; }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (!SKIP.has(k)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  const ac = new AbortController();
  const request = new Request(url.href, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body, signal: ac.signal });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) { res.end(); return; }
  const reader = response.body.getReader();
  res.on("close", () => { ac.abort(); reader.cancel().catch(() => {}); });
  try {
    for (;;) { const { value, done } = await reader.read(); if (done) break; res.write(value); }
  } catch { /* client went away */ }
  res.end();
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (backend && backend.handles(url)) return backend.handle(req, res, url, (await readBody(req)).toString("utf8"));
    if (url.pathname.startsWith("/api/")) return await runApi(req, res, url, await readBody(req));
    let file = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
    if (!file || file.endsWith("/") || file.endsWith("\\")) file = join(file, "index.html");
    const full = join(root, "dist", file);
    if (!full.startsWith(join(root, "dist"))) { res.writeHead(403); res.end(); return; }
    const data = await readFile(full).catch(() => null);
    if (!data) { res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found"); return; }
    res.writeHead(200, { "content-type": TYPES[extname(full)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
if (backend) server.on("upgrade", (req, socket, head) => backend.upgrade(req, socket, head));
server.listen(PORT, () => console.log(`Daily Scrum Tracker on http://localhost:${PORT}${fake ? "  (fake Supabase + fake Claude, admin passcode: " + process.env.ADMIN_PASSCODE + ")" : ""}`));
