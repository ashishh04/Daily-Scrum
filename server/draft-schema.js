// The JSON shape Claude must return for a scrum draft (structured outputs). Same shape the
// prompt in src/lib.js describes; action points come first so a cut-off reply keeps them.
import { STATUSES } from "../src/lib.js";

const S = { type: "string" };
const STATUS = { type: "string", enum: [...STATUSES, ""] };
const obj = properties => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

export const DRAFT_SCHEMA = obj({
  actionItems: { type: "array", items: obj({ owner: S, product: S, task: S, timeline: S, status: STATUS, remarks: S }) },
  mom: obj({
    summary: S,
    attendees: { type: "array", items: S },
    discussion: { type: "array", items: obj({ topic: S, notes: S }) },
    decisions: { type: "array", items: S },
    risks: { type: "array", items: S }
  }),
  updates: { type: "array", items: obj({ id: S, status: STATUS, remark: S }) }
});
