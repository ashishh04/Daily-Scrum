// Checks every write before it reaches the database. Anyone with the link may update
// an item's status, remarks and details; creating or deleting items, posting minutes and
// changing the roster need the admin passcode.
import { STATUSES } from "../src/lib.js";
import { ADMIN_CODES, ADMIN_MESSAGES } from "./auth.js";
import { HttpError } from "./http.js";

const ST = new Set([...STATUSES, ""]);
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const bad = msg => { throw new HttpError(400, "bad_request", msg); };
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);

function text(v, max, name, required = false) {
  if (v === undefined || v === null) { if (required) bad(`${name} is required.`); return; }
  if (typeof v !== "string") bad(`${name} must be text.`);
  if (required && !v.trim()) bad(`${name} can't be empty.`);
  if (v.length > max) bad(`${name} is longer than ${max} characters.`);
}
const person = (v, name) => text(v, 120, name);
const stamp = (v, name) => text(v, 40, name);
function status(v, name) {
  if (v === undefined || v === null) return;
  if (typeof v !== "string" || !ST.has(v)) bad(`${name} must be one of ${STATUSES.join(", ")}, or empty.`);
}
function list(v, max, name, each) {
  if (v === undefined || v === null) return;
  if (!Array.isArray(v)) bad(`${name} must be a list.`);
  if (v.length > max) bad(`${name} has more than ${max} entries.`);
  v.forEach((x, i) => each(x, `${name}[${i}]`));
}
function only(obj, allowed, name) {
  for (const k of Object.keys(obj)) if (!(k in allowed)) bad(`${name} has an unknown field "${k}".`);
}
function fields(obj, spec, name) {
  if (!isObj(obj)) bad(`${name} must be an object.`);
  only(obj, spec, name);
  for (const [k, check] of Object.entries(spec)) check(obj[k], k);
}

const HISTORY = {
  at: v => stamp(v, "history.at"), by: v => person(v, "history.by"),
  status: v => status(v, "history.status"), text: v => text(v, 8000, "history.text")
};
const ITEM = {
  date: v => { if (v !== undefined && (typeof v !== "string" || !DAY.test(v))) bad("date must look like 2026-12-02."); },
  seq: v => { if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 9999)) bad("seq must be a whole number from 1 to 9999."); },
  owner: v => text(v, 300, "owner"),
  product: v => text(v, 300, "product"),
  task: v => { if (v !== undefined) text(v, 4000, "task", true); },
  timeline: v => text(v, 300, "timeline"),
  status: v => status(v, "status"),
  remarks: v => text(v, 8000, "remarks"),
  history: v => list(v, 40, "history", (h, n) => fields(h, HISTORY, n)),
  source: v => text(v, 20, "source"),
  createdAt: v => stamp(v, "createdAt"),
  updatedAt: v => stamp(v, "updatedAt"),
  createdBy: v => person(v, "createdBy"),
  updatedBy: v => person(v, "updatedBy")
};
// What anyone with the link may change on an existing item.
const OPEN = new Set(["status", "owner", "product", "timeline", "task", "remarks", "history", "updatedAt", "updatedBy"]);

const MOM = {
  summary: v => text(v, 20000, "mom.summary"),
  attendees: v => list(v, 200, "mom.attendees", (x, n) => text(x, 120, n)),
  decisions: v => list(v, 300, "mom.decisions", (x, n) => text(x, 4000, n)),
  risks: v => list(v, 300, "mom.risks", (x, n) => text(x, 4000, n)),
  discussion: v => list(v, 300, "mom.discussion", (x, n) => fields(x, {
    topic: t => text(t, 300, `${n}.topic`), notes: t => text(t, 8000, `${n}.notes`)
  }, n))
};
const MEETING = {
  date: v => ITEM.date(v),
  mom: v => fields(v, MOM, "mom"),
  postedBy: v => person(v, "postedBy"),
  postedAt: v => stamp(v, "postedAt")
};
const TEAM = { members: v => list(v, 300, "members", (x, n) => text(x, 80, n, true)) };

// Returns { op, collection, id, data } or throws HttpError.
export function checkWrite(body, admin) {
  if (!isObj(body)) bad("Expected a JSON object.");
  const { op, path, data } = body;
  if (!["set", "update", "delete"].includes(op)) bad("op must be set, update or delete.");
  if (typeof path !== "string") bad("path is required.");
  const parts = path.split("/");
  if (parts.length !== 2 || !ID.test(parts[1])) bad("path must look like items/2026-12-02-01.");
  const [collection, id] = parts;
  const needAdmin = () => { if (admin !== "ok") throw new HttpError(admin === "disabled" ? 403 : 401, ADMIN_CODES[admin], ADMIN_MESSAGES[admin]); };

  if (collection === "items") {
    if (op === "delete") { needAdmin(); return { op, collection, id }; }
    if (op === "set") {
      needAdmin();
      fields(data, ITEM, "data");
      if (data.date === undefined || data.seq === undefined || data.task === undefined) bad("A new item needs date, seq and task.");
      return { op, collection, id, data };
    }
    if (!isObj(data) || !Object.keys(data).length) bad("data must list the fields to change.");
    if (Object.keys(data).some(k => !OPEN.has(k))) needAdmin();
    fields(data, ITEM, "data");
    return { op, collection, id, data };
  }
  if (collection === "meetings") {
    needAdmin();
    if (!DAY.test(id)) bad("Minutes are stored by date, like meetings/2026-12-02.");
    if (op === "delete") return { op, collection, id };
    if (op !== "set") bad("Minutes are replaced as a whole; use set.");
    fields(data, MEETING, "data");
    return { op, collection, id, data };
  }
  if (collection === "config" && id === "team") {
    needAdmin();
    if (op !== "set") bad("The roster is replaced as a whole; use set.");
    fields(data, TEAM, "data");
    return { op, collection, id, data };
  }
  bad(`Unknown record type "${collection}".`);
  return null;
}
