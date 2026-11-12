import { getPricing } from "./pricing.ts";
import type { Provider, Usage } from "./types.ts";

const M = 1_000_000;

/** Actual cost paid given provider-reported usage (caching discounts applied). */
export function actualCost(provider: Provider, model: string, u: Usage): number {
  const p = getPricing(provider, model);
  return (
    (u.inputTokens / M) * p.input +
    (u.cachedInputTokens / M) * p.cachedInput +
    (u.cacheWriteTokens / M) * p.cacheWrite +
    (u.outputTokens / M) * p.output
  );
}

/**
 * Counterfactual: what this request would have cost with zero optimization —
 * all input tokens (incl. cached + cache-write) billed at full input rate.
 */
export function wouldHavePaid(provider: Provider, model: string, u: Usage): number {
  const p = getPricing(provider, model);
  const allInput = u.inputTokens + u.cachedInputTokens + u.cacheWriteTokens;
  return (allInput / M) * p.input + (u.outputTokens / M) * p.output;
}

/**
 * Savings for an L1 cache hit: the entire would-have-paid amount, since no
 * provider call was made. `u` is the usage from the original cached response.
 */
export function l1HitSavings(provider: Provider, model: string, u: Usage): number {
  return wouldHavePaid(provider, model, u);
}

export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
