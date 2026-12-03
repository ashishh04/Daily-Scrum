import { createContext, Fragment, useContext, useState } from "react";
import { ALL_ST, COLORS, ago, countBy, fmtDate, fmtTime, isStatus, plural, stClass, stLabel } from "./lib.js";

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function StatusSelect({ value, onChange, plain, emptyLabel = "Status missing", label = "Status", disabled }) {
  const v = isStatus(value) ? value : "";
  return (
    <select className={plain ? undefined : "st " + stClass(v)} value={v} aria-label={label} disabled={disabled}
      onChange={e => onChange(e.target.value)}>
      {ALL_ST.map(s => <option key={s || "none"} value={s}>{s || emptyLabel}</option>)}
    </select>
  );
}

export const StatusPill = ({ status }) => <span className={"pill " + stClass(status)}>{stLabel(status)}</span>;

export function Tally({ date, items }) {
  const { caps } = useApp();
  if (!date) {
    return (
      <div className="tally"><h2>No meetings yet</h2>
        <span className="meta">{caps.canEdit ? "Post the first scrum to start the tracker." : "Nothing has been posted yet."}</span></div>
    );
  }
  const c = countBy(items), n = items.length;
  return (
    <div className="tally">
      <h2>{fmtDate(date)}</h2>
      <span className="meta">{plural(n, "action item")}, {c.Completed} completed, {c[""]} still without a status</span>
      <div className="bar">
        {ALL_ST.filter(s => c[s]).map(s => (
          <span key={s || "none"} style={{ width: `${(c[s] / n) * 100}%`, background: COLORS[s] }} title={`${stLabel(s)}: ${c[s]}`} />
        ))}
      </div>
      <div className="legend">
        {ALL_ST.map(s => <span key={s || "none"}><i className="dot" style={{ background: COLORS[s] }} />{stLabel(s)} <b>{c[s]}</b></span>)}
      </div>
    </div>
  );
}

const FIELDS = ["status", "owner", "product", "timeline", "task", "remarks"];

function ItemDetail({ it }) {
  const { actions, setEditing, caps, nameOf, fail, roster } = useApp();
  const [f, setF] = useState(() => Object.fromEntries(FIELDS.map(k => [k, it[k] || ""])));
  const [base] = useState(it.updatedAt);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [arm, setArm] = useState(false);
  const bind = k => ({ value: f[k], onChange: e => setF(s => ({ ...s, [k]: e.target.value })) });
  const changedElsewhere = it.updatedAt !== base && it.updatedBy !== caps.me;

  async function save(e) {
    e.preventDefault();
    const patch = {};
    FIELDS.forEach(k => { const v = String(f[k] ?? "").trim(); if (v !== String(it[k] || "")) patch[k] = v; });
    if (!Object.keys(patch).length) { setMsg("Nothing changed."); return; }
    setBusy(true);
    const r = await actions.saveItem(it.id, patch, patch.remarks || "");
    setBusy(false);
    if (r.ok) setEditing(null); else setMsg(fail(r.code));
  }
  async function del() {
    if (!arm) { setArm(true); return; }
    const r = await actions.deleteItem(it.id);
    if (r.ok) setEditing(null); else setMsg(fail(r.code));
  }
  const hist = (it.history || []).slice(-8).reverse();
  return (
    <form className="detail" onSubmit={save}>
      <datalist id="rosterList">{[...roster, "All team members"].map(n => <option key={n} value={n} />)}</datalist>
      <label>Status<StatusSelect plain value={f.status} onChange={v => setF(s => ({ ...s, status: v }))} /></label>
      <label>Owner<input {...bind("owner")} list="rosterList" /></label>
      <label>Product<input {...bind("product")} /></label>
      <label>Timeline<input {...bind("timeline")} /></label>
      <label className="full">Action item / task<textarea rows={2} {...bind("task")} /></label>
      <label className="full">Remarks / latest update<textarea rows={3} {...bind("remarks")} placeholder="What changed since the last scrum?" autoFocus /></label>
      {changedElsewhere && <p className="full warn">{nameOf(it.updatedBy)} updated this item while you were editing. Saving now replaces their change.</p>}
      <div className="full row-actions">
        <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save update"}</button>
        <button type="button" onClick={() => setEditing(null)}>Cancel</button>
        {caps.canEdit && <button type="button" className="danger" onClick={del}>{arm ? "Click again to delete" : "Delete item"}</button>}
        <span className="hint" aria-live="polite">{msg}</span>
      </div>
      {hist.length > 0 && (
        <div className="full"><b className="small">History</b>
          <ul className="hist">{hist.map((h, i) => (
            <li key={h.at + i}>{h.by ? nameOf(h.by) : "Imported"}, {fmtTime(h.at)}: {stLabel(h.status)}{h.text ? `. ${h.text}` : ""}</li>
          ))}</ul>
        </div>
      )}
    </form>
  );
}

function ItemRow({ it, showDate, N }) {
  const { writable, editing, setEditing, othersEditing, data, nameOf, actions, fail, notify, now } = useApp();
  const open = editing === it.id;
  const others = othersEditing[it.id] || [];
  async function quickStatus(v) {
    const r = await actions.saveItem(it.id, { status: v }, "");
    if (!r.ok) notify(fail(r.code));
  }
  return (
    <>
      <tr className={[data.flash[it.id] ? "flash" : "", open ? "is-open" : ""].join(" ").trim() || undefined}>
        <td className="n" data-l="#">{it.seq}</td>
        {showDate && <td className="n" data-l="Date">{fmtDate(it.date)}</td>}
        <td data-l="Owner">{it.owner}</td>
        <td data-l="Product">{it.product}</td>
        <td className="task" data-l="Action item / task">
          {it.task}
          {others.length > 0 && <span className="editing"><i />{others.join(", ")} {others.length > 1 ? "are" : "is"} updating this</span>}
        </td>
        <td data-l="Timeline">{it.timeline}</td>
        <td data-l="Status">{writable ? <StatusSelect value={it.status} onChange={quickStatus} /> : <StatusPill status={it.status} />}</td>
        <td className="rem" data-l="Remarks / update">
          {it.remarks}
          {(it.updatedBy || writable) && (
            <span className="who">
              {it.updatedBy && `Updated by ${nameOf(it.updatedBy)}, ${ago(it.updatedAt, now)}`}
              {it.updatedBy && writable && " · "}
              {writable && <button type="button" className="link" onClick={() => setEditing(open ? null : it.id)}>{open ? "Close" : "Update"}</button>}
            </span>
          )}
        </td>
      </tr>
      {open && <tr className="open-detail"><td colSpan={N}><ItemDetail it={it} /></td></tr>}
    </>
  );
}

export function ItemsTable({ groups, showDate, empty }) {
  const cols = ["#", ...(showDate ? ["Date"] : []), "Owner", "Product", "Action item / task", "Timeline", "Status", "Remarks / update"];
  const N = cols.length;
  const any = groups.some(g => g.items.length);
  return (
    <div className="scroll">
      <table className="sheet stack">
        <thead><tr>{cols.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {groups.map((g, gi) => (g.items.length ? (
            <Fragment key={g.title || gi}>
              {g.title && <tr className="grp"><td colSpan={N}>{g.title}</td></tr>}
              {g.items.map(it => <ItemRow key={it.id} it={it} showDate={showDate} N={N} />)}
            </Fragment>
          ) : null))}
          {!any && <tr><td colSpan={N} className="hint empty-row">{empty || "No action items match these filters."}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
