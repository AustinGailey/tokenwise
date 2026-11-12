#!/usr/bin/env node
/**
 * Local stand-in for everything the proxy talks to, so the quick start runs
 * with no accounts and no API keys. One zero-dependency Node server:
 *
 *   POST /v1/chat/completions  fake OpenAI   (JSON and SSE, automatic prompt caching)
 *   POST /v1/messages          fake Anthropic (JSON and SSE, cache_control caching)
 *   POST /api/ingest           ledger sink   (what apps/web does with Supabase)
 *   POST /v1/traces            OTLP/HTTP JSON trace sink (what a collector does)
 *   GET  /_demo/state          everything received so far, for scripts/demo.mjs
 *
 * Token counts are synthetic: ceil(characters / 4). The caching behaviour
 * imitates the providers' documented rules closely enough to exercise the
 * proxy's accounting; it is not a billing simulator.
 */
import http from "node:http";
import { createHash } from "node:crypto";

const PORT = Number(process.env.MOCK_PORT ?? 8788);
const INGEST_SECRET = process.env.INGEST_SECRET ?? "local-ingest-secret";
const QUIET = process.env.MOCK_QUIET === "1";

const state = { ledger: [], spans: [], upstreamCalls: 0 };
const seenPrefixes = new Set();

const tokens = (x) => Math.ceil((typeof x === "string" ? x : JSON.stringify(x ?? "")).length / 4);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const log = (...a) => QUIET || console.log(...a);

function openaiUsage(body) {
  const msgs = body.messages ?? [];
  const prompt = msgs.reduce((n, m) => n + tokens(m.content), 0);
  // OpenAI caches automatically once a prompt is >= 1024 tokens and its prefix repeats.
  const first = msgs[0]?.content ?? "";
  const prefixTokens = tokens(first);
  let cached = 0;
  if (prompt >= 1024 && prefixTokens >= 1024) {
    const key = "openai:" + sha(JSON.stringify(first));
    if (seenPrefixes.has(key)) cached = prefixTokens;
    seenPrefixes.add(key);
  }
  return {
    prompt_tokens: prompt,
    completion_tokens: 40,
    total_tokens: prompt + 40,
    prompt_tokens_details: { cached_tokens: cached },
  };
}

function anthropicUsage(body) {
  // Tokens up to and including the last cache_control breakpoint form the cacheable prefix.
  const system = Array.isArray(body.system) ? body.system : body.system ? [{ type: "text", text: body.system }] : [];
  const tools = body.tools ?? [];
  const marked = [...tools, ...system].some((b) => b.cache_control);
  const prefixTokens = tokens(tools) * (tools.length ? 1 : 0) + system.reduce((n, b) => n + tokens(b.text), 0);
  const rest = (body.messages ?? []).reduce((n, m) => n + tokens(m.content), 0);
  let read = 0;
  let write = 0;
  let input = rest;
  if (marked && prefixTokens >= 1024) {
    const key = "anthropic:" + sha(JSON.stringify([tools, system.map((b) => b.text)]));
    if (seenPrefixes.has(key)) read = prefixTokens;
    else write = prefixTokens;
    seenPrefixes.add(key);
  } else {
    input += prefixTokens;
  }
  return {
    input_tokens: input,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: write,
    output_tokens: 40,
  };
}

function sse(res, frames) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const f of frames) res.write(f);
  res.end();
}

const REPLY = "This is a canned reply from the Tokenwise mock upstream.";

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  let body = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    /* leave null */
  }
  const send = (status, obj) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const path = new URL(req.url, "http://x").pathname;

  if (req.method === "GET" && path === "/_demo/state") return send(200, state);
  if (req.method === "GET" && path === "/health") return send(200, { ok: true });
  if (req.method !== "POST" || !body) return send(404, { error: "not found" });

  if (path === "/api/ingest") {
    if (req.headers["x-ingest-secret"] !== INGEST_SECRET) return send(401, { error: "unauthorized" });
    state.ledger.push(body);
    log(
      `[ledger] ${body.provider} ${body.model} paid=$${body.paidUsd} would_have_paid=$${body.wouldHavePaidUsd} saved=$${body.savedUsd} levers=${JSON.stringify(body.levers)}`,
    );
    return send(200, { ok: true });
  }

  if (path === "/v1/traces") {
    for (const rs of body.resourceSpans ?? []) {
      const service = rs.resource?.attributes?.find((a) => a.key === "service.name")?.value?.stringValue;
      for (const ss of rs.scopeSpans ?? []) {
        for (const span of ss.spans ?? []) {
          const attributes = {};
          for (const { key, value } of span.attributes ?? []) {
            attributes[key] =
              value.stringValue ??
              value.boolValue ??
              value.doubleValue ??
              (value.intValue != null ? Number(value.intValue) : undefined) ??
              value.arrayValue?.values?.map((v) => v.stringValue);
          }
          state.spans.push({ service, name: span.name, traceId: span.traceId, spanId: span.spanId, attributes });
          log(`[otlp]   ${service} "${span.name}" trace=${span.traceId} ${JSON.stringify(attributes)}`);
        }
      }
    }
    return send(200, {});
  }

  if (path === "/v1/chat/completions") {
    state.upstreamCalls++;
    if (!String(req.headers.authorization ?? "").startsWith("Bearer ")) return send(401, { error: { message: "missing key" } });
    const usage = openaiUsage(body);
    const model = body.model ?? "gpt-4o-mini";
    if (body.stream) {
      const chunk = (delta, extra = {}) =>
        `data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", model, choices: [{ index: 0, delta }], ...extra })}\n\n`;
      const frames = REPLY.split(" ").map((w, i) => chunk({ content: (i ? " " : "") + w }));
      if (body.stream_options?.include_usage) {
        frames.push(`data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", model, choices: [], usage })}\n\n`);
      }
      frames.push("data: [DONE]\n\n");
      return sse(res, frames);
    }
    return send(200, {
      id: "chatcmpl-mock",
      object: "chat.completion",
      model,
      choices: [{ index: 0, message: { role: "assistant", content: REPLY }, finish_reason: "stop" }],
      usage,
    });
  }

  if (path === "/v1/messages") {
    state.upstreamCalls++;
    if (!req.headers["x-api-key"]) return send(401, { error: { message: "missing key" } });
    const usage = anthropicUsage(body);
    const model = body.model ?? "claude-sonnet-4-6";
    if (body.stream) {
      const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      return sse(res, [
        ev("message_start", { message: { id: "msg_mock", role: "assistant", model, content: [], usage: { ...usage, output_tokens: 1 } } }),
        ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
        ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: REPLY } }),
        ev("content_block_stop", { index: 0 }),
        ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: usage.output_tokens } }),
        ev("message_stop", {}),
      ]);
    }
    return send(200, {
      id: "msg_mock",
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text: REPLY }],
      stop_reason: "end_turn",
      usage,
    });
  }

  return send(404, { error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock upstream listening on http://127.0.0.1:${PORT}`);
  console.log("  fake OpenAI + Anthropic, ledger sink at /api/ingest, OTLP trace sink at /v1/traces");
});
