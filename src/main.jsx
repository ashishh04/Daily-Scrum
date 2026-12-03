import { Component, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { VIEWS, daysAgo, exportWorkbook, fmtDate } from "./lib.js";
import { useActions, useCapabilities, useHashView, useLiveData, useNow, useProfiles, useRoom } from "./hooks.js";
import { Ctx } from "./ui.jsx";
import { DayView, MineView, SummaryView, TrackerView } from "./views.jsx";
import { PostView } from "./post.jsx";
import { AdminUnlock, IdentityDialog, WhoChip } from "./identity.jsx";

// Vercel site: what to say when the database can't be reached.
const SETUP = {
  not_configured: "This site isn't connected to its database yet. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in Vercel (Settings, Environment Variables), then redeploy.",
  no_table: "Supabase is connected, but the tracker table is missing. Run supabase/schema.sql in the Supabase SQL Editor, then reload.",
  bad_key: "Supabase rejected the site's key. Check SUPABASE_PUBLISHABLE_KEY in Vercel, then redeploy."
};

const ROUTES = ["day", "tracker", "summary", "mine", "post"];
const WHERE = { day: "Day view", tracker: "All items", summary: "Summary", mine: "My items", post: "posting the scrum" };
const T0 = Date.now();

function LiveBadge({ caps, status, connected }) {
  let cls = "wait", text = "Connecting…";
  if (!caps.ready) text = "Loading…";
  else if (!caps.db) { cls = "off"; text = caps.web || window.__scrumWeb ? "Not connected" : "Sign in to claude.ai to load the tracker"; }
  else if (status === "live" && caps.web && !connected) { cls = "wait"; text = "Reconnecting…"; }
  else if (status === "live") { cls = "on"; text = connected ? "Live" : "Live data"; }
  else if (status === "slow") { cls = "off"; text = "Can't reach the tracker yet"; }
  else if (status === "error" || status === "revoked") { cls = "off"; text = "Offline"; }
  return <span className={`live ${cls}`}><i />{text}</span>;
}

function Presence({ caps, peers, profiles, nameOf }) {
  const people = useMemo(() => {
    const seen = new Map();
    for (const p of peers) {
      if (p.kind !== "viewer") continue;
      const key = p.isMe ? "me" : (p.by || p.peer);
      const prev = seen.get(key);
      if (!prev || p.updatedAt > prev.updatedAt) seen.set(key, p);
    }
    return [...seen.entries()].sort(([a], [b]) => (a === "me" ? -1 : b === "me" ? 1 : 0)).map(([key, p]) => ({ key, p }));
  }, [peers]);
  if (!caps.room || !people.length) return null;
  const shown = people.slice(0, 6), extra = people.length - shown.length;
  const othersN = people.filter(x => x.key !== "me").length;
  return (
    <div className="presence" aria-label="People viewing now">
      {shown.map(({ key, p }) => {
        const prof = p.by ? profiles[p.by] : null;
        const name = key === "me" ? "You" : p.by ? nameOf(p.by) : "Guest";
        const where = WHERE[p.presence && p.presence.view] || "the tracker";
        const ring = (p.presence && p.presence.who && p.presence.who.c) || (prof && prof.color) || "#8aa4ff";
        return (
          <span key={key} className={"av" + (key === "me" ? " me" : "")} style={{ borderColor: ring }} title={`${name}, on ${where}`}>
            {prof && prof.avatarUrl ? <img src={prof.avatarUrl} alt="" /> : <b>{((prof && prof.name) || name || "?").slice(0, 1)}</b>}
          </span>
        );
      })}
      {extra > 0 && <span className="av more">+{extra}</span>}
      <span className="who-n">{othersN ? `${othersN} other${othersN === 1 ? "" : "s"} here now` : "Only you here"}</span>
    </div>
  );
}

class Boundary extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    if (this.state.err) return <div className="pad"><div className="notice">Something went wrong while drawing the tracker ({String(this.state.err.message || this.state.err)}). Reload the page to try again.</div></div>;
    return this.props.children;
  }
}

function App() {
  const caps = useCapabilities();
  const [windowDays, setWindowDays] = useState(90);
  const data = useLiveData(caps.db, caps.me, windowDays);
  const { peers, connected } = useRoom(caps.room);
  const [view, go] = useHashView(ROUTES, "day");
  const [date, setDate] = useState(null);
  const [editing, setEditing] = useState(null);
  const [readOnly, setReadOnly] = useState(false);
  const [note, setNote] = useState("");
  const [preset, setPreset] = useState(null);
  const [whoOpen, setWhoOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const now = useNow(30000);
  const actions = useActions(caps, data.items);

  // Vercel site: ask a first-time visitor who they are, once, after the tracker loads.
  useEffect(() => {
    if (asked || !caps.web || caps.name || data.status !== "live" || caps.web.justViewing()) return;
    setAsked(true);
    setWhoOpen(true);
  }, [asked, caps.web, caps.name, data.status]);

  const dates = useMemo(() => {
    const s = new Set(data.items.map(i => i.date));
    Object.keys(data.meetings).forEach(d => s.add(d));
    return [...s].sort().reverse();
  }, [data.items, data.meetings]);
  const cur = date && dates.includes(date) ? date : dates[0] || null;
  const idx = dates.indexOf(cur);

  useEffect(() => { setEditing(null); }, [view]);
  useEffect(() => {
    if (!caps.room) return;
    const p = { view, date: cur || null, editing: editing || null };
    if (caps.color) p.who = { c: caps.color, t: T0 };
    caps.room.presence(p).catch(() => {});
  }, [caps.room, caps.color, view, cur, editing]);

  const ids = useMemo(() => {
    const s = new Set([caps.me]);
    for (const it of data.items) { s.add(it.updatedBy); s.add(it.createdBy); (it.history || []).forEach(h => s.add(h.by)); }
    Object.values(data.meetings).forEach(m => s.add(m && m.postedBy));
    peers.forEach(p => s.add(p.by));
    return [...s].filter(Boolean);
  }, [caps.me, data.items, data.meetings, peers]);
  const profiles = useProfiles(caps.user, ids);
  const nameOf = useCallback(id => (id && profiles[id] && profiles[id].name) || (id ? (id === caps.me ? "You" : "Someone") : "Imported"), [profiles, caps.me]);

  const othersEditing = useMemo(() => {
    const m = {};
    for (const p of peers) {
      if (p.isMe || p.kind !== "viewer") continue;
      const id = p.presence && typeof p.presence.editing === "string" ? p.presence.editing : null;
      const who = p.by ? nameOf(p.by) : "Someone";
      if (id && !(m[id] || []).includes(who)) (m[id] = m[id] || []).push(who);
    }
    return m;
  }, [peers, nameOf]);

  const notify = useCallback((text, ms = 5000) => { setNote(text); if (text) setTimeout(() => setNote(n => (n === text ? "" : n)), ms); }, []);
  const fail = useCallback(code => {
    if (code === "invalid_argument") { setReadOnly(true); return "You have view-only access, so updates can't be saved. Ask the tracker owner for Contributor access."; }
    if (code === "quota_exceeded") return "The tracker's storage is full. Ask the owner to clear old items.";
    if (code === "name_required") return "Pick your name first (top right), then save again.";
    if (code === "admin_required") return "Only the scrum admin can do that. Unlock admin mode with the passcode first.";
    if (code === "wrong_passcode") return "The admin passcode was rejected, so admin mode is off. Unlock again with the current passcode.";
    if (code === "admin_disabled") return "Admin actions are off because ADMIN_PASSCODE isn't set in Vercel.";
    if (code === "not_found") return "That item no longer exists. Someone may have deleted it.";
    if (code === "no_table" || code === "not_configured") return SETUP[code];
    if (code === "no_api") return "The site's API isn't available. Check the Vercel deployment.";
    return `Couldn't save (${code || "unknown error"}). Please try again.`;
  }, []);
  const downloadRows = useCallback(async (rows, name) => { const err = await exportWorkbook(caps.downloads, rows, data.meetings, name); if (err) notify(err); }, [caps.downloads, data.meetings, notify]);

  const ctx = {
    caps, data, roster: data.roster, actions, nameOf, notify, fail, now, downloadRows,
    writable: !!caps.db && caps.canWrite !== false && !readOnly,
    editing, setEditing, othersEditing,
    loadOlder: () => setWindowDays(d => d + 180), windowFrom: daysAgo(windowDays)
  };

  const setupNote = caps.web ? SETUP[caps.web.problem()] : "";
  const banner = !caps.ready ? "" : !caps.db ? (window.__scrumWeb ? setupNote || SETUP.not_configured : "Sign in to claude.ai to see and update the tracker.")
    : (data.status === "slow" || data.status === "error") && setupNote ? setupNote
    : data.status === "slow" ? "The tracker can't be reached yet. Check your connection; this page keeps trying."
      : data.status === "error" ? "The live connection to the tracker stopped. Reload the page to reconnect." : "";

  return (
    <Ctx.Provider value={ctx}>
      <header className="strip pad">
        <div className="strip-in">
          <div>
            <h1>Daily Scrum Tracker</h1>
            <p className="sub"><LiveBadge caps={caps} status={data.status} connected={connected} /><span>Minutes, action points and owner updates from the morning scrum</span></p>
          </div>
          <div className="datebar">
            <Presence caps={caps} peers={peers} profiles={profiles} nameOf={nameOf} />
            {caps.web && caps.db && <WhoChip onOpen={() => setWhoOpen(true)} />}
            <div className="datenav">
              <button type="button" className="ghost" disabled={idx < 0 || idx >= dates.length - 1} onClick={() => setDate(dates[idx + 1])} aria-label="Previous meeting date">&#8249;</button>
              <select value={cur || ""} onChange={e => { setDate(e.target.value); setEditing(null); }} aria-label="Meeting date">
                {dates.length ? dates.map(d => <option key={d} value={d}>{fmtDate(d)}</option>) : <option value="">No meetings yet</option>}
              </select>
              <button type="button" className="ghost" disabled={idx <= 0} onClick={() => setDate(dates[idx - 1])} aria-label="Next meeting date">&#8250;</button>
            </div>
            {caps.db && caps.canEdit && <button type="button" className="primary" onClick={() => go("post")}>Post today's scrum</button>}
          </div>
        </div>
        <nav className="tabs">
          {VIEWS.map(([k, label]) => <button type="button" key={k} className={view === k ? "on" : undefined} onClick={() => go(k)}>{label}</button>)}
        </nav>
      </header>
      {(banner || note) && <div className="pad"><div className={"notice" + (note && !banner ? " ok" : "")} role="status">{banner || note}</div></div>}
      <main className="pad">
        <Boundary>
          {view === "day" && <DayView date={cur} />}
          {view === "tracker" && <TrackerView preset={preset} />}
          {view === "summary" && <SummaryView date={cur} onPickOwner={o => { setPreset({ owner: o, at: Date.now() }); go("tracker"); }} />}
          {view === "mine" && <MineView />}
          {view === "post" && (!caps.ready ? <p className="hint">Loading&hellip;</p>
            : caps.canEdit && caps.db ? <PostView onDone={d => { if (d) setDate(d); go("day"); }} />
              : caps.web && caps.db ? (
                <div className="card"><h2>Post today's scrum</h2>
                  <p className="hint">Posting the scrum needs the admin passcode. Everyone else can update their own items from the tracker.</p>
                  <AdminUnlock /></div>
              ) : <p className="hint">Only the tracker owner and editors can post the scrum.</p>)}
        </Boundary>
      </main>
      {caps.web && caps.db && <IdentityDialog open={whoOpen} onClose={() => setWhoOpen(false)} />}
    </Ctx.Provider>
  );
}

createRoot(document.getElementById("root")).render(<App />);
