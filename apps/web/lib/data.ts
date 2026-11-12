import { isConfigured } from "./config";
import { supabaseServer } from "./supabase-server";
import {
  last14Days,
  modelBreakdown,
  savingsOpportunities,
  type DayPoint,
} from "./mockData";

export interface ModelRow {
  model: string;
  provider: string;
  requests: number;
  paidUsd: number;
  savedUsd: number;
}

export interface DashboardData {
  demo: boolean;
  days: DayPoint[];
  models: ModelRow[];
  totalRequests: number;
}

/** Resolve the signed-in user's first project (single-project MVP). */
export async function currentProjectId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("projects").select("id").limit(1);
  return data?.[0]?.id ?? null;
}

export async function getDashboardData(): Promise<DashboardData> {
  if (!isConfigured()) {
    return {
      demo: true,
      days: last14Days,
      models: modelBreakdown,
      totalRequests: 81757,
    };
  }

  const projectId = await currentProjectId();
  if (!projectId) {
    return { demo: true, days: last14Days, models: modelBreakdown, totalRequests: 81757 };
  }

  const supabase = await supabaseServer();
  const since = new Date(Date.now() - 14 * 86400_000).toISOString();
  const { data: events } = await supabase
    .from("ledger_events")
    .select("ts, provider, model, paid_usd, saved_usd")
    .eq("project_id", projectId)
    .gte("ts", since)
    .order("ts", { ascending: true })
    .limit(50000);

  const rows = events ?? [];
  const byDay = new Map<string, DayPoint>();
  const byModel = new Map<string, ModelRow>();

  for (const e of rows) {
    const day = new Date(e.ts).toLocaleDateString("en-US", {
      month: "short",
      day: "2-digit",
    });
    const d = byDay.get(day) ?? { day, paidUsd: 0, savedUsd: 0 };
    d.paidUsd += Number(e.paid_usd);
    d.savedUsd += Number(e.saved_usd);
    byDay.set(day, d);

    const m =
      byModel.get(e.model) ??
      ({ model: e.model, provider: e.provider, requests: 0, paidUsd: 0, savedUsd: 0 } as ModelRow);
    m.requests += 1;
    m.paidUsd += Number(e.paid_usd);
    m.savedUsd += Number(e.saved_usd);
    byModel.set(e.model, m);
  }

  return {
    demo: false,
    days: [...byDay.values()],
    models: [...byModel.values()].sort((a, b) => b.paidUsd - a.paidUsd),
    totalRequests: rows.length,
  };
}

export interface Opportunity {
  title: string;
  detail: string;
  estUsdMo: number;
  effort: string;
}

/**
 * Savings Report heuristics over recent ledger data.
 * MVP rules; the audit tool will share these.
 */
export async function getSavingsOpportunities(): Promise<{
  demo: boolean;
  opportunities: Opportunity[];
}> {
  if (!isConfigured()) {
    return { demo: true, opportunities: savingsOpportunities };
  }
  const projectId = await currentProjectId();
  if (!projectId) return { demo: true, opportunities: savingsOpportunities };

  const supabase = await supabaseServer();
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data: events } = await supabase
    .from("ledger_events")
    .select("model, provider, paid_usd, levers, input_tokens, cached_input_tokens")
    .eq("project_id", projectId)
    .gte("ts", since)
    .limit(50000);

  const rows = events ?? [];
  const ops: Opportunity[] = [];

  // Rule 1: high uncached-input spend on Anthropic → prompt cache underused
  const anthropicUncached = rows
    .filter((r) => r.provider === "anthropic" && Number(r.cached_input_tokens) === 0)
    .reduce((s, r) => s + Number(r.paid_usd), 0);
  if (anthropicUncached > 5) {
    ops.push({
      title: "Anthropic traffic with 0% prompt-cache hits",
      detail:
        "Requests are paying full input rate. Stable system prompts/tools would bill at 10% after auto cache_control injection — check that promptCache is enabled for this project.",
      estUsdMo: Math.round(anthropicUncached * 0.6),
      effort: "1 toggle",
    });
  }

  // Rule 2: no L1 lever firing at all → likely duplicate-heavy routes uncovered
  const anyL1 = rows.some((r) => (r.levers ?? []).includes("l1_cache_hit"));
  if (!anyL1 && rows.length > 100) {
    ops.push({
      title: "L1 response cache never fires",
      detail:
        "Enable L1 on deterministic routes (temperature 0) to serve exact duplicates for free.",
      estUsdMo: Math.round(rows.reduce((s, r) => s + Number(r.paid_usd), 0) * 0.1),
      effort: "1 click",
    });
  }

  return { demo: false, opportunities: ops };
}
