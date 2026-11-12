/**
 * Server-side crypto matching the proxy's format exactly:
 * - twk_ keys hashed with SHA-256 (hex)
 * - provider keys AES-GCM encrypted as base64(iv).base64(ciphertext),
 *   key derived as SHA-256(secret)
 */

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateTokenwiseKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return "twk_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function encryptProviderKey(
  plaintext: string,
  secret: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  const key = await crypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "encrypt",
  ]);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return toB64(iv) + "." + toB64(new Uint8Array(ct));
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
