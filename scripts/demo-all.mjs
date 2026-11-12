#!/usr/bin/env node
/** Run the whole local demo in one process: setup, mock upstream, proxy, requests, teardown. */
import { spawn, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;
const children = [];
const stop = () => children.forEach((c) => c.kill("SIGTERM"));
process.on("exit", stop);
process.on("SIGINT", () => process.exit(130));

async function waitFor(url, name) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${name} did not start (${url})`);
}

execFileSync(node, [join(root, "scripts", "demo-setup.mjs")], { stdio: "inherit" });

children.push(
  spawn(node, [join(root, "scripts", "mock-upstream.mjs")], {
    stdio: "ignore",
    env: { ...process.env, MOCK_QUIET: "1" },
  }),
);
await waitFor("http://127.0.0.1:8788/health", "mock upstream");

const wrangler = join(root, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
children.push(
  spawn(wrangler, ["dev", "--port", "8787"], {
    cwd: join(root, "apps", "proxy"),
    stdio: "ignore",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  }),
);
await waitFor("http://127.0.0.1:8787/health", "proxy");

try {
  execFileSync(node, [join(root, "scripts", "demo.mjs")], { stdio: "inherit" });
} finally {
  stop();
}
