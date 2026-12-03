// POST /api/draft { prompt }  (admin passcode required)
// Streams Claude's draft back as newline-delimited JSON:
//   {"t":"delta","text":"..."}  while Claude writes
//   {"t":"ping"}                 every few seconds while it thinks
//   {"t":"done","stop_reason":"end_turn","text":"<the full JSON reply>"}
//   {"t":"error","code":"rate_limited","message":"..."}
import Anthropic from "@anthropic-ai/sdk";
import { ADMIN_CODES, ADMIN_MESSAGES, adminState } from "../server/auth.js";
import { DRAFT_SCHEMA } from "../server/draft-schema.js";
import { env } from "../server/env.js";
import { HttpError, fail, readJson } from "../server/http.js";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MAX_PROMPT = 300000;

function errorCode(e) {
  if (e instanceof Anthropic.APIUserAbortError) return "cancelled";
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "llm_bad_key";
  if (e instanceof Anthropic.RateLimitError) return "rate_limited";
  if (e instanceof Anthropic.BadRequestError) return "llm_bad_request";
  if (e instanceof Anthropic.OverloadedError) return "overloaded";
  if (e instanceof Anthropic.APIConnectionError) return "unavailable";
  if (e instanceof Anthropic.APIError) return "unavailable";
  return "unavailable";
}

export async function POST(request) {
  let prompt;
  try {
    const gate = adminState(request);
    if (gate !== "ok") throw new HttpError(gate === "disabled" ? 403 : 401, ADMIN_CODES[gate], ADMIN_MESSAGES[gate]);
    if (!env("ANTHROPIC_API_KEY")) throw new HttpError(503, "llm_not_configured", "Set ANTHROPIC_API_KEY in Vercel, then redeploy.");
    const body = await readJson(request, MAX_PROMPT + 2000);
    prompt = body && typeof body.prompt === "string" ? body.prompt : "";
    if (prompt.trim().length < 20) throw new HttpError(400, "bad_request", "The prompt is empty.");
    if (prompt.length > MAX_PROMPT) throw new HttpError(413, "prompt_too_large", "The text is too long for one pass.");
  } catch (e) {
    return fail(e instanceof HttpError ? e : new HttpError(500, "unavailable", "Something went wrong."));
  }

  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), maxRetries: 2 });
  const model = env("ANTHROPIC_MODEL") || "claude-opus-5-5";
  const effort = EFFORTS.includes(env("ANTHROPIC_EFFORT")) ? env("ANTHROPIC_EFFORT") : "medium";
  // Server-side refusal fallbacks: if a safety classifier wrongly declines a scrum, the API
  // re-runs it on Anthropic's recommended fallback model. ANTHROPIC_FALLBACKS=off disables it.
  const fallbacks = env("ANTHROPIC_FALLBACKS") !== "off";
  const enc = new TextEncoder();
  let stream = null, closed = false, ping = null;

  const body = new ReadableStream({
    async start(controller) {
      const send = obj => { if (!closed) { try { controller.enqueue(enc.encode(JSON.stringify(obj) + "\n")); } catch { closed = true; } } };
      ping = setInterval(() => send({ t: "ping" }), 8000);
      try {
        stream = client.beta.messages.stream({
          model,
          max_tokens: 64000,
          ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
          output_config: { effort, format: { type: "json_schema", schema: DRAFT_SCHEMA } },
          messages: [{ role: "user", content: prompt }]
        });
        stream.on("text", delta => send({ t: "delta", text: delta }));
        const msg = await stream.finalMessage();
        // After a fallback the reply is the last text block, so send it whole.
        const texts = msg.content.filter(b => b.type === "text");
        const text = texts.length ? texts[texts.length - 1].text : "";
        send({ t: "done", stop_reason: msg.stop_reason, model: msg.model, text });
      } catch (e) {
        const code = errorCode(e);
        if (code !== "cancelled") console.error("draft failed", code, e && e.status, e && e.message);
        send({ t: "error", code, message: code === "llm_bad_request" ? String((e && e.message) || "").slice(0, 400) : "" });
      } finally {
        clearInterval(ping);
        if (!closed) { closed = true; try { controller.close(); } catch { /* already closed */ } }
      }
    },
    cancel() {
      closed = true;
      clearInterval(ping);
      if (stream) stream.abort();
    }
  });

  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" }
  });
}
