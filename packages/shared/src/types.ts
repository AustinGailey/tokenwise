export type Provider = "openai" | "anthropic";

export interface ModelPricing {
  /** USD per 1M input tokens */
  input: number;
  /** USD per 1M cached/read input tokens (provider prompt-cache hit) */
  cachedInput: number;
  /** USD per 1M cache-write tokens (Anthropic charges 1.25x input; OpenAI 0) */
  cacheWrite: number;
  /** USD per 1M output tokens */
  output: number;
}

export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}

/** One row in the verified-savings ledger. */
export interface LedgerEvent {
  id: string;
  projectId: string;
  apiKeyId: string;
  provider: Provider;
  model: string;
  ts: string; // ISO timestamp
  /** What the client actually paid (after caching/L1) in USD */
  paidUsd: number;
  /** What they would have paid with zero optimization in USD */
  wouldHavePaidUsd: number;
  savedUsd: number;
  /** Which levers fired on this request */
  levers: Array<"l1_cache_hit" | "prompt_cache_read" | "prompt_cache_write">;
  usage: Usage;
  latencyMs: number;
  /** Optional client-supplied attribution tag, e.g. feature or end-customer */
  tag?: string;
  status: number;
}

export interface ProjectConfig {
  projectId: string;
  /** L1 exact-match response cache opt-in */
  l1Enabled: boolean;
  l1TtlSeconds: number;
  /** Auto prompt-cache injection (Anthropic cache_control) */
  promptCacheEnabled: boolean;
  /** Provider API keys (BYOK), stored encrypted at rest */
  providerKeys: Partial<Record<Provider, string>>;
}
