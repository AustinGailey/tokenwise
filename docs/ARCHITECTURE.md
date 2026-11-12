# Tokenwise Architecture

```
 client app ──► proxy (Cloudflare Worker, Hono)
                  │ 1. auth: twk_ key → KV lookup (config + BYOK keys)
                  │ 2. L1 exact-match cache check (KV)      ── hit → respond, ledger event
                  │ 3. prompt-cache injection (Anthropic cache_control)
                  │ 4. forward to provider (BYOK key)
                  │ 5. parse usage → paid vs would-have-paid
                  │ 6. waitUntil: ledger event → web /api/ingest ──► Supabase ledger_events
                  │ 7. waitUntil: L1 store (if eligible)
                  ▼
              provider (OpenAI / Anthropic)

 web app (Next.js) ──► Supabase (Postgres + Auth + RLS)
   - dashboard reads ledger_events
   - key management writes api_keys/provider_keys → syncs to proxy KV
```

## Key decisions

1. **KV as the proxy's config plane.** The worker never queries Postgres on the hot path. The web app pushes key/config changes to KV (`key:<sha256>` → project config). Worst-case staleness ≈ seconds; acceptable.
2. **Cost math lives in `@tokenwise/shared`.** One pricing table feeds the proxy (live ledger) and the web app (display). Pricing drift is a product risk — table is versioned in git.
3. **Counterfactual is conservative.** would-have-paid assumes same model, full input rate. There is no model routing in this codebase, and no savings are claimed against a more expensive model.
4. **Postgres first, ClickHouse later.** `ledger_events` in Postgres is fine to ~10M rows/mo. A `daily_rollups` table is in the schema for when dashboard queries need it; nothing populates it yet. Migrate the event stream to Tinybird/ClickHouse when volume demands.
5. **Streams are accounted without being altered.** SSE frames forward as they arrive; usage frames are parsed on the way through (Anthropic `message_start`/`message_delta`; OpenAI `include_usage`, injected and stripped if the client did not ask for it) so streamed requests land in the ledger too.
6. **Tracing is a side channel.** One OTLP span per proxied request, exported with `waitUntil` after the response is on its way. An unreachable collector never delays or fails a request. See `apps/proxy/src/otel.ts`.

## Scaling/cost posture

Designed to run on the Cloudflare Workers and Supabase free tiers at low volume. No load test has been run; see `NUMBERS.md` for what has and has not been measured.

## Security

- twk_ keys stored as SHA-256 hashes only
- BYOK provider keys: AES-GCM, decrypted in-worker only, never logged
- Ingest endpoint: shared-secret header; rotate via env
- RLS on all user-facing tables; ingest uses service role
