# Tokenwise

An LLM cost gateway.

![The Tokenwise dashboard in demo mode: spend and savings for the last 14 days, by day and by model](docs/hero.png)

*The dashboard (`npm run dev:web`) running locally with no accounts. It is in demo mode: every figure on it is invented sample data, as the label in its top right corner says. For numbers the code produced, see the [local demo run](docs/demo-output.png) and [`NUMBERS.md`](NUMBERS.md).*

## What it does

Point an OpenAI or Anthropic client at it instead of the provider, and it:

- turns on Anthropic prompt caching for you by adding `cache_control` breakpoints to stable prefixes
- serves exact duplicate requests from a response cache without calling the provider
- records, for every request, what you paid and what you would have paid without it, in a ledger
- exports one OpenTelemetry span per request with the model, tokens, cache result, cost and saving

It runs as a Cloudflare Worker and fails open: if the gateway itself breaks, the request is forwarded untouched.

This is an MVP. It has been exercised by its test suite and by the local demo below, not by production traffic. [`NUMBERS.md`](NUMBERS.md) lists every figure this repo can back up and how each was measured.

## Architecture

```mermaid
flowchart LR
    client["Client app<br/>OpenAI / Anthropic SDK"]

    subgraph worker["Proxy: Cloudflare Worker (Hono)"]
        direction TB
        auth["1. Auth<br/>twk_ key → project config"]
        l1["2. L1 response cache lookup"]
        inject["3. Prompt-cache injection<br/>(Anthropic cache_control)"]
        fwd["4. Forward with the project's<br/>own provider key"]
        cost["5. Cost math<br/>paid vs would-have-paid"]
        auth --> l1 --> inject --> fwd --> cost
    end

    cfg[("CONFIG_KV<br/>keys + config")]
    cache[("CACHE_KV<br/>responses")]
    provider["OpenAI / Anthropic"]
    web["Web app (Next.js)<br/>dashboard, key management,<br/>/api/ingest"]
    db[("Postgres (Supabase)<br/>ledger_events")]
    otel["OTLP collector<br/>e.g. Honeycomb"]

    client -->|"POST /v1/..."| auth
    auth -.-> cfg
    l1 <-.-> cache
    l1 -->|"hit: respond, no provider call"| client
    fwd <--> provider
    cost -->|response| client
    cost -.->|"after response: ledger event"| web
    cost -.->|"after response: OTLP span"| otel
    web --> db
    web -.->|"config sync"| cfg
```

Dotted lines are off the request path: KV reads at the edge, and work done in `waitUntil` after the response has been returned.

| Path | What it is |
|---|---|
| `apps/proxy` | The gateway. `index.ts` is the pipeline; `cache.ts`, `promptCache.ts`, `streaming.ts`, `ledger.ts`, `otel.ts` are one concern each. |
| `packages/shared` | Pricing table and cost math, shared by the proxy and the dashboard. |
| `apps/web` | Next.js dashboard: spend and savings views, API key management, ledger ingest route. |
| `db/migrations` | Postgres schema with row-level security. |
| `scripts` | Mock upstream and the local demo. |
| `docs` | [Architecture decisions](docs/ARCHITECTURE.md), [Cloudflare deployment](docs/cloudflare-setup.md). |

Design rules the code holds to:

- **Fail open.** An internal error forwards the original request with the client's own provider key if it sent one. Ledger and trace export failures are swallowed.
- **No database on the hot path.** The Worker reads only KV. The web app pushes key and config changes to KV.
- **Bring your own key.** Provider keys are AES-GCM encrypted at rest and decrypted only inside the Worker. Tokenwise keys (`twk_...`) are stored as SHA-256 hashes.
- **The response cache is conservative.** Opt-in per project, off per request with `x-tokenwise-cache: off`. Never caches streams, requests with `temperature > 0`, tool-use responses or errors.
- **Streams are not altered.** SSE frames are forwarded as they arrive and usage is read on the way through. For OpenAI the proxy asks for the usage frame and strips it again if the client had not asked for it.

There is no model routing in this codebase. Savings are only ever claimed against the same model the client asked for.

## Quick start

Runs entirely on your machine against a mock upstream. No accounts, no API keys. Needs Node 22.6 or newer.

```bash
git clone https://github.com/AustinGailey/tokenwise.git && cd tokenwise
npm install
npm test
npm run demo:all
```

`demo:all` starts a mock OpenAI/Anthropic server, starts the proxy in the local Workers runtime (`wrangler dev`), sends nine requests through it, and prints the ledger and a trace span:

```
request                                                 model              input  cached  write  output  paid       would_have_paid  saved      levers
anthropic, long system prompt (first call: cache write) claude-sonnet-4-6      6       0   1514      40  $0.006295  $0.005160        $0.000000  prompt_cache_write
anthropic, same system prompt (cache read)              claude-sonnet-4-6      7    1514      0      40  $0.001075  $0.005163        $0.004088  prompt_cache_read
openai, temperature 0 (L1 miss)                         gpt-4o-mini            7       0      0      40  $0.000025  $0.000025        $0.000000  -
openai, identical request (L1 hit, no upstream call)    gpt-4o-mini            7       0      0      40  $0.000000  $0.000025        $0.000025  l1_cache_hit
...
```

The full output of one run, as an image: [docs/demo-output.png](docs/demo-output.png).

To watch it live, run the pieces in three terminals instead:

```bash
npm run demo:setup      # once: writes apps/proxy/.dev.vars, resets and seeds the local KV
npm run demo:upstream   # terminal 1: mock providers + ledger sink + OTLP sink, logs every event and span
npm run dev:proxy       # terminal 2: the proxy on http://127.0.0.1:8787
npm run demo            # terminal 3: send the requests
```

Or send your own:

```bash
DEMO_KEY=twk_local_demo   # the local-only key that demo:setup seeds
curl -si http://127.0.0.1:8787/v1/chat/completions -H "authorization: Bearer $DEMO_KEY" -H "content-type: application/json" -d '{"model":"gpt-4o-mini","temperature":0,"messages":[{"role":"user","content":"hello"}]}'
```

Send it twice. The second response carries `x-tokenwise-cache: hit` and the mock upstream logs no provider call.

The dashboard runs separately with `npm run dev:web` (http://localhost:3000). Without Supabase configured it is in demo mode and shows invented sample data, labelled as such.

## How savings are computed

For every request the proxy takes the token usage the provider reports and prices it twice with the table in [`packages/shared/src/pricing.ts`](packages/shared/src/pricing.ts) (USD per million tokens):

```
paid            = uncached_input × input_rate
                + cached_input   × cached_input_rate
                + cache_write    × cache_write_rate
                + output         × output_rate

would_have_paid = (uncached_input + cached_input + cache_write) × input_rate
                + output × output_rate

saved           = max(0, would_have_paid − paid)
```

`would_have_paid` is the same request with no caching at all: every input token at the full input rate, same model, same output.

Worked example, from the test suite. Claude Sonnet at $3 input, $0.30 cached input, $15 output per million tokens; a request with 1,000 uncached input tokens, 9,000 cached input tokens and 500 output tokens:

```
paid            = 1,000 × $3/M + 9,000 × $0.30/M + 500 × $15/M = $0.0132
would_have_paid = 10,000 × $3/M               + 500 × $15/M = $0.0375
saved           = $0.0243   (64.8% of would_have_paid)
```

A response-cache (L1) hit makes no provider call, so `paid` is 0 and `saved` is the full `would_have_paid` of the response that was cached.

Every request becomes one row in `ledger_events` with `paid_usd`, `would_have_paid_usd`, `saved_usd`, the token counts and the levers that fired, so any total can be recomputed from rows.

What to know before trusting a total:

- **`saved` is floored at zero per request.** Anthropic charges 1.25× the input rate to write a cache entry, so the first request with a new prefix costs more than it would have without caching. That premium is in `paid_usd`, but the request's `saved_usd` is 0, not negative. Summing `saved_usd` therefore overstates the net. The honest net figure is `sum(would_have_paid_usd) − sum(paid_usd)`. In the demo run the two are $0.016075 and $0.014939.
- **The dollar figures are only as good as the pricing table.** It is a hand-entered snapshot. Unknown models fall back to a per-provider default rate.
- **Caching a provider already does on its own is counted.** OpenAI applies prompt caching automatically. The ledger reports the discount against the no-cache counterfactual; it does not claim the gateway caused it.
- **Only requests with provider-reported usage are counted.** Upstream errors and non-JSON responses are passed through and get no ledger row. A stream the client abandons part-way gets no row either.

## Tracing

Each proxied request produces one OpenTelemetry span, sent as OTLP/HTTP JSON after the response has been returned. Tracing is off until an endpoint is set. A slow or unreachable collector cannot delay or fail a request.

Configuration uses the standard OpenTelemetry variables:

| Variable | Meaning |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector base URL. `/v1/traces` is appended. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Full traces URL. Wins over the base URL. |
| `OTEL_EXPORTER_OTLP_HEADERS` | `key=value,key2=value2` request headers. |
| `OTEL_SERVICE_NAME` | `service.name` on every span. Default `tokenwise-proxy`. |

Span attributes:

| Attribute | Example | Notes |
|---|---|---|
| `gen_ai.system` | `anthropic` | Provider. |
| `gen_ai.request.model` / `gen_ai.response.model` | `claude-sonnet-4-6` | Asked for / reported by the provider. |
| `gen_ai.usage.input_tokens` | `10000` | All input tokens, cached or not. |
| `gen_ai.usage.output_tokens` | `500` | |
| `tokenwise.usage.uncached_input_tokens`, `.cached_input_tokens`, `.cache_write_tokens` | `1000`, `9000`, `0` | The input split the cost math uses. |
| `tokenwise.cache.hit` | `true` | True for a response-cache hit or a provider prompt-cache read. |
| `tokenwise.cache.l1` | `hit` / `miss` / `off` | Response cache result. `off` = not eligible or not enabled. |
| `tokenwise.cache.prompt_cache_read` | `true` | Provider billed some input at the cached rate. |
| `tokenwise.cost.paid_usd` | `0.0132` | |
| `tokenwise.cost.would_have_paid_usd` | `0.0375` | |
| `tokenwise.cost.saved_usd` | `0.0243` | Same value as the ledger row. |
| `tokenwise.levers` | `["prompt_cache_read"]` | |
| `tokenwise.stream`, `tokenwise.passthrough`, `tokenwise.fail_open` | `false` | Passthrough spans (errors, fail-open) carry no token or cost attributes. |
| `tokenwise.project_id`, `tokenwise.tag` | `demo-project`, `faq-bot` | Tag comes from the `x-tokenwise-tag` request header. |
| `http.request.method`, `url.path`, `http.response.status_code` | `POST`, `/v1/messages`, `200` | |

An incoming W3C `traceparent` header is honoured, so the gateway span joins the caller's trace. For a stream, the span ends when the stream ends. Prompts and completions are never put on spans.

### Example: Honeycomb

Honeycomb accepts OTLP/HTTP JSON directly, so no collector is needed, and its free tier is enough for this.

1. Create a Honeycomb account and environment, and copy an API key that can send events.
2. Local: set these two lines in `apps/proxy/.dev.vars`, replacing the mock sink endpoint that `demo:setup` wrote there, and restart `npm run dev:proxy`.

   ```
   OTEL_EXPORTER_OTLP_ENDPOINT=https://api.honeycomb.io
   OTEL_EXPORTER_OTLP_HEADERS=x-honeycomb-team=YOUR_HONEYCOMB_API_KEY
   ```

   Use `https://api.eu1.honeycomb.io` for an EU account. Honeycomb Classic also needs `x-honeycomb-dataset=<name>` in the headers.
3. Deployed: put the endpoint under `[vars]` in `apps/proxy/wrangler.toml` and the header, which contains the key, in a secret.

   ```bash
   npx wrangler secret put OTEL_EXPORTER_OTLP_HEADERS
   ```

4. Send traffic (`npm run demo`), then query the `tokenwise-proxy` service in Honeycomb. Useful starting points: `SUM(tokenwise.cost.saved_usd)` grouped by `gen_ai.response.model`; `COUNT` grouped by `tokenwise.cache.l1`; `P95(duration_ms)` where `tokenwise.cache.l1` is `hit` against `miss`.

The export format and headers are covered by the test suite and were run against the local OTLP sink. The Honeycomb steps follow Honeycomb's OpenTelemetry documentation; they have not been run against a Honeycomb account.

## Using it from a client

```ts
const client = new OpenAI({
  baseURL: "https://YOUR-PROXY.workers.dev/v1", // the only change
  apiKey: process.env.TOKENWISE_API_KEY,         // twk_...
});
```

Anthropic clients set their base URL to the proxy root and send the `twk_` key as `x-api-key`. Accounted routes: `POST /v1/chat/completions` and `POST /v1/messages`. `POST /v1/responses` is forwarded, but its usage shape is not parsed yet, so its ledger rows are not reliable.

Optional request headers: `x-tokenwise-tag: checkout-bot` attributes the request in the ledger and on the span; `x-tokenwise-cache: off` skips the response cache for one request.

Response headers on accounted non-streaming requests: `x-tokenwise-cache: hit|miss` and `x-tokenwise-saved-usd`.

## Deploying

1. **Database.** Create a Supabase project and run `db/migrations/0001_init.sql`.
2. **Web.** Deploy `apps/web` to any Next.js host with the variables in `apps/web/.env.example`.
3. **Proxy.** Follow [`docs/cloudflare-setup.md`](docs/cloudflare-setup.md).

[`.env.example`](.env.example) lists every variable for both.

## Development

```bash
npm test            # cost math + proxy end-to-end tests (Node's built-in runner)
npm run typecheck   # all three workspaces
npm run build       # Next.js production build of the dashboard
```

## What is measured

[`NUMBERS.md`](NUMBERS.md) lists every figure this repo can back up, where it comes from and how to reproduce it. Anything not listed there has not been measured.

**There is no production data in this repository.** No savings ledger from real traffic exists in it. The figures are of three kinds:

| Figure | How it was produced |
| --- | --- |
| **Cost math**, such as the $0.0243 saved in the worked example | Arithmetic on fixed inputs, asserted in the unit tests (`npm test -w packages/shared`). |
| **End-to-end accounting** in the proxy tests | The Worker's fetch handler run in Node with in-memory KV and a stubbed provider returning fixed usage (`npm test -w apps/proxy`). 18 tests in total, 9 and 9, all passing on Node 23.11 on 2026-11-12. |
| **Demo run totals**: $0.018345 paid, $0.033284 would have paid, $0.014939 net saved (44.9%), 8 provider calls for 9 requests | `npm run demo:all` on 2026-11-12: nine synthetic requests through the real proxy code in the local Workers runtime, against the bundled mock upstream. The mock counts tokens as characters divided by four and imitates provider caching. [docs/demo-output.png](docs/demo-output.png) is the output of one such run. |

The dashboard picture at the top shows invented sample data and measures nothing.

## Limits

- **Not exercised by production traffic.** It has been run by its test suite and the local demo only.
- **Savings totals need care.** `saved` is floored at zero per request, and the dollar figures are only as good as a hand-entered pricing table. See [How savings are computed](#how-savings-are-computed).
- **`POST /v1/responses` is forwarded but not accounted.** Its usage shape is not parsed yet, so its ledger rows are not reliable.
- **No model routing.** Savings are only ever claimed against the same model the client asked for.
- **The Honeycomb steps have not been run against a Honeycomb account.**

Not built yet:

- Budgets and alerts
- Daily rollup job (`daily_rollups` exists in the schema; nothing populates it)
- Replay queue for ledger events that fail to ingest
- Usage accounting for the OpenAI Responses API shape
- Model routing

## Part of a set

I build internal AI platforms. The other pieces:

- [mcp-gateway](https://github.com/AustinGailey/mcp-gateway): single sign-on, role-based tool access and an audit log for MCP servers
- [tokenwise](https://github.com/AustinGailey/tokenwise): LLM cost gateway with caching and a savings ledger
- [runway](https://github.com/AustinGailey/runway): planner that runs coding agents under a token budget
- [take-one-pipeline](https://github.com/AustinGailey/take-one-pipeline): multi-agent pipeline with independent QA gates
- [lodestar](https://github.com/AustinGailey/lodestar): reliability layer for agent-built software
- [claude-cost-engineering](https://github.com/AustinGailey/claude-cost-engineering): prompt caching as a team default

## License

[MIT](LICENSE)
