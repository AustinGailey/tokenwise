# Deploying the proxy to Cloudflare

This wires up the proxy edge (Cloudflare Worker + two KV namespaces) against a
deployed web app, so the dashboard's key management and the savings ledger work
end to end. The local quick start in the README needs none of it.

Commands run from `apps/proxy/` unless noted. Wrangler is a dev dependency of
the repo (`npx wrangler`).

## 1. Create a Cloudflare API token

Dashboard → My Profile → API Tokens → Create Token → Custom token. Scopes:

- **Account → Workers KV Storage → Edit** (runtime config sync, namespace management)
- **Account → Workers Scripts → Edit** (deploy the Worker)
- **Account → Account Settings → Read** (resolve the account id)

Note the token and your account id.

## 2. Authenticate wrangler

```sh
export CLOUDFLARE_API_TOKEN=<token>
npx wrangler whoami
```

## 3. Create the two KV namespaces

```sh
npx wrangler kv namespace create CONFIG_KV
npx wrangler kv namespace create CACHE_KV
```

Each prints an `id`. Put them in `wrangler.toml` in place of
`REPLACE_WITH_CONFIG_KV_ID` and `REPLACE_WITH_CACHE_KV_ID`.

## 4. Point the proxy at your web app and set secrets

Set `INGEST_URL` in `wrangler.toml` to `https://<your web app>/api/ingest`.

`INGEST_SECRET` and `KEY_ENCRYPTION_SECRET` must be byte-identical to the values
in the web app's environment: the web app encrypts BYOK provider keys with one
and authenticates ledger ingest with the other. Generate each once (for example
`openssl rand -hex 32`) and set it in both places.

```sh
npx wrangler secret put INGEST_SECRET
npx wrangler secret put KEY_ENCRYPTION_SECRET
```

Optional tracing (see "Tracing" in the README):

```sh
npx wrangler secret put OTEL_EXPORTER_OTLP_HEADERS   # e.g. x-honeycomb-team=<key>
# and in wrangler.toml [vars]: OTEL_EXPORTER_OTLP_ENDPOINT = "https://api.honeycomb.io"
```

## 5. Deploy the Worker

```sh
npx wrangler deploy
```

The deployed URL (`https://tokenwise-proxy.<subdomain>.workers.dev`) is the base
URL clients point their SDKs at.

## 6. Give the web app KV write access

The dashboard writes project config and key lookups to CONFIG_KV over the
Cloudflare REST API. Set `CF_ACCOUNT_ID`, `CF_KV_NAMESPACE_ID` (the CONFIG_KV
id) and `CF_API_TOKEN` in the web app's environment and redeploy it.

For least privilege, use a KV-only token for `CF_API_TOKEN` and keep the broader
deploy token local.

## 7. Smoke test

1. **Config sync.** Create a `twk_` key and set a provider key in the dashboard
   (`/keys`), then `npx wrangler kv key list --binding CONFIG_KV` and confirm the
   key record is there.
2. **Proxying.** Point an OpenAI or Anthropic client at the Worker URL with the
   `twk_` key and confirm a normal completion comes back.
3. **Ledger loop.** Check `/dashboard` and `/savings` show the new
   `ledger_events` row. A 401 from `/api/ingest` means the ingest secrets differ
   between the web app and the Worker.

## Notes

- Keep `CACHE_KV` separate from `CONFIG_KV`: config is small and long-lived, the
  response cache is high-churn with TTLs.
- `KEY_ENCRYPTION_SECRET` is SHA-256'd into the AES-GCM key on both sides.
