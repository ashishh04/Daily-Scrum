/* Vercel site only: "who are you" (roster name, no password) and the admin passcode. */
import { useEffect, useRef, useState } from "react";
import { useApp } from "./ui.jsx";

const UNLOCK_WHY = {
  wrong_passcode: "That passcode isn't right.",
  admin_required: "Type the admin passcode first.",
  admin_disabled: "Admin mode is off because ADMIN_PASSCODE isn't set in Vercel.",
  unavailable: "Couldn't reach the site. Check your connection and try again.",
  no_api: "The site's API isn't deployed. Check the Vercel deployment."
};

export function AdminUnlock({ onDone }) {
  const { caps } = useApp();
  const [pass, setPass] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!pass) { setMsg(UNLOCK_WHY.admin_required); return; }
    setBusy(true);
    setMsg("");
    const r = await caps.web.unlock(pass);
    setBusy(false);
    if (r.ok) { setPass(""); if (onDone) onDone(); }
    else setMsg(UNLOCK_WHY[r.code] || `Couldn't unlock (${r.code}).`);
  }
  return (
    <form className="row-actions unlock" onSubmit={submit}>
      <input type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="Admin passcode" aria-label="Admin passcode" autoComplete="current-password" />
      <button className="primary" disabled={busy}>{busy ? "Checking…" : "Unlock"}</button>
      <span className="hint" aria-live="polite">{msg}</span>
    </form>
  );
}

export function WhoChip({ onOpen }) {
  const { caps } = useApp();
  return (
    <button type="button" className="ghost who-chip" onClick={onOpen} title="Change your name or unlock admin mode">
      {caps.name ? <>You: <b>{caps.name}</b></> : "Pick your name"}
      {caps.canEdit && <span className="tag">Admin</span>}
    </button>
  );
}

export function IdentityDialog({ open, onClose }) {
  const { caps, roster } = useApp();
  const web = caps.web;
  const ref = useRef(null);
  const [pick, setPick] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      const onRoster = roster.includes(caps.name);
      setPick(onRoster ? caps.name : "");
      setTyped(onRoster ? "" : caps.name || "");
      if (!d.open) d.showModal();
    } else if (d.open) d.close();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = roster.length ? pick : typed.trim();
  function save(e) {
    e.preventDefault();
    if (!value) return;
    const hit = roster.find(n => n.toLowerCase() === value.toLowerCase());
    web.setName(hit || value);
    onClose();
  }
  return (
    <dialog ref={ref} className="who-dialog" onClose={onClose} aria-labelledby="whoTitle">
      <button type="button" className="x" aria-label="Close" onClick={onClose}>&times;</button>
      <form onSubmit={save}>
        <h2 id="whoTitle">Who's using this page?</h2>
        <p className="hint">Pick your name so the team can see who saved each update. No password needed.</p>
        {roster.length ? (
          <select value={pick} onChange={e => setPick(e.target.value)} aria-label="Your name">
            <option value="">Choose your name</option>
            {roster.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        ) : (
          <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Your name" aria-label="Your name" />
        )}
        <div className="row-actions">
          <button className="primary" disabled={!value}>Save</button>
          {caps.name
            ? <button type="button" onClick={onClose}>Cancel</button>
            : <button type="button" onClick={() => { web.setJustViewing(true); onClose(); }}>I'm just viewing</button>}
        </div>
      </form>
      <div className="admin-box">
        <h3>Scrum admin</h3>
        {caps.canEdit ? (
          <div className="row-actions"><span>Admin mode is on in this browser.</span><button type="button" onClick={() => web.lock()}>Turn off</button></div>
        ) : (
          <>
            <p className="hint">Posting the scrum, deleting items and editing the roster need the admin passcode.</p>
            <AdminUnlock onDone={onClose} />
          </>
        )}
      </div>
    </dialog>
  );
}
