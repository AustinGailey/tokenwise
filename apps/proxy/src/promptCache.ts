/**
 * Auto prompt-cache enablement.
 *
 * Anthropic: caching is explicit — we inject `cache_control: {type:"ephemeral"}`
 * breakpoints if the client hasn't set any. Strategy: mark the system prompt
 * and the last tool definition (the stable prefix), which makes every
 * subsequent call with the same prefix bill those tokens at 10% of input rate.
 *
 * OpenAI: caching is automatic for prompts >1024 tokens with identical
 * prefixes — nothing to inject. (Future lever: prefix-reordering to maximize
 * hit rate; tracked as a fast-follow.)
 *
 * Returns [possiblyModifiedBody, didInject].
 */
export function injectAnthropicCacheControl(body: any): [any, boolean] {
  if (!body || typeof body !== "object") return [body, false];

  const hasExisting = JSON.stringify(body).includes('"cache_control"');
  if (hasExisting) return [body, false];

  let injected = false;
  const out = { ...body };

  // 1) System prompt — normalize string form to block form and mark it.
  if (typeof out.system === "string" && out.system.length > 0) {
    out.system = [
      { type: "text", text: out.system, cache_control: { type: "ephemeral" } },
    ];
    injected = true;
  } else if (Array.isArray(out.system) && out.system.length > 0) {
    out.system = out.system.map((blk: any, i: number) =>
      i === out.system.length - 1
        ? { ...blk, cache_control: { type: "ephemeral" } }
        : blk,
    );
    injected = true;
  }

  // 2) Tool definitions — mark the last tool so the whole tool block caches.
  if (Array.isArray(out.tools) && out.tools.length > 0) {
    out.tools = out.tools.map((t: any, i: number) =>
      i === out.tools.length - 1
        ? { ...t, cache_control: { type: "ephemeral" } }
        : t,
    );
    injected = true;
  }

  return [out, injected];
}
