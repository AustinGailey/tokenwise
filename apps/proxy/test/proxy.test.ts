import { test } from "node:test";
import assert from "node:assert/strict";
import app from "../src/index.ts";
import { encrypt, sha256Hex } from "../src/auth.ts";
import { parseOtlpHeaders, parseTraceparent, tracesEndpoint } from "../src/otel.ts";
import { providerBase } from "../src/providers.ts";
import type { Env } from "../src/env.ts";

/**
 * End-to-end tests of the Worker's fetch handler in plain Node: in-memory KV,
 * a stubbed global fetch standing in for the provider, the ledger ingest
 * endpoint and the OTLP collector.
 */

const KEY = "twk_test";
const SECRET = "test-encryption-secret";

function memoryKV() {
  const m = new Map<string, string>();
  return {
    map: m,
    async get(k: string, type?: string) {
      const v = m.get(k);
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k: string, v: string) {
      m.set(k, v);
    },
  };
}

interface Harness {
  env: Env;
  ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void };
  settle(): Promise<void>;
  upstreamCalls: { url: string; body: any; headers: Headers }[];
  ledger: any[];
  spans: any[];
  otlpHeaders: Headers[];
}

async function harness(
  upstream: (url: string, body: any) => Response,
  overrides: Partial<Env> = {},
  config: Record<string, unknown> = {},
): Promise<Harness> {
  const configKV = memoryKV();
  const cacheKV = memoryKV();
  await configKV.put(
    `key:${await sha256Hex(KEY)}`,
    JSON.stringify({
      apiKeyId: "key-1",
      config: {
        projectId: "proj-1",
        l1Enabled: true,
        l1TtlSeconds: 3600,
        promptCacheEnabled: true,
        providerKeys: {
          openai: await encrypt("upstream-openai", SECRET),
          anthropic: await encrypt("upstream-anthropic", SECRET),
        },
        ...config,
      },
    }),
  );

  const pending: Promise<unknown>[] = [];
  const h: Harness = {
    env: {
      CONFIG_KV: configKV as unknown as KVNamespace,
      CACHE_KV: cacheKV as unknown as KVNamespace,
      INGEST_URL: "http://ingest.test/api/ingest",
      INGEST_SECRET: "ingest-secret",
      KEY_ENCRYPTION_SECRET: SECRET,
      OPENAI_BASE_URL: "http://upstream.test",
      ANTHROPIC_BASE_URL: "http://upstream.test",
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel.test",
      OTEL_EXPORTER_OTLP_HEADERS: "x-honeycomb-team=abc123",
      ...overrides,
    },
    ctx: { waitUntil: (p) => void pending.push(p), passThroughOnException() {} },
    async settle() {
      while (pending.length) await pending.shift();
    },
    upstreamCalls: [],
    ledger: [],
    spans: [],
    otlpHeaders: [],
  };

  globalThis.fetch = (async (input: any, init?: any) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const text = await req.text();
    const body = text ? JSON.parse(text) : null;
    if (req.url.startsWith("http://ingest.test")) {
      assert.equal(req.headers.get("x-ingest-secret"), "ingest-secret");
      h.ledger.push(body);
      return new Response('{"ok":true}');
    }
    if (req.url.startsWith("http://otel.test")) {
      assert.equal(new URL(req.url).pathname, "/v1/traces");
      h.otlpHeaders.push(req.headers);
      h.spans.push(...body.resourceSpans[0].scopeSpans[0].spans);
      return new Response("{}");
    }
    h.upstreamCalls.push({ url: req.url, body, headers: req.headers });
    return upstream(req.url, body);
  }) as typeof fetch;
  return h;
}

function call(h: Harness, path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.fetch(
    new Request("http://proxy.test" + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, ...headers },
      body: JSON.stringify(body),
    }),
    h.env,
    h.ctx as unknown as ExecutionContext,
  );
}

/** Flatten OTLP attributes into a plain object. */
function attrs(span: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const { key, value } of span.attributes) {
    out[key] =
      value.stringValue ??
      value.boolValue ??
      value.doubleValue ??
      (value.intValue != null ? Number(value.intValue) : undefined) ??
      value.arrayValue?.values.map((v: any) => v.stringValue);
  }
  return out;
}

const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

const anthropicCachedRead = () =>
  json({
    model: "claude-sonnet-4-6",
    content: [{ type: "text", text: "ok" }],
    usage: {
      input_tokens: 1000,
      cache_read_input_tokens: 9000,
      cache_creation_input_tokens: 0,
      output_tokens: 500,
    },
  });

test("anthropic: injects cache_control, ledgers the saving, exports a span", async () => {
  const h = await harness(anthropicCachedRead);
  const res = await call(h, "/v1/messages", {
    model: "claude-sonnet-4-6",
    system: "You are a support agent.",
    temperature: 1,
    messages: [{ role: "user", content: "hi" }],
  });
  await h.settle();

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-tokenwise-saved-usd"), "0.0243");

  const sent = h.upstreamCalls[0]!;
  assert.equal(sent.url, "http://upstream.test/v1/messages");
  assert.equal(sent.headers.get("x-api-key"), "upstream-anthropic");
  assert.deepEqual(sent.body.system[0].cache_control, { type: "ephemeral" });

  assert.equal(h.ledger.length, 1);
  assert.equal(h.ledger[0].paidUsd, 0.0132);
  assert.equal(h.ledger[0].wouldHavePaidUsd, 0.0375);
  assert.equal(h.ledger[0].savedUsd, 0.0243);
  assert.deepEqual(h.ledger[0].levers, ["prompt_cache_read"]);

  assert.equal(h.spans.length, 1);
  assert.equal(h.spans[0].name, "POST /v1/messages");
  assert.match(h.spans[0].traceId, /^[0-9a-f]{32}$/);
  assert.match(h.spans[0].spanId, /^[0-9a-f]{16}$/);
  assert.equal(h.otlpHeaders[0]!.get("x-honeycomb-team"), "abc123");
  const a = attrs(h.spans[0]);
  assert.equal(a["gen_ai.system"], "anthropic");
  assert.equal(a["gen_ai.request.model"], "claude-sonnet-4-6");
  assert.equal(a["gen_ai.response.model"], "claude-sonnet-4-6");
  assert.equal(a["gen_ai.usage.input_tokens"], 10000);
  assert.equal(a["gen_ai.usage.output_tokens"], 500);
  assert.equal(a["tokenwise.usage.cached_input_tokens"], 9000);
  assert.equal(a["tokenwise.cache.hit"], true);
  assert.equal(a["tokenwise.cache.l1"], "off"); // temperature > 0: not L1-eligible
  assert.equal(a["tokenwise.cost.paid_usd"], 0.0132);
  assert.equal(a["tokenwise.cost.would_have_paid_usd"], 0.0375);
  assert.equal(a["tokenwise.cost.saved_usd"], 0.0243);
  assert.deepEqual(a["tokenwise.levers"], ["prompt_cache_read"]);
  assert.equal(a["http.response.status_code"], 200);
});

test("openai: L1 miss then hit; the hit makes no upstream call and saves 100%", async () => {
  const h = await harness(() =>
    json({
      model: "gpt-4o-mini",
      choices: [{ message: { role: "assistant", content: "4" } }],
      usage: { prompt_tokens: 2000, completion_tokens: 100 },
    }),
  );
  const body = { model: "gpt-4o-mini", temperature: 0, messages: [{ role: "user", content: "2+2" }] };

  const miss = await call(h, "/v1/chat/completions", body);
  await h.settle();
  assert.equal(miss.headers.get("x-tokenwise-cache"), "miss");
  assert.equal(miss.headers.get("x-tokenwise-saved-usd"), "0");

  const hit = await call(h, "/v1/chat/completions", body);
  await h.settle();
  assert.equal(hit.headers.get("x-tokenwise-cache"), "hit");
  assert.equal(h.upstreamCalls.length, 1);
  assert.deepEqual(await hit.json(), await miss.json());

  // 2000/1M*0.15 + 100/1M*0.6 = 0.0003 + 0.00006
  assert.equal(h.ledger[1].paidUsd, 0);
  assert.equal(h.ledger[1].savedUsd, 0.00036);
  assert.deepEqual(h.ledger[1].levers, ["l1_cache_hit"]);

  const [a0, a1] = h.spans.map(attrs);
  assert.equal(a0!["tokenwise.cache.l1"], "miss");
  assert.equal(a0!["tokenwise.cache.hit"], false);
  assert.equal(a0!["tokenwise.cost.paid_usd"], 0.00036);
  assert.equal(a1!["tokenwise.cache.l1"], "hit");
  assert.equal(a1!["tokenwise.cache.hit"], true);
  assert.equal(a1!["tokenwise.cost.paid_usd"], 0);
  assert.equal(a1!["tokenwise.cost.saved_usd"], 0.00036);
});

test("openai stream: usage is injected, accounted, and stripped from the client stream", async () => {
  const frames = [
    'data: {"model":"gpt-4o","choices":[{"delta":{"content":"hel"}}]}\n\n',
    'data: {"model":"gpt-4o","choices":[{"delta":{"content":"lo"}}]}\n\n',
    'data: {"model":"gpt-4o","choices":[],"usage":{"prompt_tokens":4000,"completion_tokens":200,"prompt_tokens_details":{"cached_tokens":3000}}}\n\n',
    "data: [DONE]\n\n",
  ];
  const h = await harness(
    () => new Response(frames.join(""), { headers: { "content-type": "text/event-stream" } }),
  );
  const res = await call(h, "/v1/chat/completions", {
    model: "gpt-4o",
    stream: true,
    messages: [{ role: "user", content: "hi" }],
  });
  const text = await res.text();
  await h.settle();

  assert.equal(h.upstreamCalls[0]!.body.stream_options.include_usage, true);
  assert.ok(text.includes('"content":"hel"'));
  assert.ok(!text.includes('"usage"'), "usage-only frame must not reach the client");
  assert.ok(text.includes("[DONE]"));

  // paid: 1000/1M*2.5 + 3000/1M*1.25 + 200/1M*10 = 0.0025 + 0.00375 + 0.002
  // would have paid: 4000/1M*2.5 + 0.002
  assert.equal(h.ledger[0].paidUsd, 0.00825);
  assert.equal(h.ledger[0].wouldHavePaidUsd, 0.012);
  assert.equal(h.ledger[0].savedUsd, 0.00375);
  const a = attrs(h.spans[0]);
  assert.equal(a["tokenwise.stream"], true);
  assert.equal(a["gen_ai.usage.input_tokens"], 4000);
  assert.equal(a["tokenwise.cost.saved_usd"], 0.00375);
});

test("upstream error: passed through verbatim, no ledger event, span records the status", async () => {
  const h = await harness(() => json({ error: { message: "rate limited" } }, 429));
  const res = await call(h, "/v1/chat/completions", {
    model: "gpt-4o",
    temperature: 0.7,
    messages: [{ role: "user", content: "hi" }],
  });
  await h.settle();
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: { message: "rate limited" } });
  assert.equal(h.ledger.length, 0);
  const a = attrs(h.spans[0]);
  assert.equal(a["http.response.status_code"], 429);
  assert.equal(a["tokenwise.passthrough"], true);
  assert.equal(a["tokenwise.cost.paid_usd"], undefined);
});

test("missing or unknown twk_ key is rejected with 401", async () => {
  const h = await harness(anthropicCachedRead);
  const res = await call(h, "/v1/messages", { model: "x" }, { authorization: "Bearer twk_nope" });
  assert.equal(res.status, 401);
  assert.equal(h.upstreamCalls.length, 0);
});

test("tracing is off without an endpoint, and a dead collector never fails a request", async () => {
  const off = await harness(anthropicCachedRead, { OTEL_EXPORTER_OTLP_ENDPOINT: undefined });
  const r1 = await call(off, "/v1/messages", { model: "claude-sonnet-4-6", temperature: 1, messages: [] });
  await off.settle();
  assert.equal(r1.status, 200);
  assert.equal(off.spans.length, 0);
  assert.equal(off.ledger.length, 1);

  const dead = await harness(anthropicCachedRead, { OTEL_EXPORTER_OTLP_ENDPOINT: "http://dead.test" });
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("http://dead.test")) throw new Error("connection refused");
    return inner(input, init);
  }) as typeof fetch;
  const r2 = await call(dead, "/v1/messages", { model: "claude-sonnet-4-6", temperature: 1, messages: [] });
  await dead.settle();
  assert.equal(r2.status, 200);
  assert.equal(dead.ledger.length, 1);
});

test("incoming W3C traceparent is continued", async () => {
  const h = await harness(anthropicCachedRead);
  const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  await call(
    h,
    "/v1/messages",
    { model: "claude-sonnet-4-6", temperature: 1, messages: [] },
    { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
  );
  await h.settle();
  assert.equal(h.spans[0].traceId, traceId);
  assert.equal(h.spans[0].parentSpanId, "00f067aa0ba902b7");
});

test("otel config parsing", () => {
  assert.deepEqual(parseOtlpHeaders("x-honeycomb-team=abc, x-other=a%20b"), {
    "x-honeycomb-team": "abc",
    "x-other": "a b",
  });
  assert.deepEqual(parseOtlpHeaders(undefined), {});
  assert.equal(parseTraceparent("garbage"), null);
  assert.equal(parseTraceparent(`00-${"0".repeat(32)}-00f067aa0ba902b7-01`), null);
  const e = {} as Env;
  assert.equal(tracesEndpoint(e), null);
  assert.equal(
    tracesEndpoint({ ...e, OTEL_EXPORTER_OTLP_ENDPOINT: "https://api.honeycomb.io/" }),
    "https://api.honeycomb.io/v1/traces",
  );
  assert.equal(
    tracesEndpoint({
      ...e,
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://a.test",
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://b.test/custom",
    }),
    "https://b.test/custom",
  );
});

test("provider base URL falls back to the real API", () => {
  assert.equal(providerBase("openai", {}), "https://api.openai.com");
  assert.equal(providerBase("anthropic", {}), "https://api.anthropic.com");
  assert.equal(providerBase("openai", { OPENAI_BASE_URL: "http://127.0.0.1:8788/" }), "http://127.0.0.1:8788");
});
