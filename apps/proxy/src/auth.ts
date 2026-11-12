import type { Env } from "./env.ts";
import type { ProjectConfig } from "@tokenwise/shared";

/**
 * Tokenwise API key auth.
 *
 * Keys look like `twk_<32 hex>`. KV stores `key:<sha256(fullKey)>` →
 * { apiKeyId, config: ProjectConfig } (synced from Postgres by the web app
 * whenever keys/config change). Provider keys arrive AES-GCM-encrypted;
 * decrypted here with KEY_ENCRYPTION_SECRET.
 */

export interface AuthResult {
  apiKeyId: string;
  config: ProjectConfig;
}

export async function authenticate(env: Env, req: Request): Promise<AuthResult | null> {
  const header =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    req.headers.get("x-api-key");
  if (!header || !header.startsWith("twk_")) return null;

  const hash = await sha256Hex(header);
  const record = await env.CONFIG_KV.get(`key:${hash}`, "json");
  if (!record) return null;

  const { apiKeyId, config } = record as { apiKeyId: string; config: ProjectConfig };

  // Decrypt provider keys in place
  const decrypted: ProjectConfig["providerKeys"] = {};
  for (const [provider, enc] of Object.entries(config.providerKeys ?? {})) {
    if (enc) {
      decrypted[provider as keyof ProjectConfig["providerKeys"]] = await decrypt(
        enc,
        env.KEY_ENCRYPTION_SECRET,
      );
    }
  }
  return { apiKeyId, config: { ...config, providerKeys: decrypted } };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** AES-GCM decrypt. Payload format: base64(iv).base64(ciphertext) */
export async function decrypt(payload: string, secret: string): Promise<string> {
  const [ivB64, dataB64] = payload.split(".");
  if (!ivB64 || !dataB64) throw new Error("bad ciphertext");
  const key = await deriveKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(ivB64) },
    key,
    b64ToBytes(dataB64),
  );
  return new TextDecoder().decode(plain);
}

export async function encrypt(plaintext: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return bytesToB64(iv) + "." + bytesToB64(new Uint8Array(ct));
}

async function deriveKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function bytesToB64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}
