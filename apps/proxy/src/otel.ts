import type { LedgerEvent, Provider } from "@tokenwise/shared";
import type { Env } from "./env.ts";

/**
 * OpenTelemetry tracing, exported as OTLP/HTTP JSON.
 *
 * One SERVER span per proxied request. The OpenTelemetry JS SDK does not run
 * unmodified on Cloudflare Workers, and all we need is one span per request,
 * so this file encodes the OTLP JSON payload directly (no dependencies).
 *
 * Configuration uses the standard OpenTelemetry environment variables:
 *   OTEL_EXPORTER_OTLP_ENDPOINT         base URL; "/v1/traces" is appended
 *   OTEL_EXPORTER_OTLP_TRACES_ENDPOINT  full URL; wins over the base URL
 *   OTEL_EXPORTER_OTLP_HEADERS          "key=value,key2=value2"
 *   OTEL_SERVICE_NAME                   defaults to "tokenwise-proxy"
 *
 * With no endpoint set, tracing is off and costs nothing.
 *
 * Export happens in ctx.waitUntil after the response has been returned, and
 * every failure is swallowed: a collector outage must never touch a request.
 */

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  startMs: number;
  method: string;
  path: string;
}

/** What a finished request reports. Everything except status is optional. */
export interface SpanOutcome {
  provider: Provider;
  status: number;
  /** Set when the request was accounted in the ledger. */
  event?: Omit<LedgerEvent, "id">;
  requestModel?: string;
  stream?: boolean;
  /** "miss" | "hit" | "off": L1 response-cache result for this request. */
  l1?: "hit" | "miss" | "off";
  /** True when the proxy forwarded without accounting (errors, fail-open). */
  passthrough?: boolean;
  failOpen?: boolean;
}

type AttrValue = string | number | boolean | string[];

export function tracingEnabled(env: Env): boolean {
  return Boolean(tracesEndpoint(env));
}

export function tracesEndpoint(env: Env): string | null {
  if (env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) return env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/, "") + "/v1/traces";
  }
  return null;
}

/** Parse "k=v,k2=v2" (values may be percent-encoded, per the OTel spec). */
export function parseOtlpHeaders(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const pair of raw.split(",")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim();
    let value = pair.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep raw value */
    }
    if (key) out[key] = value;
  }
  return out;
}

/**
 * Start a trace for an incoming request. Continues the caller's trace when a
 * valid W3C `traceparent` header is present, otherwise starts a new one.
 */
export function startTrace(req: Request, startMs: number): TraceContext {
  const parent = parseTraceparent(req.headers.get("traceparent"));
  return {
    traceId: parent?.traceId ?? randomHex(16),
    spanId: randomHex(8),
    parentSpanId: parent?.spanId,
    startMs,
    method: req.method,
    path: new URL(req.url).pathname,
  };
}

export function parseTraceparent(
  header: string | null,
): { traceId: string; spanId: string } | null {
  if (!header) return null;
  const m = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(header.trim());
  if (!m || /^0+$/.test(m[1]!) || /^0+$/.test(m[2]!)) return null;
  return { traceId: m[1]!, spanId: m[2]! };
}

/** Span attributes for one request. Exported so tests can assert on them. */
export function spanAttributes(
  trace: TraceContext,
  o: SpanOutcome,
): Record<string, AttrValue> {
  const a: Record<string, AttrValue> = {
    "http.request.method": trace.method,
    "url.path": trace.path,
    "http.response.status_code": o.status,
    "gen_ai.system": o.provider,
    "tokenwise.stream": o.stream ?? false,
    "tokenwise.passthrough": o.passthrough ?? false,
  };
  if (o.failOpen) a["tokenwise.fail_open"] = true;
  if (o.requestModel) a["gen_ai.request.model"] = o.requestModel;

  const e = o.event;
  const l1Hit = e?.levers.includes("l1_cache_hit") ?? false;
  a["tokenwise.cache.hit"] = e
    ? l1Hit || e.usage.cachedInputTokens > 0
    : false;
  a["tokenwise.cache.l1"] = l1Hit ? "hit" : (o.l1 ?? "off");

  if (e) {
    const u = e.usage;
    a["gen_ai.response.model"] = e.model;
    // Total input tokens the model processed, cached or not.
    a["gen_ai.usage.input_tokens"] = u.inputTokens + u.cachedInputTokens + u.cacheWriteTokens;
    a["gen_ai.usage.output_tokens"] = u.outputTokens;
    a["tokenwise.usage.uncached_input_tokens"] = u.inputTokens;
    a["tokenwise.usage.cached_input_tokens"] = u.cachedInputTokens;
    a["tokenwise.usage.cache_write_tokens"] = u.cacheWriteTokens;
    a["tokenwise.cache.prompt_cache_read"] = u.cachedInputTokens > 0;
    a["tokenwise.cost.paid_usd"] = e.paidUsd;
    a["tokenwise.cost.would_have_paid_usd"] = e.wouldHavePaidUsd;
    a["tokenwise.cost.saved_usd"] = e.savedUsd;
    a["tokenwise.levers"] = e.levers;
    a["tokenwise.project_id"] = e.projectId;
    if (e.tag) a["tokenwise.tag"] = e.tag;
  }
  return a;
}

/** Build the OTLP/HTTP JSON body (ExportTraceServiceRequest) for one span. */
export function buildOtlpPayload(
  serviceName: string,
  trace: TraceContext,
  o: SpanOutcome,
  endMs: number,
): unknown {
  const attrs = spanAttributes(trace, o);
  const span: Record<string, unknown> = {
    traceId: trace.traceId,
    spanId: trace.spanId,
    name: `${trace.method} ${trace.path}`,
    kind: 2, // SPAN_KIND_SERVER
    startTimeUnixNano: msToNano(trace.startMs),
    endTimeUnixNano: msToNano(Math.max(endMs, trace.startMs)),
    attributes: Object.entries(attrs).map(([key, v]) => ({ key, value: anyValue(v) })),
    // Server spans: only 5xx is an error (OTel HTTP semantic conventions).
    status: o.status >= 500 ? { code: 2 } : { code: 0 },
  };
  if (trace.parentSpanId) span.parentSpanId = trace.parentSpanId;

  return {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: "service.name", value: { stringValue: serviceName } }],
        },
        scopeSpans: [{ scope: { name: "tokenwise-proxy" }, spans: [span] }],
      },
    ],
  };
}

/** Export one span. Never throws, never blocks the response. */
export function emitSpan(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
  trace: TraceContext,
  outcome: SpanOutcome,
): void {
  try {
    const url = tracesEndpoint(env);
    if (!url) return;
    const body = JSON.stringify(
      buildOtlpPayload(env.OTEL_SERVICE_NAME || "tokenwise-proxy", trace, outcome, Date.now()),
    );
    ctx.waitUntil(
      fetch(url, {
        method: "POST",
        headers: {
          ...parseOtlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS),
          "content-type": "application/json",
        },
        body,
      })
        .then((res) => {
          if (!res.ok) console.warn(`tokenwise: OTLP export returned ${res.status}`);
        })
        .catch(() => {
          /* collector unreachable: drop the span */
        }),
    );
  } catch {
    /* tracing must never affect the request */
  }
}

function anyValue(v: AttrValue): unknown {
  if (Array.isArray(v)) {
    return { arrayValue: { values: v.map((s) => ({ stringValue: s })) } };
  }
  if (typeof v === "boolean") return { boolValue: v };
  if (typeof v === "number") {
    // OTLP JSON encodes 64-bit integers as strings.
    return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  }
  return { stringValue: v };
}

function msToNano(ms: number): string {
  return String(Math.round(ms)) + "000000";
}

function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
