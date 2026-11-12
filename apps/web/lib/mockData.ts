/**
 * Demo/dev data so the dashboard renders before Supabase is wired up.
 * Every figure in this file is INVENTED for layout purposes. None of it was
 * measured. Real numbers come from ledger_events; see NUMBERS.md.
 */

export interface DayPoint {
  day: string;
  paidUsd: number;
  savedUsd: number;
}

export const last14Days: DayPoint[] = [
  { day: "May 30", paidUsd: 41.2, savedUsd: 12.1 },
  { day: "May 31", paidUsd: 38.7, savedUsd: 13.4 },
  { day: "Jun 01", paidUsd: 52.3, savedUsd: 19.8 },
  { day: "Jun 02", paidUsd: 48.9, savedUsd: 22.5 },
  { day: "Jun 03", paidUsd: 44.1, savedUsd: 25.3 },
  { day: "Jun 04", paidUsd: 50.6, savedUsd: 28.9 },
  { day: "Jun 05", paidUsd: 39.8, savedUsd: 26.7 },
  { day: "Jun 06", paidUsd: 36.2, savedUsd: 24.1 },
  { day: "Jun 07", paidUsd: 47.4, savedUsd: 31.6 },
  { day: "Jun 08", paidUsd: 45.0, savedUsd: 33.2 },
  { day: "Jun 09", paidUsd: 42.8, savedUsd: 35.8 },
  { day: "Jun 10", paidUsd: 40.3, savedUsd: 36.4 },
  { day: "Jun 11", paidUsd: 43.7, savedUsd: 38.9 },
  { day: "Jun 12", paidUsd: 21.4, savedUsd: 19.2 },
];

export const modelBreakdown = [
  { model: "claude-sonnet-4-6", provider: "anthropic", requests: 18432, paidUsd: 312.4, savedUsd: 201.7 },
  { model: "gpt-4o-mini", provider: "openai", requests: 51201, paidUsd: 88.2, savedUsd: 34.5 },
  { model: "claude-haiku-4-5", provider: "anthropic", requests: 9914, paidUsd: 41.8, savedUsd: 38.2 },
  { model: "gpt-4.1", provider: "openai", requests: 2210, paidUsd: 109.6, savedUsd: 21.9 },
];

export const savingsOpportunities = [
  {
    title: "Enable L1 cache on /support-bot route",
    detail: "31% of requests on this tag are exact duplicates. Estimated $84/mo recoverable.",
    estUsdMo: 84,
    effort: "1 click",
  },
  {
    title: "Stable system prompt detected on gpt-4.1 traffic",
    detail: "Reorder dynamic content after the static prefix to unlock OpenAI automatic caching. Estimated $63/mo.",
    estUsdMo: 63,
    effort: "Code change",
  },
  {
    title: "Model downgrade candidate: classification calls on claude-sonnet-4-6",
    detail: "4.2k requests/mo average 180 output tokens with constrained JSON output — claude-haiku handles this at 1/3 cost. Estimated $51/mo.",
    estUsdMo: 51,
    effort: "Config",
  },
];
