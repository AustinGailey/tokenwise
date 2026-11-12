/**
 * Sync proxy config to Cloudflare KV via REST API.
 * The proxy never reads Postgres — KV is its entire config plane.
 *
 * Record: key:<sha256(twk key)> → { apiKeyId, config: ProjectConfig }
 *
 * Env: CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID (CONFIG_KV), CF_API_TOKEN
 * (token scope: Workers KV Storage:Edit on the namespace)
 */

import { serviceClient } from "./supabase";
import { encryptProviderKey } from "./crypto";

const API = "https://api.cloudflare.com/client/v4";

function kvUrl(keyName: string): string {
  const acct = process.env.CF_ACCOUNT_ID;
  const ns = process.env.CF_KV_NAMESPACE_ID;
  if (!acct || !ns) throw new Error("Cloudflare KV env vars not configured");
  return `${API}/accounts/${acct}/storage/kv/namespaces/${ns}/values/${encodeURIComponent(keyName)}`;
}

async function cfFetch(url: string, init: RequestInit): Promise<void> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      authorization: `Bearer ${process.env.CF_API_TOKEN}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Cloudflare KV ${init.method} failed: ${res.status} ${await res.text()}`);
  }
}

export async function kvPut(keyName: string, value: unknown): Promise<void> {
  await cfFetch(kvUrl(keyName), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  });
}

export async function kvDelete(keyName: string): Promise<void> {
  await cfFetch(kvUrl(keyName), { method: "DELETE" });
}

/**
 * Rebuild and push KV records for every active key in a project.
 * Called whenever project config, provider keys, or twk keys change.
 */
export async function syncProjectToKV(projectId: string): Promise<void> {
  const db = serviceClient();

  const [{ data: project }, { data: keys }, { data: providerKeys }] =
    await Promise.all([
      db.from("projects").select("*").eq("id", projectId).single(),
      db
        .from("api_keys")
        .select("id, key_hash")
        .eq("project_id", projectId)
        .is("revoked_at", null),
      db
        .from("provider_keys")
        .select("provider, encrypted_key")
        .eq("project_id", projectId),
    ]);

  if (!project) throw new Error("project not found");

  const providerKeyMap: Record<string, string> = {};
  for (const pk of providerKeys ?? []) {
    providerKeyMap[pk.provider] = pk.encrypted_key; // already encrypted at rest
  }

  const config = {
    projectId: project.id,
    l1Enabled: project.l1_enabled,
    l1TtlSeconds: project.l1_ttl_seconds,
    promptCacheEnabled: project.prompt_cache_enabled,
    providerKeys: providerKeyMap,
  };

  await Promise.all(
    (keys ?? []).map((k) =>
      kvPut(`key:${k.key_hash}`, { apiKeyId: k.id, config }),
    ),
  );
}

export { encryptProviderKey };
