import type { Env } from "./env.ts";

/**
 * L1 exact-match response cache.
 *
 * Safety rules:
 * - Opt-in only (project config + per-request override header `x-tokenwise-cache`)
 * - Never cache: streaming requests, temperature > 0 requests (non-deterministic
 *   intent), tool-use responses, or non-200 responses.
 * - Key = SHA-256 of provider + normalized JSON body (sorted keys).
 */

export async function l1Key(provider: string, body: any): Promise<string> {
  const normalized = stableStringify({ provider, body });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalized),
  );
  return (
    "l1:" +
    [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
  );
}

export function l1Eligible(body: any, override: string | null): boolean {
  if (override === "off") return false;
  if (body?.stream === true) return false;
  if (typeof body?.temperature === "number" && body.temperature > 0) return false;
  return true;
}

export interface CachedResponse {
  json: any;
  status: number;
  model: string;
  usage: any;
  cachedAt: string;
}

export async function l1Get(env: Env, key: string): Promise<CachedResponse | null> {
  const hit = await env.CACHE_KV.get(key, "json");
  return (hit as CachedResponse) ?? null;
}

export async function l1Put(
  env: Env,
  key: string,
  value: CachedResponse,
  ttlSeconds: number,
): Promise<void> {
  await env.CACHE_KV.put(key, JSON.stringify(value), {
    expirationTtl: Math.max(60, ttlSeconds),
  });
}

/** Deterministic JSON stringify (sorted object keys) for stable cache keys. */
export function stableStringify(x: any): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  if (Array.isArray(x)) return "[" + x.map(stableStringify).join(",") + "]";
  return (
    "{" +
    Object.keys(x)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + stableStringify(x[k]))
      .join(",") +
    "}"
  );
}
