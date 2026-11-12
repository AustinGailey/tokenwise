#!/usr/bin/env node
/**
 * Prepare the local demo:
 *   1. write apps/proxy/.dev.vars (local-only values, gitignored) if missing
 *   2. reset the local KV store (apps/proxy/.wrangler/state) and seed CONFIG_KV
 *      with one demo project + API key
 *
 * Nothing here talks to Cloudflare: `wrangler kv key put --local` writes to
 * the on-disk store under apps/proxy/.wrangler that `wrangler dev` reads.
 */
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const proxyDir = join(root, "apps", "proxy");
const devVarsPath = join(proxyDir, ".dev.vars");

export const DEMO_KEY = "twk_local_demo";
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT ?? 8788}`;

const DEV_VARS = `# Local demo values written by scripts/demo-setup.mjs. Not secrets; never deploy them.
INGEST_URL=${MOCK}/api/ingest
INGEST_SECRET=local-ingest-secret
KEY_ENCRYPTION_SECRET=local-encryption-secret
OPENAI_BASE_URL=${MOCK}
ANTHROPIC_BASE_URL=${MOCK}
OTEL_EXPORTER_OTLP_ENDPOINT=${MOCK}
OTEL_SERVICE_NAME=tokenwise-proxy
`;

if (!existsSync(devVarsPath)) {
  writeFileSync(devVarsPath, DEV_VARS);
  console.log("wrote apps/proxy/.dev.vars");
} else {
  console.log("apps/proxy/.dev.vars exists, leaving it alone");
}

const secret = /^KEY_ENCRYPTION_SECRET=(.*)$/m.exec(readFileSync(devVarsPath, "utf8"))?.[1]?.trim();
if (!secret) throw new Error("KEY_ENCRYPTION_SECRET missing from apps/proxy/.dev.vars");

/** Same scheme as apps/proxy/src/auth.ts: AES-GCM, key = SHA-256(secret), "b64(iv).b64(ct)". */
async function encrypt(plaintext) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const material = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  const key = await webcrypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt"]);
  const ct = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  return Buffer.from(iv).toString("base64") + "." + Buffer.from(ct).toString("base64");
}

const record = {
  apiKeyId: "demo-key",
  config: {
    projectId: "demo-project",
    l1Enabled: true,
    l1TtlSeconds: 3600,
    promptCacheEnabled: true,
    providerKeys: {
      openai: await encrypt("mock-openai-key"),
      anthropic: await encrypt("mock-anthropic-key"),
    },
  },
};

// Start from an empty local KV so the L1 response cache is cold and runs are repeatable.
rmSync(join(proxyDir, ".wrangler", "state"), { recursive: true, force: true });

const kvKey = "key:" + createHash("sha256").update(DEMO_KEY).digest("hex");
const wrangler = join(root, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
execFileSync(
  wrangler,
  ["kv", "key", "put", "--local", "--binding", "CONFIG_KV", kvKey, JSON.stringify(record)],
  { cwd: proxyDir, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
);
console.log(`seeded local CONFIG_KV: project "demo-project", API key ${DEMO_KEY}`);
