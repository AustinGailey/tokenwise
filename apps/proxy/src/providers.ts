import type { Provider, Usage } from "@tokenwise/shared";

export const PROVIDER_BASE: Record<Provider, string> = {
  openai: "https://api.openai.com",
  anthropic: "https://api.anthropic.com",
};

/** Infer provider from the incoming path. */
export function detectProvider(path: string): Provider | null {
  if (path.startsWith("/v1/messages")) return "anthropic";
  if (path.startsWith("/v1/chat/completions") || path.startsWith("/v1/responses"))
    return "openai";
  return null;
}

/** Upstream base URL: env override if set, otherwise the provider's API. */
export function providerBase(
  provider: Provider,
  env?: { OPENAI_BASE_URL?: string; ANTHROPIC_BASE_URL?: string },
): string {
  const override = provider === "openai" ? env?.OPENAI_BASE_URL : env?.ANTHROPIC_BASE_URL;
  return (override || PROVIDER_BASE[provider]).replace(/\/+$/, "");
}

/** Build the upstream request with the client's BYOK provider key. */
export function upstreamRequest(
  provider: Provider,
  path: string,
  body: string | null,
  original: Request,
  providerKey: string,
  env?: { OPENAI_BASE_URL?: string; ANTHROPIC_BASE_URL?: string },
): Request {
  const url = providerBase(provider, env) + path;
  const headers = new Headers();
  headers.set("content-type", "application/json");
  if (provider === "anthropic") {
    headers.set("x-api-key", providerKey);
    headers.set(
      "anthropic-version",
      original.headers.get("anthropic-version") ?? "2023-06-01",
    );
  } else {
    headers.set("authorization", `Bearer ${providerKey}`);
  }
  return new Request(url, { method: original.method, headers, body });
}

/** Normalize provider usage blocks into our Usage shape. */
export function parseUsage(provider: Provider, json: any): Usage {
  if (provider === "anthropic") {
    const u = json?.usage ?? {};
    return {
      inputTokens: u.input_tokens ?? 0,
      cachedInputTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
    };
  }
  const u = json?.usage ?? {};
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    // OpenAI's prompt_tokens INCLUDES cached tokens; split them out.
    inputTokens: Math.max(0, (u.prompt_tokens ?? 0) - cached),
    cachedInputTokens: cached,
    cacheWriteTokens: 0,
    outputTokens: u.completion_tokens ?? 0,
  };
}

export function extractModel(json: any, body: any): string {
  return json?.model ?? body?.model ?? "unknown";
}
