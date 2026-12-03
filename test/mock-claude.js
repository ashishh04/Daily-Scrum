/* Local stand-in for the claude.ai runtime: db (live, in memory), user, room,
   sample and downloads. Shapes follow the 0.2.100 type definitions. */
(() => {
  const clone = v => JSON.parse(JSON.stringify(v));
  const docs = new Map(Object.entries(window.__SEED__ || {}));
  const listeners = new Set();
  const parent = p => p.split("/").slice(0, -1).join("/");
  const OPS = { "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b };
  const tick = (ms = 15) => new Promise(r => setTimeout(r, ms));
  const meta = { fromCache: false, hasPendingWrites: false };
  const snapDoc = path => { const d = docs.get(path); return Object.freeze({ id: path.split("/").pop(), exists: !!d, data: () => (d ? clone(d) : undefined), metadata: meta }); };

  function deliver(l) {
    const paths = [...docs.keys()].filter(p => parent(p) === l.path && l.filters.every(([f, op, v]) => OPS[op]((docs.get(p) || {})[f], v))).sort();
    const now = new Map(paths.map(p => [p, JSON.stringify(docs.get(p))]));
    const changes = [];
    for (const [p, s] of now) { if (!l.last.has(p)) changes.push({ type: "added", doc: snapDoc(p) }); else if (l.last.get(p) !== s) changes.push({ type: "modified", doc: snapDoc(p) }); }
    for (const [p, s] of l.last) if (!now.has(p)) changes.push({ type: "removed", doc: { id: p.split("/").pop(), exists: true, data: () => JSON.parse(s), metadata: meta } });
    l.last = now;
    const ds = paths.map(snapDoc);
    l.cb({ docs: ds, size: ds.length, empty: !ds.length, docChanges: () => changes, metadata: meta });
  }
  function notify(path) {
    for (const l of listeners) {
      if (l.kind === "doc") { if (l.path === path) l.cb(snapDoc(path)); }
      else if (parent(path) === l.path) deliver(l);
    }
  }
  function write(path, fn) {
    if (window.__denyWrites) return Promise.reject({ code: "invalid_argument", message: "write refused" });
    return tick().then(() => { fn(); window.__writes = (window.__writes || 0) + 1; notify(path); });
  }
  function docRef(path) {
    return Object.freeze({
      id: path.split("/").pop(), path,
      get: async () => snapDoc(path),
      set: data => write(path, () => docs.set(path, clone(data))),
      update: data => (docs.has(path) ? write(path, () => docs.set(path, { ...docs.get(path), ...clone(data) })) : Promise.reject({ code: "invalid_argument", message: "missing" })),
      delete: () => write(path, () => docs.delete(path)),
      onSnapshot(cb) { const l = { kind: "doc", path, cb }; listeners.add(l); setTimeout(() => cb(snapDoc(path)), 20); return () => listeners.delete(l); },
      collection: sub => query(path + "/" + sub)
    });
  }
  function query(path, filters = []) {
    return Object.freeze({
      path,
      where: (f, op, v) => query(path, [...filters, [f, op, v]]),
      orderBy() { return this; },
      limit() { return this; },
      onSnapshot(cb) { const l = { kind: "query", path, filters, cb, last: new Map() }; listeners.add(l); setTimeout(() => deliver(l), 40); return () => listeners.delete(l); },
      doc: id => docRef(path + "/" + (id || Math.random().toString(36).slice(2, 12))),
      async add(data) { const r = docRef(path + "/" + Math.random().toString(36).slice(2, 12)); await r.set(data); return r; }
    });
  }
  const db = Object.freeze({ doc: docRef, collection: p => query(p) });

  const PEOPLE = window.__PEOPLE__ || {};
  const avatar = id => {
    const p = PEOPLE[id] || { name: "?", color: "#888" };
    return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${p.color}"/><text x="32" y="42" font-family="Arial" font-size="28" font-weight="700" fill="#fff" text-anchor="middle">${p.name[0]}</text></svg>`);
  };
  const prof = id => ({ id, name: (PEOPLE[id] || {}).name || "", avatarUrl: avatar(id), color: (PEOPLE[id] || {}).color || "#888", email: null, isMe: id === "u_me", guest: false, roles: null });
  const user = Object.freeze({
    isOwner: async () => true, canEdit: async () => true, can: async () => true,
    id: async () => "u_me", name: async () => prof("u_me").name, avatarUrl: async () => avatar("u_me"),
    me: async () => ({ id: "u_me", name: prof("u_me").name, avatarUrl: avatar("u_me"), color: prof("u_me").color, email: null, isOwner: true, canEdit: true }),
    profiles: async ids => Object.fromEntries([].concat(ids).map(id => [id, prof(id)])),
    search: async () => []
  });

  let mine = {};
  let snap = Object.freeze([]);
  const roomL = new Set();
  function rebuild() {
    snap = Object.freeze([
      Object.freeze({ peer: "p_me", by: "u_me", isMe: true, sameTab: true, kind: "viewer", guest: false, presence: Object.freeze({ ...mine }), updatedAt: Date.now() }),
      ...(window.__otherPeers || []).map(p => Object.freeze({ isMe: false, sameTab: false, kind: "viewer", guest: false, updatedAt: Date.now(), ...p, presence: Object.freeze({ ...p.presence }) }))
    ]);
    roomL.forEach(h => h({ peers: snap, joined: [], left: [], updated: [] }));
  }
  rebuild();
  const room = Object.freeze({
    presence: async patch => { mine = { ...mine, ...patch }; Object.keys(mine).forEach(k => { if (mine[k] === null) delete mine[k]; }); window.__myPresence = mine; rebuild(); },
    peers: () => snap,
    onPeers: h => { roomL.add(h); setTimeout(() => h({ peers: snap, joined: snap, left: [], updated: [] }), 10); return () => roomL.delete(h); },
    connected: () => true,
    onConnection: h => { setTimeout(() => h(true), 10); return () => {}; },
    emit: async () => {}, on: () => () => {}
  });

  async function sample(input, opts = {}) {
    window.__lastPrompt = typeof input === "string" ? input : JSON.stringify(input);
    await tick(400);
    if (opts.signal && opts.signal.aborted) throw { code: "cancelled", message: "stopped" };
    let text = window.__SAMPLE_REPLY__ || "{}";
    const cut = window.__SAMPLE_TRUNCATE__;
    const truncated = !!cut && text.length > cut;
    if (truncated) text = text.slice(0, cut);
    if (opts.onText) opts.onText({ text, delta: text });
    return { text, truncated, modelTierApplied: opts.modelTier || "default" };
  }
  // Like the platform: a reply cut short or not parseable rejects invalid_json with the raw text.
  sample.json = async (input, opts) => {
    const r = await sample(input, opts);
    if (r.truncated) throw { code: "invalid_json", message: "reply cut short", text: r.text };
    try { return JSON.parse(r.text); } catch { throw { code: "invalid_json", message: "not JSON", text: r.text }; }
  };
  sample.limits = async () => ({ maxPromptBytes: 262144 });

  window.__downloads = [];
  const downloads = Object.freeze({ save: async ({ filename, data }) => { window.__downloads.push({ filename, size: data.size || data.length || 0, data }); return { status: "saved" }; } });

  const caps = { db, user, room, sample: Object.freeze(sample), downloads };
  window.claude = Object.freeze({ use: name => new Promise(r => setTimeout(() => r(caps[name] || null), 30)) });
  window.__remote = (path, patch) => { docs.set(path, { ...docs.get(path), ...patch }); notify(path); };
  window.__setPeers = list => { window.__otherPeers = list; rebuild(); };
  window.__doc = path => clone(docs.get(path) || null);
  window.__count = prefix => [...docs.keys()].filter(k => k.startsWith(prefix)).length;
})();
