export const STATUSES = ["Completed", "In Progress", "To Be Performed", "Delayed", "Blocked", "On Hold"];
export const ALL_ST = [...STATUSES, ""];
export const COLORS = {
  "Completed": "var(--ok)", "In Progress": "var(--prog)", "To Be Performed": "var(--todo)",
  "Delayed": "var(--late)", "Blocked": "var(--block)", "On Hold": "var(--hold)", "": "var(--miss)"
};
export const VIEWS = [["day", "Day view"], ["tracker", "All items"], ["summary", "Summary"], ["mine", "My items"]];

export const isStatus = s => STATUSES.includes(s);
export const stClass = s => "s-" + (isStatus(s) ? s.replace(/\s+/g, "") : "Missing");
export const stLabel = s => isStatus(s) ? s : "Status missing";
const pad = n => String(n).padStart(2, "0");
export const ymd = t => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
export const todayStr = () => ymd(new Date());
export const daysAgo = n => { const t = new Date(); t.setDate(t.getDate() - n); return ymd(t); };
export const shiftDate = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const fmtDate = d => d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "";
export const fmtTime = iso => { const t = new Date(iso); return isNaN(t) ? "" : t.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
export function ago(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return fmtTime(iso);
}
export const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const str = v => typeof v === "string" ? v.trim() : (v == null ? "" : String(v).trim());
export const arr = v => Array.isArray(v) ? v : [];
export const bySeq = (a, b) => (a.seq || 0) - (b.seq || 0);
export const byDateDesc = (a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : bySeq(a, b);

const reCache = new Map();
export function ownersOf(text, roster) {
  const t = String(text || "").toLowerCase(), out = [];
  for (const n of roster) {
    let re = reCache.get(n);
    if (!re) { re = new RegExp("(^|[^a-z])" + n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^a-z])"); reCache.set(n, re); }
    if (re.test(t)) out.push(n);
  }
  if (/(^|[^a-z])all([^a-z]|$)/.test(t)) out.push("All");
  return out;
}

export function countBy(items) {
  const c = {}; ALL_ST.forEach(s => { c[s] = 0; });
  items.forEach(i => { c[isStatus(i.status) ? i.status : ""]++; });
  return c;
}

export function matches(it, f, roster) {
  if (f.owner && !ownersOf(it.owner, roster).includes(f.owner)) return false;
  if (f.status && (f.status === "_missing" ? isStatus(it.status) : it.status !== f.status)) return false;
  if (f.product && it.product !== f.product) return false;
  if (f.q) {
    const hay = [it.owner, it.product, it.task, it.remarks, it.timeline].join(" ").toLowerCase();
    if (!hay.includes(f.q.toLowerCase())) return false;
  }
  return true;
}

export function groupByDate(items, prefix = "") {
  const g = [];
  for (const it of items) {
    if (!g.length || g[g.length - 1].date !== it.date) g.push({ date: it.date, items: [] });
    g[g.length - 1].items.push(it);
  }
  return g.map(x => ({ ...x, title: `${prefix}${fmtDate(x.date)}, ${plural(x.items.length, "item")}` }));
}

export function promptFor(text, date, items, roster) {
  const open = items.filter(i => i.date < date && i.date >= shiftDate(date, -21) && i.status !== "Completed")
    .sort(byDateDesc).slice(0, 150)
    .map(i => [i.id, i.owner, i.product, i.task, i.status || "no status", (i.remarks || "").slice(0, 160)].join(" | ")).join("\n");
  const products = [...new Set(items.map(i => i.product).filter(Boolean))].slice(0, 80).join("; ");
  return `You are the scrum secretary for a technology delivery team. Below is the text of a morning scrum. It is either the minutes and action points someone already wrote (often with an AI tool), or a raw call transcript.

Return ONLY one compact JSON object, no other text, in exactly this shape:
{"actionItems":[{"owner":"Name / Name","product":"product or area","task":"the action point","timeline":"as stated","status":"","remarks":""}],
"mom":{"summary":"what the meeting covered and the overall state of delivery","attendees":["Name"],"discussion":[{"topic":"product or theme","notes":"what was said"}],"decisions":["decision"],"risks":["blocker, risk or escalation and who it affects"]},
"updates":[{"id":"id of an open item listed below","status":"one of the allowed statuses","remark":"Name: what they reported"}]}

Rules:
1. Allowed statuses: ${STATUSES.join(", ")}.
2. Owners: use these roster spellings when the person is on it: ${roster.join(", ") || "(no roster)"}. Join several owners with " / ". Use "All team members" for team-wide asks and "Unassigned" when nobody was named. Map nicknames, honorifics such as "Sir", and transcription misspellings to the roster name; keep anyone else as written.
3. Products: reuse one of these existing names when it fits: ${products || "(none yet)"}. Otherwise use the product or area the point names, or "General".
4. actionItems are today's action points, one per distinct task, in the order they appear. The team re-lists ongoing work every day, so include work carried over or restated for today, not only brand-new tasks.
5. If the text already lists action points, copy every listed point exactly once. Do not merge, split, skip or reword them beyond fixing obvious typos: keep each point's task and timeline wording, and normalise only the owner names (rule 2). If the text is a transcript, write each task as one clear imperative sentence.
6. timeline: copy what was said ("Today", "27th November", "End of this week", "Ongoing"), or "" if nothing was said. Never invent dates.
7. status and remarks on an action point: fill them only when the text states them for that point, mapping the status to the allowed list. Otherwise leave both "".
8. mom: if the text already has minutes, keep their points and wording, sorted into summary, discussion (one entry per product or topic), decisions and risks, without dropping any. For a transcript, write a 3-5 sentence summary and 1-3 sentences of notes per topic. attendees: only people the text names as present.
9. updates: progress reported on the open items listed below, one entry per item someone actually reported on, with the status the report implies. remark is 1-2 factual sentences naming who said it, for example "Sam: shared the inventory with the vendor; timelines due Friday." A point that is only listed again for today is not progress. Leave out items nobody reported on.
10. Stay faithful to the text. Do not invent attendees, facts or numbers.

Meeting date: ${date}

Open items from earlier meetings (id | owner | product | task | status | last update):
${open || "(none)"}

Meeting text:
"""
${text}
"""`;
}

export function normalizeDraft(res, date, items) {
  const mom = res && typeof res.mom === "object" && res.mom ? res.mom : {};
  const known = new Set(items.map(i => i.id)), seen = new Map();
  arr(res && res.updates).forEach(u => {
    const id = str(u && u.id);
    if (known.has(id)) seen.set(id, { id, status: isStatus(str(u.status)) ? str(u.status) : "", remark: str(u.remark), apply: true });
  });
  return {
    date, source: "ai",
    mom: {
      summary: str(mom.summary),
      attendees: arr(mom.attendees).map(str).filter(Boolean).join(", "),
      decisions: arr(mom.decisions).map(str).filter(Boolean).join("\n"),
      risks: arr(mom.risks).map(str).filter(Boolean).join("\n"),
      discussion: arr(mom.discussion).map(d => [str(d && d.topic), str(d && d.notes)].filter(Boolean).join(": ")).filter(Boolean).join("\n")
    },
    items: arr(res && res.actionItems).filter(a => a && typeof a === "object").map(a => ({
      owner: str(a.owner) || "Unassigned", product: str(a.product), task: str(a.task), timeline: str(a.timeline),
      status: isStatus(str(a.status)) ? str(a.status) : "", remarks: str(a.remarks)
    })).filter(a => a.task),
    updates: [...seen.values()]
  };
}

/* A reply cut off by the length limit is not valid JSON. Keep everything up to
   the last complete value and close the open brackets, so a long action-point
   list still yields a draft. Returns null when nothing usable survives. */
export function salvageJson(text) {
  const s = String(text || "");
  const start = s.indexOf("{");
  if (start < 0) return null;
  const stack = [], safe = [];
  let inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") stack.push(c === "{" ? "}" : "]");
    else if (c === "}" || c === "]") {
      stack.pop();
      if (!stack.length) { try { return JSON.parse(s.slice(start, i + 1)); } catch { break; } }
      safe.push([i + 1, stack.join("")]);
    } else if (c === ",") safe.push([i, stack.join("")]);
  }
  for (let k = safe.length - 1; k >= 0 && k >= safe.length - 40; k--) {
    const [end, open] = safe[k];
    try { return JSON.parse(s.slice(start, end) + [...open].reverse().join("")); } catch { /* try an earlier cut */ }
  }
  return null;
}

export function momFromDraft(m) {
  const lines = s => String(s || "").split("\n").map(x => x.trim()).filter(Boolean);
  return {
    summary: str(m.summary),
    attendees: String(m.attendees || "").split(",").map(x => x.trim()).filter(Boolean),
    decisions: lines(m.decisions),
    risks: lines(m.risks),
    discussion: lines(m.discussion).map(l => { const k = l.indexOf(": "); return k > 0 ? { topic: l.slice(0, k), notes: l.slice(k + 2) } : { topic: "", notes: l }; })
  };
}

let xlsxPromise = null;
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxPromise) xlsxPromise = new Promise(res => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload = () => res(window.XLSX || null);
    s.onerror = () => { xlsxPromise = null; res(null); };
    document.head.appendChild(s);
    setTimeout(() => res(window.XLSX || null), 15000);
  });
  return xlsxPromise;
}

export async function exportWorkbook(downloads, rows, meetings, name) {
  if (!downloads) return "Downloads aren't available in this view.";
  const aoa = [["Date", "#", "Owner", "Product", "Action Item / Task", "Timeline", "Status", "Remarks / Update"],
    ...rows.map(i => [i.date, i.seq, i.owner, i.product, i.task, i.timeline, i.status || "", i.remarks || ""])];
  const XLSX = await loadXlsx();
  let data, filename;
  if (XLSX) {
    const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [12, 4, 26, 24, 60, 20, 16, 60].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, "Tracker");
    const moms = Object.keys(meetings).sort().reverse().filter(d => meetings[d] && meetings[d].mom).map(d => {
      const m = meetings[d].mom;
      return [d, m.summary || "", arr(m.decisions).join("\n"), arr(m.risks).join("\n"), arr(m.discussion).map(x => (x.topic ? x.topic + ": " : "") + x.notes).join("\n")];
    });
    if (moms.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Date", "Summary", "Decisions", "Risks / blockers", "Discussion"], ...moms]), "MOM");
    data = new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })]);
    filename = name + ".xlsx";
  } else {
    data = aoa.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    filename = name + ".csv";
  }
  try { await downloads.save({ filename, data }); return ""; }
  catch (e) { return e && e.code === "declined" ? "" : `Couldn't save the file (${e && e.code}).`; }
}
