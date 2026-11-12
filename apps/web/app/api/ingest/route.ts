import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";

/**
 * Ledger event ingest — called by the proxy worker (fire-and-forget).
 * Auth: shared secret header. Inserts bypass RLS via service role.
 */
export async function POST(req: NextRequest) {
  if (req.headers.get("x-ingest-secret") !== process.env.INGEST_SECRET) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const e = await req.json();
  const db = serviceClient();

  const { error } = await db.from("ledger_events").insert({
    project_id: e.projectId,
    api_key_id: e.apiKeyId,
    ts: e.ts,
    provider: e.provider,
    model: e.model,
    status: e.status,
    latency_ms: e.latencyMs,
    paid_usd: e.paidUsd,
    would_have_paid_usd: e.wouldHavePaidUsd,
    saved_usd: e.savedUsd,
    levers: e.levers,
    input_tokens: e.usage?.inputTokens ?? 0,
    cached_input_tokens: e.usage?.cachedInputTokens ?? 0,
    cache_write_tokens: e.usage?.cacheWriteTokens ?? 0,
    output_tokens: e.usage?.outputTokens ?? 0,
    tag: e.tag ?? null,
  });

  if (error) {
    console.error("ingest insert failed", error);
    return NextResponse.json({ error: "insert failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
