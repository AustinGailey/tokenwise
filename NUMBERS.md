# Numbers

Every figure this repository can back up, where it comes from, and how to reproduce it. Anything not listed here has not been measured.

**There is no production data in this repository.** No savings ledger from real traffic exists in it. Everything below is either arithmetic on fixed inputs or a run against the bundled mock upstream.

## 1. Cost math on fixed inputs (unit tests)

Source: `packages/shared/test/cost.test.ts`. Reproduce: `npm test -w packages/shared`.

Input: Claude Sonnet priced at $3.00 input / $0.30 cached input / $15.00 output per million tokens; one request with 1,000 uncached input tokens, 9,000 cached input tokens, 500 output tokens.

| Figure | Value | How |
|---|---|---|
| Paid | $0.0132 | 1,000 × 3/1M + 9,000 × 0.30/1M + 500 × 15/1M |
| Would have paid | $0.0375 | 10,000 × 3/1M + 500 × 15/1M |
| Saved | $0.0243 | difference |
| Saved as a share of would-have-paid | 64.8% | 0.0243 / 0.0375 |

This is one hand-picked request with 90% of its input cached. It shows the formula, not a typical saving.

## 2. End-to-end accounting on fixed inputs (proxy tests)

Source: `apps/proxy/test/proxy.test.ts`. Reproduce: `npm test -w apps/proxy`. The Worker's fetch handler runs in Node with in-memory KV and a stubbed provider returning fixed usage. Each row is asserted on both the ledger event and the OTLP span.

| Scenario | Usage returned by the stub | Paid | Would have paid | Saved |
|---|---|---|---|---|
| Anthropic, prompt-cache read (claude-sonnet-4-6) | 1,000 input, 9,000 cache read, 500 output | $0.0132 | $0.0375 | $0.0243 |
| OpenAI, first call, response cached (gpt-4o-mini) | 2,000 prompt, 100 completion | $0.00036 | $0.00036 | $0 |
| OpenAI, identical call, response-cache hit | none: no provider call | $0 | $0.00036 | $0.00036 |
| OpenAI stream with cached prefix (gpt-4o) | 4,000 prompt of which 3,000 cached, 200 completion | $0.00825 | $0.012 | $0.00375 |

Test suite size: 18 tests (9 cost math, 9 proxy), all passing on Node 23.11 on 2026-11-12.

## 3. Local demo run (synthetic traffic, mock upstream)

Source: `scripts/demo.mjs` against `scripts/mock-upstream.mjs`, through the real proxy code in the local Workers runtime (`wrangler dev`, wrangler 3.114). Reproduce: `npm run demo:all`. Run three times on 2026-11-12 with identical totals.

What is synthetic: the mock upstream counts tokens as `ceil(characters / 4)`, returns a fixed 40 output tokens, and imitates provider caching (Anthropic: a `cache_control`-marked prefix of at least 1,024 tokens is a cache write the first time and a cache read after; OpenAI: a first message of at least 1,024 tokens is cached on repeat). The request mix is nine requests chosen to hit every code path once or more. What is real: the proxy, its cache-control injection, response cache, stream parsing, cost math, ledger events and spans.

| # | Request | Model | Uncached in | Cached in | Cache write | Out | Paid | Would have paid | Saved |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Anthropic, long system prompt, first call | claude-sonnet-4-6 | 6 | 0 | 1,514 | 40 | $0.006295 | $0.005160 | $0.000000 |
| 2 | Anthropic, same system prompt | claude-sonnet-4-6 | 7 | 1,514 | 0 | 40 | $0.001075 | $0.005163 | $0.004088 |
| 3 | Anthropic, same system prompt | claude-sonnet-4-6 | 5 | 1,514 | 0 | 40 | $0.001069 | $0.005157 | $0.004088 |
| 4 | Anthropic, same system prompt, streamed | claude-sonnet-4-6 | 7 | 1,514 | 0 | 40 | $0.001075 | $0.005163 | $0.004088 |
| 5 | OpenAI, temperature 0, first call | gpt-4o-mini | 7 | 0 | 0 | 40 | $0.000025 | $0.000025 | $0.000000 |
| 6 | OpenAI, identical call (response-cache hit) | gpt-4o-mini | 7 | 0 | 0 | 40 | $0.000000 | $0.000025 | $0.000025 |
| 7 | OpenAI, long system prompt, first call | gpt-4o | 1,519 | 0 | 0 | 40 | $0.004198 | $0.004198 | $0.000000 |
| 8 | OpenAI, same prefix | gpt-4o | 5 | 1,514 | 0 | 40 | $0.002305 | $0.004198 | $0.001893 |
| 9 | OpenAI, same prefix, streamed | gpt-4o | 4 | 1,514 | 0 | 40 | $0.002303 | $0.004195 | $0.001893 |

| Total | Value | How |
|---|---|---|
| Paid | $0.018345 | sum of `paidUsd` |
| Would have paid | $0.033284 | sum of `wouldHavePaidUsd` |
| Ledger saved | $0.016075 | sum of `savedUsd` (each floored at 0) |
| Net saved | $0.014939 | would have paid − paid; includes the cache-write premium on request 1 |
| Net saving rate | 44.9% | net saved / would have paid |
| Provider calls | 8 for 9 requests | counted by the mock upstream |
| Ledger events received | 9 | counted by the mock ingest endpoint |
| OTLP spans received | 9 | counted by the mock trace sink |

Do not quote 44.9% as what Tokenwise saves. The mix was built so that seven of nine requests benefit from a cache. Real traffic will have a different share of repeated prefixes and duplicates, and the rate follows directly from that share. The row that matters is the gap between "ledger saved" and "net saved": request 1 cost $0.001135 more than it would have without caching, and the per-request floor hides that.

## 4. The pricing table

Source: `packages/shared/src/pricing.ts`. Seven models, entered by hand in June 2026. The rates were not re-checked against the providers' price pages when this file was written, and the table applies one cached-input ratio per provider (Anthropic 10% of input, OpenAI 50%), which may not hold for every model. Every dollar figure above is exact arithmetic on this table, so it is only as right as the table.

## 5. Not measured

- **Savings on real traffic.** None recorded here.
- **Latency added by the proxy.** Not measured. Spans carry timing, so this is measurable once deployed.
- **Throughput and cost at scale.** No load test has been run.
- **The dashboard's demo data.** The figures in `apps/web/lib/mockData.ts` (daily spend, per-model breakdown, the 81,757 request count, the dollar estimates on the savings page) are invented for layout. The UI labels them as such in demo mode.
- **Honeycomb ingestion.** The OTLP export was verified against the local sink and by tests, not against Honeycomb.
- **Cloudflare deployment of this copy.** Run locally under `wrangler dev` only.
