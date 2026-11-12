import type { Env } from "./env.ts";
import type { LedgerEvent } from "@tokenwise/shared";

/**
 * Fire-and-forget ledger event emission via ctx.waitUntil.
 * Events POST to the web app's /api/ingest route (service-role insert).
 * Losing a ledger event must NEVER affect the client's request.
 */
export function emitLedgerEvent(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
  event: Omit<LedgerEvent, "id">,
): void {
  ctx.waitUntil(
    fetch(env.INGEST_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ingest-secret": env.INGEST_SECRET,
      },
      body: JSON.stringify(event),
    }).catch(() => {
      // Swallow — ledger loss is acceptable, request failure is not.
      // TODO(fast-follow): dead-letter to a Queue for replay.
    }),
  );
}
