#!/usr/bin/env node
/**
 * Send a fixed sequence of requests through the local proxy and print what the
 * ledger and the trace sink recorded. Needs `npm run demo:upstream` and
 * `npm run dev:proxy` running (or use `npm run demo:all`).
 */
const PROXY = process.env.PROXY_URL ?? "http://127.0.0.1:8787";
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT ?? 8788}`;
const KEY = "twk_local_demo";

// ~6,000 characters ≈ 1,500 synthetic tokens: above both providers' 1,024-token caching floor.
const SYSTEM =
  "You are the support assistant for an example hardware store. " +
  "Policy paragraph: returns are accepted within 30 days with a receipt; power tools carry a one-year warranty. ".repeat(55);

async function send(label, path, body, headers = {}) {
  const res = await fetch(PROXY + path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, ...headers },
    body: JSON.stringify(body),
  });
  await res.text();
  if (!res.ok) throw new Error(`${label}: proxy returned ${res.status}`);
  return label;
}

const anthropic = (q, extra = {}) => ({
  model: "claude-sonnet-4-6",
  max_tokens: 256,
  temperature: 1,
  system: SYSTEM,
  messages: [{ role: "user", content: q }],
  ...extra,
});
const openaiFaq = { model: "gpt-4o-mini", temperature: 0, messages: [{ role: "user", content: "What are your opening hours?" }] };
const openaiLong = (q) => ({
  model: "gpt-4o",
  temperature: 0.7,
  messages: [{ role: "system", content: SYSTEM }, { role: "user", content: q }],
});

const before = await (await fetch(MOCK + "/_demo/state")).json().catch(() => {
  throw new Error(`mock upstream not reachable at ${MOCK}; run "npm run demo:upstream"`);
});

const labels = [];
labels.push(await send("anthropic, long system prompt (first call: cache write)", "/v1/messages", anthropic("Can I return a drill?")));
labels.push(await send("anthropic, same system prompt (cache read)", "/v1/messages", anthropic("Is there a warranty on saws?")));
labels.push(await send("anthropic, same system prompt (cache read)", "/v1/messages", anthropic("Do I need a receipt?")));
labels.push(await send("anthropic, same prompt, streamed (cache read)", "/v1/messages", anthropic("How long is the warranty?", { stream: true })));
labels.push(await send("openai, temperature 0 (L1 miss)", "/v1/chat/completions", openaiFaq, { "x-tokenwise-tag": "faq-bot" }));
labels.push(await send("openai, identical request (L1 hit, no upstream call)", "/v1/chat/completions", openaiFaq, { "x-tokenwise-tag": "faq-bot" }));
labels.push(await send("openai, long system prompt (first call)", "/v1/chat/completions", openaiLong("Can I return paint?")));
labels.push(await send("openai, same prefix (automatic cache read)", "/v1/chat/completions", openaiLong("Do you sell ladders?")));
labels.push(await send("openai, same prefix, streamed (automatic cache read)", "/v1/chat/completions", { ...openaiLong("Do you cut keys?"), stream: true }));

// Ledger events and spans are sent after the response (waitUntil); give them a moment.
let state;
for (let i = 0; i < 50; i++) {
  state = await (await fetch(MOCK + "/_demo/state")).json();
  if (
    state.ledger.length - before.ledger.length >= labels.length &&
    state.spans.length - before.spans.length >= labels.length
  ) break;
  await new Promise((r) => setTimeout(r, 100));
}
const ledger = state.ledger.slice(before.ledger.length);
const spans = state.spans.slice(before.spans.length);
if (ledger.length !== labels.length || spans.length !== labels.length) {
  throw new Error(`expected ${labels.length} ledger events and spans, got ${ledger.length} and ${spans.length}`);
}

// Events can arrive out of order; sort by timestamp to line up with the requests.
ledger.sort((a, b) => a.ts.localeCompare(b.ts));

const usd = (n) => "$" + n.toFixed(6);
console.log("\nLedger (one event per request)\n");
console.table(
  ledger.map((e, i) => ({
    request: labels[i],
    model: e.model,
    input: e.usage.inputTokens,
    cached: e.usage.cachedInputTokens,
    write: e.usage.cacheWriteTokens,
    output: e.usage.outputTokens,
    paid: usd(e.paidUsd),
    would_have_paid: usd(e.wouldHavePaidUsd),
    saved: usd(e.savedUsd),
    levers: e.levers.join(",") || "-",
  })),
);

const sum = (k) => ledger.reduce((s, e) => s + e[k], 0);
const paid = sum("paidUsd");
const would = sum("wouldHavePaidUsd");
const saved = sum("savedUsd");
console.log("Totals");
console.log(`  paid              ${usd(paid)}`);
console.log(`  would have paid   ${usd(would)}`);
console.log(`  ledger saved      ${usd(saved)}  (sum of per-request savedUsd, each floored at 0)`);
console.log(`  net saved         ${usd(would - paid)}  (would have paid - paid; includes the cache-write premium)`);
console.log(`  net saving rate   ${(((would - paid) / would) * 100).toFixed(1)}% of would-have-paid`);
console.log(`  upstream calls    ${state.upstreamCalls - before.upstreamCalls} for ${labels.length} requests`);

const s = spans.find((x) => x.attributes["tokenwise.cache.l1"] === "hit") ?? spans[0];
console.log(`\nTraces: ${spans.length} spans received by the OTLP sink. One of them:\n`);
console.log(JSON.stringify(s, null, 2));
console.log("\nSynthetic traffic against a mock upstream: these figures show the accounting works, not what real traffic saves.");
