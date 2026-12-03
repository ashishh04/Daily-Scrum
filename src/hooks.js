import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { daysAgo, str } from "./lib.js";

export const store = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* per-viewer convenience only */ } }
};

/* Resolve every capability once; render without them until they arrive. On the Vercel site
   (window.__scrumWeb) the viewer's name and admin mode can change, so permissions re-resolve. */
export function useCapabilities() {
  const [caps, setCaps] = useState({ ready: false });
  useEffect(() => {
    let alive = true, off = null;
    const C = window.claude;
    if (!C || typeof C.use !== "function") { setCaps({ ready: true }); return undefined; }
    const web = window.__scrumWeb || null;
    (async () => {
      const names = ["db", "user", "sample", "downloads", "room"];
      const got = await Promise.all(names.map(n => Promise.resolve(C.use(n)).catch(() => null)));
      const [db, user, sample, downloads, room] = got;
      const resolve = async () => {
        const perms = { canEdit: false, isOwner: false, canWrite: null, me: null, color: null, name: "" };
        if (user) {
          try {
            const v = (await user.me()) || {};
            Object.assign(perms, { canEdit: !!v.canEdit, isOwner: !!v.isOwner, me: v.id || null, color: v.color || null, name: v.name || "" });
          } catch { /* keep the read-only defaults */ }
          try { perms.canWrite = await user.can("data.write"); } catch { perms.canWrite = null; }
        }
        if (alive) setCaps({ ready: true, db, user, sample, downloads, room, web, ...perms });
      };
      await resolve();
      if (web && alive) off = web.onChange(() => { resolve(); });
    })();
    return () => { alive = false; if (off) off(); };
  }, []);
  return caps;
}

/* Live subscriptions: roster, meetings and the items window. Rows changed by
   someone else after the view went live are flagged so the table can flash them. */
export function useLiveData(db, me, windowDays) {
  const [roster, setRoster] = useState([]);
  const [meetings, setMeetings] = useState({});
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState("connecting");
  const [flash, setFlash] = useState({});

  useEffect(() => {
    if (!db) return undefined;
    const u1 = db.doc("config/team").onSnapshot(s => {
      const d = s.exists ? s.data() : null;
      setRoster(d && Array.isArray(d.members) ? d.members.map(String) : []);
    }, () => {});
    const u2 = db.collection("meetings").onSnapshot(q => {
      const m = {};
      q.docs.forEach(d => { m[d.id] = d.data(); });
      setMeetings(m);
    }, () => {});
    return () => { u1(); u2(); };
  }, [db]);

  useEffect(() => {
    if (!db) return undefined;
    let wasLive = false;
    const timers = [];
    const slow = setTimeout(() => setStatus(s => (s === "live" ? s : "slow")), 10000);
    const unsub = db.collection("items").where("date", ">=", daysAgo(windowDays)).onSnapshot(q => {
      setItems(q.docs.map(d => ({ id: d.id, ...d.data() })));
      if (wasLive) {
        const ids = q.docChanges()
          .filter(c => c.type !== "removed" && !c.doc.metadata.hasPendingWrites)
          .filter(c => { const v = c.doc.data() || {}; return (v.updatedBy || v.createdBy || null) !== me; })
          .map(c => c.doc.id);
        if (ids.length) {
          const at = Date.now();
          setFlash(f => { const n = { ...f }; ids.forEach(id => { n[id] = at; }); return n; });
          timers.push(setTimeout(() => setFlash(f => { const n = { ...f }; ids.forEach(id => { if (n[id] === at) delete n[id]; }); return n; }), 2800));
        }
      }
      if (!q.metadata.fromCache) { wasLive = true; clearTimeout(slow); setStatus("live"); }
    }, e => { clearTimeout(slow); setStatus(e && e.code === "revoked" ? "revoked" : "error"); });
    return () => { clearTimeout(slow); timers.forEach(clearTimeout); unsub(); };
  }, [db, me, windowDays]);

  return { roster, meetings, items, status, flash };
}

const NO_PEERS = Object.freeze([]);
/* Everyone who has the page open right now, straight from the room. */
export function useRoom(room) {
  const subscribe = useCallback(cb => (room ? room.onPeers(() => cb(), () => cb()) : () => {}), [room]);
  const snap = useCallback(() => (room ? room.peers() : NO_PEERS), [room]);
  const peers = useSyncExternalStore(subscribe, snap, snap);
  const [connected, setConnected] = useState(false);
  useEffect(() => (room ? room.onConnection(c => setConnected(!!c), () => setConnected(false)) : undefined), [room]);
  return { peers, connected };
}

/* Names for the ids on screen; profiles() is cached by the platform, so ask freely. */
export function useProfiles(user, ids) {
  const key = [...new Set(ids.filter(Boolean))].sort().join(",");
  const [map, setMap] = useState({});
  useEffect(() => {
    if (!user || !key) return undefined;
    let alive = true;
    user.profiles(key.split(",")).then(ps => { if (alive) setMap(m => ({ ...m, ...ps })); }).catch(() => {});
    return () => { alive = false; };
  }, [user, key]);
  return map;
}

export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function useHashView(valid, fallback) {
  const read = () => { const h = window.location.hash.slice(1); return valid.includes(h) ? h : fallback; };
  const [view, setView] = useState(read);
  useEffect(() => {
    const on = () => setView(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = useCallback(v => {
    setView(v);
    try { window.history.replaceState(null, "", "#" + v); } catch { /* sandboxed */ }
  }, []);
  return [view, go];
}

/* Writes. Each document is written one at a time, only on a viewer action. */
export function useActions(caps, items) {
  const latest = useRef(items);
  latest.current = items;
  return useMemo(() => {
    const db = caps.db, me = caps.me || null;
    const find = id => latest.current.find(i => i.id === id);
    async function saveItem(id, patch, text) {
      const it = find(id);
      if (!db || !it) return { ok: false, code: "missing" };
      const at = new Date().toISOString();
      const hist = [...(it.history || [])];
      if ("remarks" in patch && it.remarks && !hist.some(h => h.text === it.remarks)) {
        hist.push({ at: it.updatedAt || at, by: it.updatedBy || null, status: it.status || "", text: it.remarks });
      }
      hist.push({ at, by: me, status: "status" in patch ? patch.status : (it.status || ""), text: text || "" });
      try {
        await db.doc("items/" + id).update({ ...patch, history: hist.slice(-30), updatedAt: at, updatedBy: me });
        return { ok: true };
      } catch (e) { return { ok: false, code: (e && e.code) || "unavailable" }; }
    }
    async function deleteItem(id) {
      try { await db.doc("items/" + id).delete(); return { ok: true }; } catch (e) { return { ok: false, code: e && e.code }; }
    }
    async function writeRoster(members) {
      try { await db.doc("config/team").set({ members }); return { ok: true }; } catch (e) { return { ok: false, code: e && e.code }; }
    }
    async function publishScrum({ date, mom, newItems, updates, source, onProgress }) {
      const now = new Date().toISOString();
      let seq = latest.current.filter(i => i.date === date).reduce((mx, i) => Math.max(mx, i.seq || 0), 0);
      let applied = 0;
      const total = newItems.length + updates.length;
      const tick = k => { if (onProgress && total > 3) onProgress(k, total); };
      try {
        // Only replace the minutes when this post carries minutes; adding rows later must not wipe them.
        if (mom) await db.doc("meetings/" + date).set({ date, mom, postedBy: me, postedAt: now });
        for (const [k, a] of newItems.entries()) {
          seq += 1;
          await db.doc(`items/${date}-${String(seq).padStart(2, "0")}`).set({
            date, seq, owner: str(a.owner) || "Unassigned", product: str(a.product), task: str(a.task), timeline: str(a.timeline),
            status: a.status || "", remarks: str(a.remarks), history: [], source, createdAt: now, updatedAt: now, createdBy: me
          });
          tick(k + 1);
        }
      } catch (e) { return { ok: false, code: (e && e.code) || "unavailable", applied }; }
      for (const [k, u] of updates.entries()) {
        const patch = {};
        if (str(u.remark)) patch.remarks = str(u.remark); // an empty remark keeps the current one
        if (u.status) patch.status = u.status;
        if (Object.keys(patch).length) {
          const r = await saveItem(u.id, patch, patch.remarks || "");
          if (r.ok) applied += 1;
        }
        tick(newItems.length + k + 1);
      }
      return { ok: true, applied };
    }
    return { saveItem, deleteItem, writeRoster, publishScrum };
  }, [caps.db, caps.me]);
}
