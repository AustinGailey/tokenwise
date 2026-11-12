import type { ModelPricing, Provider } from "./types.ts";

/**
 * Model pricing snapshot (USD per 1M tokens), entered June 2026. Check it
 * against the providers' current price pages before relying on the dollar
 * figures; the ledger is only as accurate as this table.
 * cachedInput: Anthropic = 10% of input (90% discount); OpenAI = 50% of input.
 * cacheWrite: Anthropic charges 1.25x input for 5-min cache writes; OpenAI free.
 *
 * NOTE: This table is the single source of truth for cost math. Keep it updated —
 * provider pricing changes are a tracked product risk. Unknown models fall back
 * to `DEFAULT_PRICING` per provider so the ledger never silently drops events.
 */
export const PRICING: Record<Provider, Record<string, ModelPricing>> = {
  anthropic: {
    "claude-opus-4-8":              { input: 15.0, cachedInput: 1.5,   cacheWrite: 18.75, output: 75.0 },
    "claude-sonnet-4-6":            { input: 3.0,  cachedInput: 0.3,   cacheWrite: 3.75,  output: 15.0 },
    "claude-haiku-4-5-20251001":    { input: 1.0,  cachedInput: 0.1,   cacheWrite: 1.25,  output: 5.0 },
  },
  openai: {
    "gpt-4.1":      { input: 2.0,  cachedInput: 1.0,   cacheWrite: 0, output: 8.0 },
    "gpt-4.1-mini": { input: 0.4,  cachedInput: 0.2,   cacheWrite: 0, output: 1.6 },
    "gpt-4o":       { input: 2.5,  cachedInput: 1.25,  cacheWrite: 0, output: 10.0 },
    "gpt-4o-mini":  { input: 0.15, cachedInput: 0.075, cacheWrite: 0, output: 0.6 },
  },
};

export const DEFAULT_PRICING: Record<Provider, ModelPricing> = {
  anthropic: { input: 3.0, cachedInput: 0.3, cacheWrite: 3.75, output: 15.0 },
  openai: { input: 2.0, cachedInput: 1.0, cacheWrite: 0, output: 8.0 },
};

export function getPricing(provider: Provider, model: string): ModelPricing {
  const table = PRICING[provider];
  if (table[model]) return table[model];
  // Prefix match handles dated/versioned model ids (e.g. "gpt-4o-2024-11-20").
  // Longest prefix wins, so "gpt-4o-mini-2024-07-18" prices as gpt-4o-mini,
  // not gpt-4o.
  let best: string | null = null;
  for (const key of Object.keys(table)) {
    if (model.startsWith(key) && (best === null || key.length > best.length)) best = key;
  }
  return best ? table[best]! : DEFAULT_PRICING[provider];
}
