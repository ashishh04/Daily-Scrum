import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtDate, momFromDraft, normalizeDraft, plural, promptFor, salvageJson, stLabel, str, todayStr } from "./lib.js";
import { store } from "./hooks.js";
import { StatusSelect, useApp } from "./ui.jsx";

const WHY = {
  not_granted: "Claude wasn't allowed for this page, so nothing was generated. You can still enter items by hand.",
  sampling_disabled: "Claude isn't available on this account. Enter the items by hand instead.",
  rate_limited: "Claude is busy or your usage limit was reached. Try again in a little while.",
  prompt_too_large: "The text is too long for one pass. Trim it to the scrum part and try again.",
  invalid_json: "Claude's reply couldn't be read as a draft. Please try again.",
  refused: "Claude declined this text. Try trimming it and generating again.",
  empty_completion: "Claude returned nothing. Please try again.",
  session_expired: "Sign in to claude.ai again, then retry.",
  // Vercel site (/api/draft)
  admin_required: "Unlock admin mode with the passcode first.",
  wrong_passcode: "The admin passcode was rejected. Unlock again with the current passcode.",
  admin_disabled: "Drafting is off because ADMIN_PASSCODE isn't set in Vercel.",
  llm_not_configured: "ANTHROPIC_API_KEY isn't set in Vercel, so Claude can't draft. Enter the items by hand, or add the key and redeploy.",
  llm_bad_key: "Claude rejected the API key. Check ANTHROPIC_API_KEY in Vercel.",
  llm_bad_request: "Claude couldn't take this request. Try trimming the text; if it keeps happening, check the Vercel function logs.",
  overloaded: "Claude is overloaded right now. Try again in a minute.",
  unavailable: "Couldn't reach Claude. Check your connection and try again.",
  no_api: "The site's API isn't available. Check the Vercel deployment.",
  too_large: "The text is too long for one pass. Trim it to the scrum part and try again."
};
const blankRow = () => ({ owner: "", product: "", task: "", timeline: "", status: "", remarks: "" });
const emptyMom = () => ({ summary: "", attendees: "", decisions: "", risks: "", discussion: "" });
// A table textarea that grows with its text, so long action points never hide behind a scrollbar.
function AutoText(props) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={2} className="auto" {...props} />;
}

export function PostView({ onDone }) {
  const { caps, data, roster, actions, notify, fail } = useApp();
  const [date, setDate] = useState(todayStr());
  const [text, setText] = useState(() => store.get("scrum.draftText"));
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [pubMsg, setPubMsg] = useState("");
  const [publishing, setPublishing] = useState(false);
  const ctl = useRef(null);
  const reviewRef = useRef(null);
  const byId = useMemo(() => Object.fromEntries(data.items.map(i => [i.id, i])), [data.items]);
  const existingN = data.items.filter(i => i.date === date).reduce((mx, i) => Math.max(mx, i.seq || 0), 0);
  const hasMom = !!(data.meetings[date] && data.meetings[date].mom);

  const editText = v => { setText(v); store.set("scrum.draftText", v); };
  const setItem = (i, k, v) => setDraft(d => ({ ...d, items: d.items.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const setUpd = (i, k, v) => setDraft(d => ({ ...d, updates: d.updates.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const setMom = (k, v) => setDraft(d => ({ ...d, mom: { ...d.mom, [k]: v } }));

  async function generate() {
    if (!date) { setStatus("Pick the meeting date first."); return; }
    if (text.trim().length < 40) { setStatus("Paste the transcript or minutes first."); return; }
    if (!caps.sample) { setStatus("Claude isn't available in this view. Use “Enter items by hand” instead."); return; }
    const prompt = promptFor(text.trim(), date, data.items, roster);
    if (new Blob([prompt]).size > 255000) { setStatus(WHY.prompt_too_large); return; }
    ctl.current = new AbortController();
    setBusy(true);
    setStatus("Claude is reading the meeting. Long calls can take a minute or two.");
    try {
      const res = await caps.sample.json(prompt, {
        modelTier: "complex", cache: false, signal: ctl.current.signal,
        onText: ({ text: t }) => setStatus(`Claude is writing the draft, ${t.length.toLocaleString()} characters so far.`)
      });
      showDraft(normalizeDraft(res, date, data.items), "");
    } catch (e) {
      const code = e && e.code;
      const part = code === "invalid_json" ? salvageJson(e.text) : null;
      const d = part ? normalizeDraft(part, date, data.items) : null;
      if (d && (d.items.length || d.mom.summary || d.mom.discussion)) {
        // Action points come first in the reply, so minutes present means every action point arrived.
        const hasMom = !!(d.mom.summary || d.mom.discussion || d.mom.decisions || d.mom.risks);
        showDraft(d, hasMom
          ? "Claude's reply was cut short near the end, so some progress updates may be missing."
          : "Claude's reply was cut short, so the minutes and possibly the last action points are missing. Compare the list with your text, add missing rows with “Add a row”, and fill in the minutes below.");
      } else {
        setStatus(code === "cancelled" ? "Stopped." : (WHY[code] || "Something went wrong reaching Claude. Please try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  function showDraft(d, warning) {
    setDraft(d);
    setPubMsg("");
    const counts = `${plural(d.items.length, "action point")} and ${plural(d.updates.length, "progress update")} on earlier items`;
    setStatus(warning ? `${warning} Recovered ${counts}.` : `Draft ready: ${counts}. Review them below.`);
    setTimeout(() => reviewRef.current && reviewRef.current.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }

  async function publish() {
    const mom = momFromDraft(draft.mom);
    const momHas = !!(mom.summary || mom.discussion.length || mom.decisions.length || mom.risks.length);
    const newItems = draft.items.filter(a => str(a.task));
    const updates = draft.updates.filter(u => u.apply);
    if (!momHas && !newItems.length && !updates.length) { setPubMsg("There's nothing to publish yet."); return; }
    setPublishing(true);
    setPubMsg("Publishing…");
    const r = await actions.publishScrum({
      date, mom: momHas ? mom : null, newItems, updates, source: draft.source,
      onProgress: (k, n) => setPubMsg(`Publishing ${k} of ${n}…`)
    });
    setPublishing(false);
    if (!r.ok) {
      setPubMsg(r.code === "invalid_argument" ? "Only the tracker owner and editors can post minutes."
        : r.code === "quota_exceeded" ? "The tracker's storage is full. Delete old items, then publish again."
          : ["admin_required", "wrong_passcode", "admin_disabled", "name_required", "no_table", "not_configured", "no_api"].includes(r.code) ? fail(r.code)
            : `Publishing stopped part-way (${r.code}). Check the Day view before trying again.`);
      return;
    }
    setDraft(null);
    editText("");
    notify(`Posted ${plural(newItems.length, "action point")} for ${fmtDate(date)}${r.applied ? ` and applied ${plural(r.applied, "update")} to open items` : ""}.`, 6000);
    onDone(date);
  }

  return (
    <section>
      <div className="card">
        <h2>Post today's scrum</h2>
        <p className="hint">Paste the MOM and action points your AI tool gave you, or the raw call transcript. Claude turns every action point into a tracker row (owner, product, task, timeline), fills in the minutes, and picks up progress reported on earlier items. Nothing reaches the tracker until you review it and press Publish.</p>
        <div className="toolbar">
          <label>Meeting date <input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
          <span className="hint">{hasMom ? `Minutes already exist for this date. New minutes would replace them; rows added now continue from #${existingN + 1}.`
            : existingN ? `${plural(existingN, "item")} already exist for this date. New items continue from #${existingN + 1}.` : ""}</span>
        </div>
        <textarea rows={10} value={text} onChange={e => editText(e.target.value)} placeholder="Paste the MOM and action points, or the transcript, here" aria-label="Minutes, action points or transcript" />
        <div className="row-actions" style={{ marginTop: 10 }}>
          <button type="button" className="primary" onClick={generate} disabled={busy}>{busy ? "Generating…" : "Generate with Claude"}</button>
          {busy && <button type="button" onClick={() => ctl.current && ctl.current.abort()}>Stop</button>}
          <button type="button" disabled={busy} onClick={() => { setDraft({ date, source: "manual", mom: emptyMom(), items: [blankRow(), blankRow(), blankRow()], updates: [] }); setPubMsg(""); }}>Enter items by hand</button>
          <button type="button" onClick={() => onDone(null)}>Back to tracker</button>
          <span className="hint" aria-live="polite">{status}</span>
        </div>
      </div>

      {draft && (
        <div ref={reviewRef}>
          <div className="card">
            <h2>Minutes of meeting</h2>
            <label className="field">Summary<textarea rows={4} value={draft.mom.summary} onChange={e => setMom("summary", e.target.value)} /></label>
            <label className="field">Attendees, comma separated<input value={draft.mom.attendees} onChange={e => setMom("attendees", e.target.value)} /></label>
            <div className="grid2">
              <label className="field">Decisions, one per line<textarea rows={4} value={draft.mom.decisions} onChange={e => setMom("decisions", e.target.value)} /></label>
              <label className="field">Risks and blockers, one per line<textarea rows={4} value={draft.mom.risks} onChange={e => setMom("risks", e.target.value)} /></label>
            </div>
            <label className="field">Discussion, one topic per line as &ldquo;Topic: notes&rdquo;<textarea rows={6} value={draft.mom.discussion} onChange={e => setMom("discussion", e.target.value)} /></label>
          </div>

          <div className="card">
            <h2>Action points for {fmtDate(date)} ({draft.items.length})</h2>
            <datalist id="postRoster">{[...roster, "All team members"].map(n => <option key={n} value={n} />)}</datalist>
            <div className="scroll">
              <table className="sheet edit-table stack">
                <thead><tr><th>Owner</th><th>Product</th><th>Action item / task</th><th>Timeline</th><th>Status</th><th>Remarks</th><th /></tr></thead>
                <tbody>
                  {draft.items.length ? draft.items.map((a, i) => (
                    <tr key={i}>
                      <td data-l="Owner"><input value={a.owner} list="postRoster" onChange={e => setItem(i, "owner", e.target.value)} aria-label="Owner" /></td>
                      <td data-l="Product"><input value={a.product} onChange={e => setItem(i, "product", e.target.value)} aria-label="Product" /></td>
                      <td className="task" data-l="Action item"><AutoText value={a.task} onChange={e => setItem(i, "task", e.target.value)} aria-label="Action item" /></td>
                      <td data-l="Timeline"><input value={a.timeline} onChange={e => setItem(i, "timeline", e.target.value)} aria-label="Timeline" /></td>
                      <td data-l="Status"><StatusSelect plain value={a.status} emptyLabel="No status yet" onChange={v => setItem(i, "status", v)} /></td>
                      <td className="rem" data-l="Remarks"><AutoText value={a.remarks || ""} onChange={e => setItem(i, "remarks", e.target.value)} aria-label="Remarks" /></td>
                      <td><button type="button" className="link" onClick={() => setDraft(d => ({ ...d, items: d.items.filter((_, j) => j !== i) }))}>Remove</button></td>
                    </tr>
                  )) : <tr><td colSpan={7} className="hint">No action points yet. Add one below if needed.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="row-actions" style={{ marginTop: 10 }}>
              <button type="button" onClick={() => setDraft(d => ({ ...d, items: [...d.items, blankRow()] }))}>Add a row</button>
            </div>
          </div>

          {draft.updates.length > 0 && (
            <div className="card">
              <h2>Progress on open items ({draft.updates.length})</h2>
              <p className="hint">What people reported today on items from earlier meetings. Untick anything you don't want applied.</p>
              <div className="scroll">
                <table className="sheet edit-table stack">
                  <thead><tr><th>Apply</th><th>Open item</th><th>New status</th><th>Update</th></tr></thead>
                  <tbody>
                    {draft.updates.map((u, i) => {
                      const it = byId[u.id] || {};
                      return (
                        <tr key={u.id}>
                          <td data-l="Apply"><input type="checkbox" checked={u.apply} onChange={e => setUpd(i, "apply", e.target.checked)} aria-label="Apply this update" /></td>
                          <td className="task" data-l="Open item"><b>{fmtDate(it.date)} #{it.seq}</b> {it.owner}: {it.task}<span className="who">Now: {stLabel(it.status)}</span></td>
                          <td data-l="New status"><StatusSelect plain value={u.status} emptyLabel="Keep current" onChange={v => setUpd(i, "status", v)} /></td>
                          <td className="rem" data-l="Update"><AutoText value={u.remark} onChange={e => setUpd(i, "remark", e.target.value)} aria-label="Update" /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card row-actions">
            <button type="button" className="primary" onClick={publish} disabled={publishing}>{publishing ? "Publishing…" : "Publish to tracker"}</button>
            <button type="button" onClick={() => { setDraft(null); setStatus("Draft discarded."); }}>Discard draft</button>
            <span className="hint" aria-live="polite">{pubMsg}</span>
          </div>
        </div>
      )}
    </section>
  );
}
