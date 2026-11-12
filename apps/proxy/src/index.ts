import { Hono } from "hono";
import {
  actualCost,
  wouldHavePaid,
  l1HitSavings,
  round6,
  type LedgerEvent,
  type Provider,
} from "@tokenwise/shared";
import type { Env } from "./env.ts";
import { authenticate } from "./auth.ts";
import {
  detectProvider,
  upstreamRequest,
  parseUsage,
  extractModel,
} from "./providers.ts";
import { injectAnthropicCacheControl } from "./promptCache.ts";
import { l1Key, l1Eligible, l1Get, l1Put } from "./cache.ts";
import { emitLedgerEvent } from "./ledger.ts";
import { injectStreamUsage, accountedStream } from "./streaming.ts";
import { startTrace, emitSpan, type SpanOutcome } from "./otel.ts";

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.json({ ok: true, service: "tokenwise-proxy" }));

/**
 * Main proxy route. Handles:
 *   POST /v1/chat/completions  (OpenAI-compatible)
 *   POST /v1/messages          (Anthropic-compatible)
 *
 * Pipeline: auth → L1 lookup → prompt-cache injection → upstream →
 *           cost math → ledger emit + OTLP span → (maybe) L1 store → respond.
 *
 * FAIL-OPEN GUARANTEE: any unexpected internal error falls through to a plain
 * passthrough using the client-supplied provider key if present. We must never
 * be the reason a client's production request fails.
 */
app.post("/*", async (c) => {
  const env = c.env;
  const ctx = c.executionCtx;
  const path = new URL(c.req.url).pathname;
  const started = Date.now();

  const provider = detectProvider(path);
  if (!provider) return c.json({ error: "unsupported endpoint" }, 404);

  const rawBody = await c.req.raw.clone().text();

  // One span per proxied request; exported after the response (see otel.ts).
  const trace = startTrace(c.req.raw, started);
  let requestModel: string | undefined;
  const span = (o: Omit<SpanOutcome, "provider" | "requestModel">) =>
    emitSpan(env, ctx, trace, { provider, requestModel, ...o });
  /** Ledger event and span for an accounted request, from the same numbers. */
  const account = (
    event: Omit<LedgerEvent, "id">,
    extra: Pick<SpanOutcome, "stream" | "l1">,
  ) => {
    emitLedgerEvent(env, ctx, event);
    span({ status: event.status, event, ...extra });
  };

  try {
    const auth = await authenticate(env, c.req.raw);
    if (!auth) {
      span({ status: 401, passthrough: true });
      return c.json(
        { error: "invalid or missing Tokenwise API key (expected twk_...)" },
        401,
      );
    }
    const { apiKeyId, config } = auth;
    const providerKey = config.providerKeys[provider];
    if (!providerKey) {
      span({ status: 400, passthrough: true });
      return c.json(
        { error: `no ${provider} key configured for this project` },
        400,
      );
    }

    let body: any = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      /* non-JSON: pass through untouched below */
    }

    const isStream = body?.stream === true;
    if (typeof body?.model === "string") requestModel = body.model;
    let l1: "miss" | "off" = "off";
    const tag = c.req.header("x-tokenwise-tag") ?? undefined;
    const cacheOverride = c.req.header("x-tokenwise-cache") ?? null;
    const levers: LedgerEvent["levers"] = [];

    // ---- L1 exact-match cache lookup ----
    let cacheKey: string | null = null;
    if (body && config.l1Enabled && l1Eligible(body, cacheOverride)) {
      cacheKey = await l1Key(provider, body);
      const hit = await l1Get(env, cacheKey);
      l1 = "miss";
      if (hit) {
        const saved = l1HitSavings(provider as Provider, hit.model, hit.usage);
        account({
          projectId: config.projectId,
          apiKeyId,
          provider,
          model: hit.model,
          ts: new Date().toISOString(),
          paidUsd: 0,
          wouldHavePaidUsd: round6(saved),
          savedUsd: round6(saved),
          levers: ["l1_cache_hit"],
          usage: hit.usage,
          latencyMs: Date.now() - started,
          tag,
          status: 200,
        }, { stream: false });
        return new Response(JSON.stringify(hit.json), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-tokenwise-cache": "hit",
            "x-tokenwise-saved-usd": String(round6(saved)),
          },
        });
      }
    }

    // ---- Auto prompt-cache injection (Anthropic only) ----
    let outboundJson = body;
    if (body && provider === "anthropic" && config.promptCacheEnabled) {
      const [modified, injected] = injectAnthropicCacheControl(body);
      if (injected) {
        outboundJson = modified;
        levers.push("prompt_cache_write"); // refined after usage parse
      }
    }

    // ---- Stream usage injection (OpenAI only) ----
    let strippedUsageFrame = false;
    if (outboundJson && provider === "openai" && isStream) {
      const [modified, injected] = injectStreamUsage(outboundJson);
      outboundJson = modified;
      strippedUsageFrame = injected;
    }

    const outboundBody =
      outboundJson && outboundJson !== body ? JSON.stringify(outboundJson) : rawBody;

    // ---- Upstream call ----
    const upstream = await fetch(
      upstreamRequest(provider, path, outboundBody, c.req.raw, providerKey, env),
    );

    // ---- Streaming: forward SSE while parsing usage frames ----
    if (isStream && upstream.ok && upstream.body) {
      const accounted = accountedStream(
        upstream.body,
        provider,
        strippedUsageFrame,
        ({ usage, model }) => {
          const resolvedModel = model !== "unknown" ? model : body?.model ?? "unknown";
          const paid = actualCost(provider, resolvedModel, usage);
          const counterfactual = wouldHavePaid(provider, resolvedModel, usage);
          const effectiveLevers: LedgerEvent["levers"] = [];
          if (usage.cachedInputTokens > 0) effectiveLevers.push("prompt_cache_read");
          if (usage.cacheWriteTokens > 0) effectiveLevers.push("prompt_cache_write");
          account({
            projectId: config.projectId,
            apiKeyId,
            provider,
            model: resolvedModel,
            ts: new Date().toISOString(),
            paidUsd: round6(paid),
            wouldHavePaidUsd: round6(counterfactual),
            savedUsd: round6(Math.max(0, counterfactual - paid)),
            levers: effectiveLevers,
            usage,
            latencyMs: Date.now() - started,
            tag,
            status: upstream.status,
          }, { stream: true, l1 });
        },
      );
      const headers = new Headers(upstream.headers);
      headers.delete("content-length"); // frame stripping may change length
      return new Response(accounted, { status: upstream.status, headers });
    }
    if (isStream) {
      // Upstream error on a stream request: verbatim passthrough
      span({ status: upstream.status, stream: true, passthrough: true, l1 });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: upstream.headers,
      });
    }

    const text = await upstream.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* non-JSON upstream response: return verbatim */
    }

    if (json && upstream.ok) {
      const usage = parseUsage(provider, json);
      const model = extractModel(json, body);
      const paid = actualCost(provider, model, usage);
      const counterfactual = wouldHavePaid(provider, model, usage);

      const effectiveLevers: LedgerEvent["levers"] = [];
      if (usage.cachedInputTokens > 0) effectiveLevers.push("prompt_cache_read");
      if (usage.cacheWriteTokens > 0) effectiveLevers.push("prompt_cache_write");

      account({
        projectId: config.projectId,
        apiKeyId,
        provider,
        model,
        ts: new Date().toISOString(),
        paidUsd: round6(paid),
        wouldHavePaidUsd: round6(counterfactual),
        savedUsd: round6(Math.max(0, counterfactual - paid)),
        levers: effectiveLevers,
        usage,
        latencyMs: Date.now() - started,
        tag,
        status: upstream.status,
      }, { stream: false, l1 });

      // ---- L1 store (post-response) ----
      const hasToolUse =
        json?.choices?.[0]?.message?.tool_calls?.length > 0 ||
        json?.content?.some?.((b: any) => b.type === "tool_use");
      if (cacheKey && !hasToolUse) {
        ctx.waitUntil(
          l1Put(
            env,
            cacheKey,
            { json, status: 200, model, usage, cachedAt: new Date().toISOString() },
            config.l1TtlSeconds,
          ),
        );
      }

      return new Response(text, {
        status: upstream.status,
        headers: {
          "content-type": "application/json",
          "x-tokenwise-cache": "miss",
          "x-tokenwise-saved-usd": String(round6(Math.max(0, counterfactual - paid))),
        },
      });
    }

    // Non-JSON or error upstream response — verbatim passthrough
    span({ status: upstream.status, passthrough: true, l1 });
    return new Response(text, { status: upstream.status, headers: upstream.headers });
  } catch (err) {
    // ---- FAIL-OPEN ----
    // Internal error: forward the original request untouched. This only works
    // if the client sent a real provider key; otherwise surface a 502.
    console.error("tokenwise proxy internal error; failing open:", err);
    const clientAuth =
      c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ??
      c.req.header("x-api-key");
    if (clientAuth && !clientAuth.startsWith("twk_")) {
      const upstream = await fetch(
        upstreamRequest(provider, path, rawBody || null, c.req.raw, clientAuth, env),
      );
      span({ status: upstream.status, passthrough: true, failOpen: true });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: upstream.headers,
      });
    }
    span({ status: 502, passthrough: true, failOpen: true });
    return c.json({ error: "tokenwise internal error", failOpen: true }, 502);
  }
});

export default app;
