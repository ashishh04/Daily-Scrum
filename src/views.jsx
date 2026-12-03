import { useEffect, useMemo, useState } from "react";
import { ALL_ST, COLORS, STATUSES, ago, arr, byDateDesc, bySeq, countBy, fmtDate, groupByDate, matches, ownersOf, plural, stLabel, todayStr } from "./lib.js";
import { store } from "./hooks.js";
import { ItemsTable, StatusPill, Tally, useApp } from "./ui.jsx";

function OwnerFilter({ value, onChange }) {
  const { roster } = useApp();
  return (
    <select value={value} onChange={e => onChange(e.target.value)} aria-label="Filter by owner">
      <option value="">All owners</option>
      {roster.map(n => <option key={n} value={n}>{n}</option>)}
      <option value="All">Team-wide items</option>
    </select>
  );
}

function StatusFilter({ value, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)} aria-label="Filter by status">
      <option value="">All statuses</option>
      {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
      <option value="_missing">Status missing</option>
    </select>
  );
}

function MomCard({ date }) {
  const { data, caps, nameOf } = useApp();
  const meeting = date ? data.meetings[date] : null;
  const m = meeting && meeting.mom;
  if (!m) {
    return (
      <article className="mom"><div className="head"><h2>Minutes of meeting</h2></div>
        <p className="empty">{date ? "No minutes were posted for this date." : "No meetings yet."}
          {caps.canEdit ? " Use “Post today's scrum” after the next call." : ""}</p></article>
    );
  }
  const list = a => (arr(a).length ? <ul>{a.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="hint">None recorded.</p>);
  const meta = [arr(m.attendees).length ? `Attendees: ${m.attendees.join(", ")}.` : "", meeting.postedBy ? `Posted by ${nameOf(meeting.postedBy)}.` : ""].filter(Boolean).join(" ");
  return (
    <article className="mom">
      <div className="head"><h2>Minutes of meeting</h2><span className="hint">{meta}</span></div>
      <div><h3>Summary</h3><p>{m.summary}</p><h3>Decisions</h3>{list(m.decisions)}<h3>Risks and blockers</h3>{list(m.risks)}</div>
      <div><h3>Discussion</h3>
        {arr(m.discussion).length
          ? <ul>{m.discussion.map((x, i) => <li key={i}>{x.topic ? <b>{x.topic}: </b> : null}{x.notes}</li>)}</ul>
          : <p className="hint">None recorded.</p>}
      </div>
    </article>
  );
}

function Activity() {
  const { data, nameOf, now } = useApp();
  const feed = useMemo(() => {
    const out = [];
    for (const it of data.items) for (const h of it.history || []) if (h.by) out.push({ key: it.id + h.at, at: h.at, by: h.by, it, status: h.status, text: h.text });
    for (const [d, m] of Object.entries(data.meetings)) if (m && m.postedBy && m.postedAt) out.push({ key: "m" + d, at: m.postedAt, by: m.postedBy, posted: d });
    return out.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 8);
  }, [data.items, data.meetings]);
  return (
    <aside className="activity">
      <h2>Latest updates</h2>
      {feed.length ? (
        <ol>{feed.map(e => (
          <li key={e.key}>
            <span className="line"><b>{nameOf(e.by)}</b>{" "}
              {e.posted ? <>posted the scrum for {fmtDate(e.posted)}</>
                : <>updated <span className="ref">#{e.it.seq} {e.it.product || e.it.task.slice(0, 40)}</span> <StatusPill status={e.status} /></>}
            </span>
            {e.text ? <span className="said">{e.text}</span> : null}
            <span className="when">{ago(e.at, now)}</span>
          </li>
        ))}</ol>
      ) : <p className="hint">Updates from the team appear here the moment they're saved.</p>}
    </aside>
  );
}

export function DayView({ date }) {
  const { data, roster, downloadRows } = useApp();
  const [q, setQ] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState("");
  const [carry, setCarry] = useState(false);
  const dayItems = useMemo(() => data.items.filter(i => i.date === date), [data.items, date]);
  const f = { q: q.trim(), owner, status };
  const groups = [{ title: null, items: dayItems.filter(i => matches(i, f, roster)).sort(bySeq) }];
  if (carry) groups.push(...groupByDate(data.items.filter(i => i.date < date && i.status !== "Completed" && matches(i, f, roster)).sort(byDateDesc), "Still open from "));
  return (
    <section>
      <Tally date={date} items={dayItems} />
      <div className="day-top"><MomCard date={date} /><Activity /></div>
      <div className="toolbar">
        <input className="grow" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search owner, product, task or remark" aria-label="Search" />
        <OwnerFilter value={owner} onChange={setOwner} />
        <StatusFilter value={status} onChange={setStatus} />
        <label><input type="checkbox" checked={carry} onChange={e => setCarry(e.target.checked)} /> Open items from earlier days</label>
        <button type="button" onClick={() => downloadRows(dayItems.slice().sort(bySeq), `Scrum ${date || todayStr()}`)}>Download Excel</button>
      </div>
      <ItemsTable groups={groups} />
    </section>
  );
}

export function TrackerView({ preset }) {
  const { data, roster, downloadRows, loadOlder, windowFrom } = useApp();
  const [q, setQ] = useState("");
  const [owner, setOwner] = useState(preset ? preset.owner : "");
  const [status, setStatus] = useState("");
  const [product, setProduct] = useState("");
  useEffect(() => { if (preset) setOwner(preset.owner); }, [preset]);
  const products = useMemo(() => [...new Set(data.items.map(i => i.product).filter(Boolean))].sort(), [data.items]);
  const rows = data.items.filter(i => matches(i, { q: q.trim(), owner, status, product }, roster)).sort(byDateDesc);
  return (
    <section>
      <div className="toolbar">
        <input className="grow" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search all items" aria-label="Search all items" />
        <OwnerFilter value={owner} onChange={setOwner} />
        <select value={product} onChange={e => setProduct(e.target.value)} aria-label="Filter by product">
          <option value="">All products</option>{products.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <StatusFilter value={status} onChange={setStatus} />
        <button type="button" onClick={() => downloadRows(rows, `Scrum tracker ${todayStr()}`)}>Download Excel</button>
      </div>
      <p className="hint">{rows.length} of {plural(data.items.length, "action item")}</p>
      <ItemsTable groups={groupByDate(rows)} />
      <p className="hint">Showing meetings from {fmtDate(windowFrom)}. <button type="button" className="link" onClick={loadOlder}>Load older meetings</button></p>
    </section>
  );
}

function RosterEditor() {
  const { roster, actions, notify, fail } = useApp();
  const [name, setName] = useState("");
  async function write(list) { const r = await actions.writeRoster(list); if (!r.ok) notify(fail(r.code)); }
  return (
    <div className="card roster">
      <h2>Team roster</h2>
      <p className="hint">Names here drive the owner filters and the summary. An owner cell counts for every roster name it contains, so an item shared by two people counts for both.</p>
      <div className="chips">{roster.map(n => (
        <span className="chip" key={n}>{n}<button type="button" aria-label={`Remove ${n}`} onClick={() => write(roster.filter(x => x !== n))}>&times;</button></span>
      ))}</div>
      <form className="row-actions" onSubmit={e => { e.preventDefault(); const n = name.trim(); if (n && !roster.includes(n)) write([...roster, n]); setName(""); }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Add a team member" aria-label="New team member" />
        <button className="primary">Add</button>
      </form>
    </div>
  );
}

export function SummaryView({ date, onPickOwner }) {
  const { data, roster, caps } = useApp();
  const [mode, setMode] = useState("date");
  const pool = mode === "date" ? data.items.filter(i => i.date === date) : data.items.filter(i => i.status !== "Completed");
  const people = [...roster, "All"].map(p => [p, pool.filter(i => ownersOf(i.owner, roster).includes(p))]).filter(([, it]) => it.length || mode === "date");
  const row = (key, name, items, total) => {
    const c = countBy(items), n = items.length;
    return (
      <tr key={key} className={total ? "grp" : undefined}>
        <td data-l="Team member">{total ? <b>{name}</b> : <button type="button" className="link" onClick={() => onPickOwner(name)}>{name === "All" ? "Team-wide items" : name}</button>}</td>
        <td className="num" data-l="Total"><b>{n}</b></td>
        {ALL_ST.map(s => {
          const hot = c[s] > 0 && (s === "Delayed" || s === "Blocked" || s === "");
          return <td key={s || "none"} className={"num" + (hot ? " hot" : "")} style={hot ? { color: COLORS[s] } : undefined} data-l={stLabel(s)}>{c[s]}</td>;
        })}
        <td data-l="Mix"><div className="mini">{n ? ALL_ST.filter(s => c[s]).map(s => <span key={s || "none"} style={{ width: `${(c[s] / n) * 100}%`, background: COLORS[s] }} />) : null}</div></td>
      </tr>
    );
  };
  return (
    <section>
      <div className="toolbar">
        <label><input type="radio" name="sumMode" checked={mode === "date"} onChange={() => setMode("date")} /> {date ? fmtDate(date) : "Selected date"}</label>
        <label><input type="radio" name="sumMode" checked={mode === "open"} onChange={() => setMode("open")} /> All open items</label>
      </div>
      <div className="scroll">
        <table className="sheet sum stack">
          <thead><tr>{["Team member", "Total", ...STATUSES, "Status missing", "Mix"].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {people.map(([p, it]) => row(p, p, it, false))}
            {row("__total", mode === "date" ? `All items on ${date ? fmtDate(date) : "this date"}` : "All open items", pool, true)}
          </tbody>
        </table>
      </div>
      {caps.canEdit && <RosterEditor />}
    </section>
  );
}

export function MineView() {
  const { data, roster, caps } = useApp();
  const [me, setMe] = useState(() => store.get("scrum.me"));
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (me || !caps.name || !roster.length) return;
    const first = caps.name.split(/\s+/)[0].toLowerCase();
    const hit = roster.find(n => n.toLowerCase() === first || n.toLowerCase().replace(/^dr\.\s*/, "") === first);
    if (hit) setMe(hit);
  }, [me, caps.name, roster]);
  // Vercel site: the name picked at the top is who "I am".
  useEffect(() => { if (caps.web && caps.name) setMe(caps.name); }, [caps.web, caps.name]);
  const choose = v => { setMe(v); if (caps.web) { if (v) caps.web.setName(v); } else store.set("scrum.me", v); };
  const valid = roster.includes(me) ? me : "";
  const rows = valid ? data.items.filter(i => {
    const o = ownersOf(i.owner, roster);
    return (o.includes(valid) || o.includes("All")) && (done || i.status !== "Completed");
  }).sort(byDateDesc) : [];
  return (
    <section>
      <div className="toolbar">
        <label>I am <select value={valid} onChange={e => choose(e.target.value)} aria-label="Your name on the roster">
          <option value="">Choose your name</option>{roster.map(n => <option key={n} value={n}>{n}</option>)}
        </select></label>
        <label><input type="checkbox" checked={done} onChange={e => setDone(e.target.checked)} /> Include completed</label>
      </div>
      <p className="hint">{valid ? `${plural(rows.length, done ? "item" : "open item")} for ${valid}, including shared and team-wide items` : "Choose your name to see the items you own."}</p>
      <ItemsTable groups={groupByDate(rows)} empty={valid ? "Nothing open. Nice work." : "Choose your name above."} />
    </section>
  );
}
