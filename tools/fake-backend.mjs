// Local stand-ins for testing the Vercel site without accounts: a tiny Supabase (the REST
// calls the app makes, plus Realtime changes and presence over a Phoenix-style websocket)
// and a fake Claude Messages API that streams the fixture reply. In memory only.
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";

const SECRET = "fake-secret";

export function createFakeBackend({ seed = {}, reply = "{}" } = {}) {
  const rows = new Map(); // "collection/id" -> { collection, id, data, updated_at }
  const now = () => new Date().toISOString();
  for (const [path, data] of Object.entries(seed)) {
    const i = path.lastIndexOf("/");
    rows.set(path, { collection: path.slice(0, i), id: path.slice(i + 1), data, updated_at: now() });
  }
  const log = [];

  /* ---------- realtime ---------- */
  const wss = new WebSocketServer({ noServer: true });
  const subs = new Set(); // { ws, topic, joinRef, bindings, key }
  const presence = new Map(); // topic -> Map(key -> meta)
  let ref = 0;
  const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const metasOf = (topic) => Object.fromEntries([...(presence.get(topic) || new Map())].map(([k, m]) => [k, { metas: [m] }]));
  function broadcastDiff(topic, joins, leaves) {
    for (const s of subs) if (s.topic === topic) send(s.ws, [s.joinRef, null, topic, "presence_diff", { joins, leaves }]);
  }
  function emitChange(type, record, old) {
    const columns = [{ name: "collection", type: "text" }, { name: "id", type: "text" }, { name: "data", type: "jsonb" }, { name: "updated_at", type: "timestamptz" }];
    for (const s of subs) {
      const ids = s.bindings.filter(b => b.table === "docs" && (b.event === "*" || b.event === type)).map(b => b.id);
      if (!ids.length) continue;
      send(s.ws, [s.joinRef, null, s.topic, "postgres_changes", {
        ids, data: { schema: "public", table: "docs", commit_timestamp: now(), type, columns, record: record || {}, old_record: old || {}, errors: null }
      }]);
    }
  }
  function dropSub(s) {
    subs.delete(s);
    const p = presence.get(s.topic);
    if (p && s.key && p.has(s.key)) { const m = p.get(s.key); p.delete(s.key); broadcastDiff(s.topic, {}, { [s.key]: { metas: [m] } }); }
  }
  wss.on("connection", ws => {
    ws.on("message", raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      const [joinRef, msgRef, topic, event, payload] = msg;
      const reply = (status, response = {}) => send(ws, [joinRef, msgRef, topic, "phx_reply", { status, response }]);
      if (topic === "phoenix" && event === "heartbeat") return reply("ok");
      if (event === "phx_join") {
        const cfg = (payload && payload.config) || {};
        const bindings = (cfg.postgres_changes || []).map(f => ({ id: ++ref, event: f.event, schema: f.schema, table: f.table, filter: f.filter }));
        const s = { ws, topic, joinRef, bindings, key: (cfg.presence && cfg.presence.key) || "" };
        for (const old of [...subs]) if (old.ws === ws && old.topic === topic) dropSub(old);
        subs.add(s);
        reply("ok", { postgres_changes: bindings });
        send(ws, [joinRef, null, topic, "presence_state", metasOf(topic)]);
        if (bindings.length) send(ws, [joinRef, null, topic, "system", { status: "ok", message: "Subscribed to PostgreSQL", extension: "postgres_changes", channel: topic.replace(/^realtime:/, "") }]);
        return;
      }
      const s = [...subs].find(x => x.ws === ws && x.topic === topic);
      if (event === "presence" && s) {
        if (!presence.has(topic)) presence.set(topic, new Map());
        const p = presence.get(topic);
        const prev = p.get(s.key);
        if (payload.event === "track") {
          const meta = { ...(payload.payload || {}), phx_ref: String(++ref) };
          p.set(s.key, meta);
          broadcastDiff(topic, { [s.key]: { metas: [meta] } }, prev ? { [s.key]: { metas: [prev] } } : {});
        } else if (payload.event === "untrack" && prev) {
          p.delete(s.key);
          broadcastDiff(topic, {}, { [s.key]: { metas: [prev] } });
        }
        return reply("ok");
      }
      if (event === "phx_leave" && s) { dropSub(s); return reply("ok"); }
      return reply("ok");
    });
    ws.on("close", () => { for (const s of [...subs]) if (s.ws === ws) dropSub(s); });
  });

  /* ---------- REST (PostgREST subset) ---------- */
  const OPS = { eq: (a, b) => a === b, neq: (a, b) => a !== b, gt: (a, b) => a > b, gte: (a, b) => a >= b, lt: (a, b) => a < b, lte: (a, b) => a <= b };
  function filtersOf(params) {
    const out = [];
    for (const [k, v] of params) {
      if (["select", "order", "offset", "limit", "on_conflict", "columns"].includes(k)) continue;
      const dot = v.indexOf(".");
      const op = v.slice(0, dot), val = v.slice(dot + 1);
      if (!OPS[op]) continue;
      const get = k.startsWith("data->>") ? r => { const x = r.data[k.slice(7)]; return x == null ? null : String(x); } : r => r[k];
      out.push(r => OPS[op](get(r), val));
    }
    return out;
  }
  const respond = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  function upsertRow(r) {
    const path = `${r.collection}/${r.id}`;
    const had = rows.has(path);
    const row = { collection: r.collection, id: r.id, data: r.data, updated_at: now() };
    rows.set(path, row);
    emitChange(had ? "UPDATE" : "INSERT", row, had ? { collection: r.collection, id: r.id } : null);
  }

  async function handleRest(req, res, url, bodyText) {
    const key = req.headers.apikey || "";
    const isSecret = key === SECRET;
    const parts = url.pathname.replace(/^\/rest\/v1\//, "").split("/");
    log.push({ method: req.method, path: url.pathname + url.search, secret: isSecret });
    if (parts[0] === "rpc" && parts[1] === "merge_doc" && req.method === "POST") {
      if (!isSecret) return respond(res, 401, { code: "42501", message: "permission denied for function merge_doc" });
      const { p_collection, p_id, p_patch } = JSON.parse(bodyText || "{}");
      const path = `${p_collection}/${p_id}`;
      const row = rows.get(path);
      if (!row) return respond(res, 200, false);
      const next = { ...row, data: { ...row.data, ...p_patch }, updated_at: now() };
      rows.set(path, next);
      emitChange("UPDATE", next, { collection: p_collection, id: p_id });
      return respond(res, 200, true);
    }
    if (parts[0] !== "docs") return respond(res, 404, { code: "PGRST205", message: `Could not find the table 'public.${parts[0]}'` });
    const tests = filtersOf(url.searchParams);
    if (req.method === "GET" || req.method === "HEAD") {
      let list = [...rows.values()].filter(r => tests.every(t => t(r)));
      const order = url.searchParams.get("order");
      if (order) { const [col, dir] = order.split("."); list.sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === "desc" ? -1 : 1)); }
      const offset = Number(url.searchParams.get("offset") || 0), limit = Number(url.searchParams.get("limit") || 1000);
      const page = list.slice(offset, offset + limit).map(r => ({ collection: r.collection, id: r.id, data: r.data, updated_at: r.updated_at }));
      return respond(res, 200, page, { "content-range": `${offset}-${offset + page.length - 1}/*` });
    }
    if (!isSecret) return respond(res, 401, { code: "42501", message: "new row violates row-level security policy for table \"docs\"" });
    if (req.method === "POST") {
      const body = JSON.parse(bodyText || "[]");
      for (const r of [].concat(body)) upsertRow(r);
      return respond(res, 201);
    }
    if (req.method === "DELETE") {
      for (const [path, r] of [...rows]) if (tests.every(t => t(r))) { rows.delete(path); emitChange("DELETE", null, { collection: r.collection, id: r.id }); }
      return respond(res, 204);
    }
    return respond(res, 405, { message: "method not allowed" });
  }

  /* ---------- Claude Messages API (streaming) ---------- */
  function handleClaude(req, res, bodyText) {
    let body = {};
    try { body = JSON.parse(bodyText || "{}"); } catch { /* keep empty */ }
    log.push({ claude: true, beta: req.headers["anthropic-beta"] || "", body: { ...body, messages: undefined }, promptChars: JSON.stringify(body.messages || []).length });
    if (req.headers["x-api-key"] !== "fake-key" && req.headers.authorization !== "Bearer fake-key") { res.writeHead(401, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })); return; }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const text = typeof globalThis.__fakeReply === "string" ? globalThis.__fakeReply : reply;
    const stop = globalThis.__fakeStop || "end_turn";
    ev("message_start", { message: { id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    const chunks = text.match(/[\s\S]{1,120}/g) || [];
    let i = 0;
    const tick = setInterval(() => {
      if (i < chunks.length) { ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: chunks[i++] } }); return; }
      clearInterval(tick);
      ev("content_block_stop", { index: 0 });
      ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: Math.ceil(text.length / 4) } });
      ev("message_stop", {});
      res.end();
    }, 15);
    req.on("close", () => clearInterval(tick));
  }

  return {
    rows, log, wss,
    handles: url => url.pathname.startsWith("/rest/v1/") || url.pathname.startsWith("/fake-anthropic/"),
    async handle(req, res, url, bodyText) {
      if (url.pathname === "/fake-anthropic/__log") return respond(res, 200, log.filter(e => e.claude).slice(-5));
      if (url.pathname.startsWith("/fake-anthropic/")) return handleClaude(req, res, bodyText);
      return handleRest(req, res, url, bodyText);
    },
    upgrade(req, socket, head) {
      if (!req.url.startsWith("/realtime/v1/websocket")) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
    }
  };
}

// Fictional fixtures from test/fixtures.js (a browser script), evaluated with a stand-in window.
// The site has no accounts, so the fixture user ids become roster first names.
export function loadFixtures(file) {
  const window = {};
  new Function("window", readFileSync(file, "utf8"))(window);
  const names = Object.fromEntries(Object.entries(window.__PEOPLE__ || {}).map(([id, p]) => [id, p.name.split(" ")[0]]));
  const seed = JSON.parse(JSON.stringify(window.__SEED__ || {}), (k, v) => (["by", "updatedBy", "createdBy", "postedBy"].includes(k) && names[v] ? names[v] : v));
  return { seed, reply: window.__SAMPLE_REPLY__ || "{}" };
}
