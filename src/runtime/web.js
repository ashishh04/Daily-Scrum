/* Runtime for the Vercel site. It gives the app the same window.claude.use() surface the
   claude.ai artifact gets, backed by Supabase (reads, live changes, presence) and this
   site's /api routes (writes, admin unlock, Claude drafts). There is no sign-in: people
   pick their roster name, and posting or managing the tracker needs the admin passcode. */
import { createClient } from "@supabase/supabase-js";

const NAME_KEY = "scrum.me";            // shared with "My items"
const PASS_KEY = "scrum.adminPass";
const VIEW_KEY = "scrum.justViewing";
const PAGE = 1000;
const OPS = { "==": "eq", "!=": "neq", "<": "lt", "<=": "lte", ">": "gt", ">=": "gte" };
const TEST = { "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b };
const COLORS = ["#e8590c", "#0ca678", "#7048e8", "#d6336c", "#1c7ed6", "#f08c00", "#2f9e44", "#ae3ec9", "#e03131", "#1098ad"];

const ls = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private window */ } }
};
const parentOf = p => p.slice(0, p.lastIndexOf("/"));
const leafOf = p => p.slice(p.lastIndexOf("/") + 1);
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]));
}
export function colorFor(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/* ---------- who is here ---------- */
let me = ls.get(NAME_KEY);
let admin = !!ls.get(PASS_KEY);
let problem = "";
const changeL = new Set();
function changed() { for (const f of changeL) { try { f(); } catch { /* listener error */ } } retrack(); }

/* ---------- connection ---------- */
let sb = null, channel = null, connected = false;
const BUILD_URL = process.env.SCRUM_SUPABASE_URL;
const BUILD_KEY = process.env.SCRUM_SUPABASE_KEY;
const ready = (async () => {
  let url = BUILD_URL, key = BUILD_KEY;
  if (!url || !key) {
    try {
      const r = await fetch("/api/config", { cache: "no-store" });
      const j = await r.json();
      url = j.supabaseUrl || ""; key = j.supabaseKey || "";
    } catch { /* stays unconfigured */ }
  }
  if (!url || !key) { problem = "not_configured"; return false; }
  sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  openChannel();
  return true;
})();

/* ---------- local copy of the documents ----------
   docs: path -> { data, v (bumped when the content changes), s (clock when last touched), pending }
   tomb: path -> clock when deleted. A fetch that started before a live change or delete never
   overwrites it, so reads and the live stream can arrive in any order. */
const docs = new Map();
const tomb = new Map();
let clock = 0;
const listeners = new Set();

function inScope(l, path, data) {
  if (l.kind === "doc") return path === l.path;
  return parentOf(path) === l.coll && l.filters.every(([f, op, val]) => TEST[op]((data || {})[f], val));
}

function noteProblem(error, status) {
  const code = error && error.code;
  if (status === 401 || status === 403) problem = "bad_key";
  else if (code === "42P01" || code === "PGRST205") problem = "no_table";
}

async function load(l) {
  const s0 = clock;
  const rows = [];
  if (l.kind === "doc") {
    const { data, error, status } = await sb.from("docs").select("collection,id,data").eq("collection", parentOf(l.path)).eq("id", leafOf(l.path)).limit(1);
    if (error) { noteProblem(error, status); throw error; }
    rows.push(...data);
  } else {
    for (let from = 0; ; from += PAGE) {
      let q = sb.from("docs").select("collection,id,data").eq("collection", l.coll);
      for (const [f, op, val] of l.filters) q = q[OPS[op]](`data->>${f}`, val);
      const { data, error, status } = await q.order("id").range(from, from + PAGE - 1);
      if (error) { noteProblem(error, status); throw error; }
      rows.push(...data);
      if (data.length < PAGE) break;
    }
  }
  problem = problem === "not_configured" ? problem : "";
  const seen = new Set();
  for (const r of rows) {
    const path = `${r.collection}/${r.id}`;
    seen.add(path);
    const cur = docs.get(path);
    if (cur && (cur.pending > 0 || cur.s > s0)) continue;       // changed here or live after this read began
    if ((tomb.get(path) || 0) > s0) continue;                    // deleted live after this read began
    if (cur && same(cur.data, r.data)) continue;
    docs.set(path, { data: r.data, v: (cur ? cur.v : 0) + 1, s: ++clock, pending: 0 });
    tomb.delete(path);
  }
  for (const [path, cur] of docs) {                              // gone from the database while we weren't looking
    if (seen.has(path) || cur.pending > 0 || cur.s > s0 || !inScope(l, path, cur.data)) continue;
    docs.delete(path);
    tomb.set(path, ++clock);
  }
  l.ready = true;
  schedule();
}

function start(l) {
  let delay = 1000;
  const run = async () => {
    if (!l.active) return;
    if (!(await ready)) { if (l.err) l.err({ code: "not_configured" }); return; }
    try { await load(l); }
    catch {
      if (!l.active) return;
      l.timer = setTimeout(run, delay);
      delay = Math.min(delay * 2, 30000);
    }
  };
  run();
}

function reloadAll() { for (const l of listeners) if (l.active) load(l).catch(() => {}); }
function refetchDoc(path) { load({ kind: "doc", path, active: true }).catch(() => {}); }

let queued = false;
function schedule() { if (!queued) { queued = true; queueMicrotask(flush); } }
const META = Object.freeze({ fromCache: false, hasPendingWrites: false });
function snap(path, e) {
  const data = e ? e.data : undefined;
  return Object.freeze({
    id: leafOf(path), exists: !!e, data: () => (data === undefined ? undefined : { ...data }),
    metadata: e && e.pending > 0 ? { fromCache: false, hasPendingWrites: true } : META
  });
}
function flush() {
  queued = false;
  for (const l of listeners) if (l.active && l.ready) deliver(l);
}
function deliver(l) {
  if (l.kind === "doc") {
    const e = docs.get(l.path);
    const v = e ? e.v : 0;
    if (l.sent && l.lastV === v && l.lastExists === !!e) return;
    l.sent = true; l.lastV = v; l.lastExists = !!e;
    try { l.cb(snap(l.path, e)); } catch (x) { console.error(x); }
    return;
  }
  const now = new Map();
  for (const [path, e] of docs) if (inScope(l, path, e.data)) now.set(path, e);
  const changes = [];
  for (const [path, e] of now) {
    const lv = l.last.get(path);
    if (lv === undefined) changes.push({ type: "added", doc: snap(path, e) });
    else if (lv !== e.v) changes.push({ type: "modified", doc: snap(path, e) });
  }
  for (const path of l.last.keys()) if (!now.has(path)) changes.push({ type: "removed", doc: snap(path, null) });
  if (l.sent && !changes.length) return;
  l.sent = true;
  l.last = new Map([...now].map(([p, e]) => [p, e.v]));
  const list = [...now.keys()].sort().map(p => snap(p, now.get(p)));
  const pending = list.some(d => d.metadata.hasPendingWrites);
  try {
    l.cb({ docs: list, size: list.length, empty: !list.length, docChanges: () => changes, metadata: pending ? { fromCache: false, hasPendingWrites: true } : META });
  } catch (x) { console.error(x); }
}

function listen(l, cb, err) {
  Object.assign(l, { cb, err, active: true, ready: false, sent: false, last: new Map() });
  listeners.add(l);
  start(l);
  return () => { l.active = false; clearTimeout(l.timer); listeners.delete(l); };
}

/* ---------- live changes ---------- */
function onChange(payload) {
  const type = payload.eventType;
  const rec = type === "DELETE" ? payload.old : payload.new;
  if (!rec || !rec.collection || !rec.id) return;
  const path = `${rec.collection}/${rec.id}`;
  if (type === "DELETE") {
    docs.delete(path);
    tomb.set(path, ++clock);
    schedule();
    return;
  }
  if (!rec.data || typeof rec.data !== "object") { refetchDoc(path); return; } // very large rows arrive without data
  const cur = docs.get(path);
  tomb.delete(path);
  if (cur && same(cur.data, rec.data)) { cur.s = ++clock; return; }        // the echo of what is already shown
  docs.set(path, { data: rec.data, v: (cur ? cur.v : 0) + 1, s: ++clock, pending: cur ? cur.pending : 0 });
  schedule();
}

/* ---------- who's here now (presence) ---------- */
const peerKey = "p" + Math.random().toString(36).slice(2, 10);
let mine = {};
let peers = Object.freeze([]);
const roomL = new Set(), connL = new Set();

function rebuildPeers() {
  const state = channel && connected ? channel.presenceState() : {};
  const list = [{ peer: peerKey, by: me || null, isMe: true, sameTab: true, kind: "viewer", guest: !me, presence: Object.freeze({ ...mine }), updatedAt: Date.now() }];
  for (const [key, metas] of Object.entries(state)) {
    if (key === peerKey || !Array.isArray(metas) || !metas.length) continue;
    const m = metas[metas.length - 1] || {};
    const by = typeof m.by === "string" && m.by ? m.by : null;
    list.push({ peer: key, by, isMe: !!me && by === me, sameTab: false, kind: "viewer", guest: !by, presence: Object.freeze({ ...(m.p || {}) }), updatedAt: Number(m.t) || 0 });
  }
  peers = Object.freeze(list.map(p => Object.freeze(p)));
  for (const h of roomL) { try { h({ peers }); } catch { /* listener error */ } }
}
function retrack() {
  rebuildPeers();
  if (channel && connected) channel.track({ by: me || null, p: mine, t: Date.now() }).catch(() => {});
}

function openChannel() {
  channel = sb.channel("scrum-tracker", { config: { presence: { key: peerKey } } });
  channel.on("postgres_changes", { event: "*", schema: "public", table: "docs" }, onChange);
  channel.on("presence", { event: "sync" }, rebuildPeers);
  channel.subscribe(status => {
    const was = connected;
    connected = status === "SUBSCRIBED";
    if (connected) { retrack(); reloadAll(); } else rebuildPeers();
    if (was !== connected) for (const h of connL) { try { h(connected); } catch { /* listener error */ } }
  });
}

// Coming back to a tab that sat in the background: re-read, in case the live stream dropped anything.
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
  if (sb && hiddenAt && Date.now() - hiddenAt > 30000) reloadAll();
  hiddenAt = 0;
});

/* ---------- writes, through /api ---------- */
async function post(url, body, signal) {
  const headers = { "content-type": "application/json" };
  const pass = ls.get(PASS_KEY);
  if (pass) headers["x-admin-passcode"] = encodeURIComponent(pass);
  let res;
  try { res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal }); }
  catch (e) { throw e && e.name === "AbortError" ? { code: "cancelled" } : { code: "unavailable", message: "The network request failed." }; }
  return res;
}
async function readError(res) {
  let j = null;
  try { j = await res.json(); } catch { /* not JSON */ }
  const code = (j && j.code) || (res.status === 404 ? "no_api" : res.status >= 500 ? "unavailable" : "bad_request");
  if (code === "wrong_passcode" && admin) lockAdmin();
  return { code, message: (j && j.message) || "" };
}

async function mutate(path, op, data) {
  if (!me && !admin) throw { code: "name_required" };
  if (!(await ready)) throw { code: "not_configured" };
  const prev = docs.get(path);
  if (op === "update" && !prev) throw { code: "not_found" };
  if (op === "delete") { docs.delete(path); tomb.set(path, ++clock); }
  else {
    const next = op === "set" ? clone(data) : { ...prev.data, ...clone(data) };
    docs.set(path, { data: next, v: (prev ? prev.v : 0) + 1, s: ++clock, pending: (prev ? prev.pending : 0) + 1 });
  }
  schedule();
  let res, problemOut = null;
  try {
    res = await post("/api/write", op === "delete" ? { op, path } : { op, path, data });
    if (!res.ok) problemOut = await readError(res);
  } catch (e) { problemOut = e; }
  const cur = docs.get(path);
  if (!problemOut) { if (cur && cur.pending > 0) cur.pending -= 1; return; }
  // Put back what was there, then ask the database for the truth.
  if (prev) { docs.set(path, { data: prev.data, v: (cur ? cur.v : prev.v) + 1, s: ++clock, pending: 0 }); tomb.delete(path); }
  else { docs.delete(path); tomb.set(path, ++clock); }
  schedule();
  refetchDoc(path);
  throw problemOut;
}

/* ---------- namespaces the app asks for ---------- */
function docRef(path) {
  return Object.freeze({
    id: leafOf(path), path,
    get: async () => { if (await ready) await load({ kind: "doc", path, active: true }); return snap(path, docs.get(path)); },
    set: data => mutate(path, "set", data),
    update: data => mutate(path, "update", data),
    delete: () => mutate(path, "delete"),
    onSnapshot: (cb, err) => listen({ kind: "doc", path }, cb, err),
    collection: sub => query(path + "/" + sub)
  });
}
function query(coll, filters = []) {
  return Object.freeze({
    path: coll,
    where: (f, op, val) => { if (!OPS[op]) throw { code: "invalid_argument", message: `Unsupported filter ${op}` }; return query(coll, [...filters, [f, op, val]]); },
    orderBy() { return this; },
    limit() { return this; },
    onSnapshot: (cb, err) => listen({ kind: "query", coll, filters }, cb, err),
    doc: id => docRef(coll + "/" + (id || Math.random().toString(36).slice(2, 12)))
  });
}
const db = Object.freeze({ doc: docRef, collection: c => query(c) });

const profile = id => ({ id, name: id, color: colorFor(id), avatarUrl: null, email: null, isMe: !!me && id === me, guest: false, roles: null });
const user = Object.freeze({
  me: async () => ({ id: me || null, name: me || "", color: me ? colorFor(me) : null, avatarUrl: null, email: null, isOwner: admin, canEdit: admin, guest: !me }),
  can: async what => (what === "data.write" ? !!me || admin : admin),
  isOwner: async () => admin,
  canEdit: async () => admin,
  id: async () => me || null,
  name: async () => me || "",
  avatarUrl: async () => null,
  profiles: async ids => Object.fromEntries([].concat(ids).filter(Boolean).map(id => [id, profile(id)])),
  search: async () => []
});

const room = Object.freeze({
  presence: async patch => {
    mine = { ...mine, ...patch };
    for (const k of Object.keys(mine)) if (mine[k] === null) delete mine[k];
    retrack();
  },
  peers: () => peers,
  onPeers: h => { roomL.add(h); return () => roomL.delete(h); },
  connected: () => connected,
  onConnection: h => { connL.add(h); h(connected); return () => connL.delete(h); },
  emit: async () => {},
  on: () => () => {}
});

async function sample() { throw { code: "unsupported", message: "Only JSON drafts are available here." }; }
sample.limits = async () => ({ maxPromptBytes: 300000 });
// Claude drafts come from /api/draft, streamed as one JSON event per line.
sample.json = async (prompt, opts = {}) => {
  const res = await post("/api/draft", { prompt }, opts.signal);
  if (!res.ok) throw await readError(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", text = "", done = null, failed = null;
  const handle = line => {
    if (!line.trim()) return;
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    if (ev.t === "delta") { text += ev.text || ""; if (opts.onText) opts.onText({ text, delta: ev.text || "" }); }
    else if (ev.t === "done") done = ev;
    else if (ev.t === "error") failed = ev;
  };
  try {
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
    handle(buf);
  } catch (e) {
    if (e && e.name === "AbortError") throw { code: "cancelled" };
    if (!text) throw { code: "unavailable", message: "The connection dropped." };
  }
  if (failed) throw { code: failed.code || "unavailable", message: failed.message || "" };
  if (done && typeof done.text === "string" && done.text) text = done.text;
  if (done && done.stop_reason === "refusal") throw { code: "refused" };
  if (!done || done.stop_reason === "max_tokens") throw { code: "invalid_json", message: "The reply was cut short.", text };
  if (!text.trim()) throw { code: "empty_completion" };
  try { return JSON.parse(text); } catch { throw { code: "invalid_json", message: "The reply wasn't JSON.", text }; }
};

const downloads = Object.freeze({
  save: async ({ filename, data }) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: /\.csv$/i.test(filename) ? "text/csv" : "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { status: "saved" };
  }
});

/* ---------- identity and admin, for the page's own controls ---------- */
function lockAdmin() { ls.set(PASS_KEY, ""); if (admin) { admin = false; changed(); } }
async function unlock(pass) {
  const p = String(pass || "");
  if (!p) return { ok: false, code: "admin_required" };
  let res;
  try { res = await fetch("/api/unlock", { method: "POST", headers: { "x-admin-passcode": encodeURIComponent(p) } }); }
  catch { return { ok: false, code: "unavailable" }; }
  if (!res.ok) { const e = await readError(res); return { ok: false, code: e.code }; }
  ls.set(PASS_KEY, p);
  admin = true;
  changed();
  return { ok: true };
}
// A stored passcode is trusted for first paint, then checked; a changed passcode turns admin off.
if (admin) {
  fetch("/api/unlock", { method: "POST", headers: { "x-admin-passcode": encodeURIComponent(ls.get(PASS_KEY)) } })
    .then(r => { if (r.status === 401 || r.status === 403) lockAdmin(); })
    .catch(() => {});
}

const caps = { db, user, room, sample: Object.freeze(sample), downloads };
window.claude = Object.freeze({ use: async name => ((await ready) ? caps[name] || null : null) });
window.__scrumWeb = Object.freeze({
  name: () => me,
  setName(n) {
    const v = String(n || "").trim();
    if (v === me) return;
    me = v;
    ls.set(NAME_KEY, v);
    if (v) ls.set(VIEW_KEY, "");
    changed();
  },
  justViewing: () => ls.get(VIEW_KEY) === "1",
  setJustViewing(on) { ls.set(VIEW_KEY, on ? "1" : ""); changed(); },
  isAdmin: () => admin,
  unlock,
  lock: lockAdmin,
  problem: () => problem,
  onChange: f => { changeL.add(f); return () => changeL.delete(f); }
});
