import type { Provider, Usage } from "@tokenwise/shared";

/**
 * Streaming usage accounting.
 *
 * Anthropic SSE: `message_start` carries input/cache token counts;
 * `message_delta` carries cumulative output_tokens. Forward all frames verbatim.
 *
 * OpenAI SSE: usage only appears when the request sets
 * `stream_options: {include_usage: true}` — we inject it on the outbound
 * request, then STRIP the usage-only frame (empty `choices`) before it
 * reaches the client if the client didn't ask for it. The client receives
 * exactly the stream shape they requested; we still capture usage.
 */

export interface StreamAccountingResult {
  usage: Usage;
  model: string;
}

/** Inject stream_options.include_usage for OpenAI streams. Returns [body, weInjected]. */
export function injectStreamUsage(body: any): [any, boolean] {
  if (body?.stream !== true) return [body, false];
  if (body.stream_options?.include_usage) return [body, false];
  return [{ ...body, stream_options: { ...body.stream_options, include_usage: true } }, true];
}

/**
 * Pipe an upstream SSE body to the client while parsing usage frames.
 * Calls `onComplete` with parsed usage after the stream ends.
 */
export function accountedStream(
  upstream: ReadableStream<Uint8Array>,
  provider: Provider,
  stripUsageFrame: boolean,
  onComplete: (result: StreamAccountingResult) => void,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let model = "unknown";
  const usage: Usage = {
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
  };

  function handleData(json: any): "forward" | "drop" {
    if (json?.model) model = json.model;

    if (provider === "anthropic") {
      if (json?.type === "message_start" && json.message?.usage) {
        const u = json.message.usage;
        usage.inputTokens = u.input_tokens ?? 0;
        usage.cachedInputTokens = u.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
      }
      if (json?.type === "message_delta" && json.usage?.output_tokens != null) {
        usage.outputTokens = json.usage.output_tokens; // cumulative
      }
      return "forward";
    }

    // OpenAI
    if (json?.usage) {
      const cached = json.usage.prompt_tokens_details?.cached_tokens ?? 0;
      usage.inputTokens = Math.max(0, (json.usage.prompt_tokens ?? 0) - cached);
      usage.cachedInputTokens = cached;
      usage.outputTokens = json.usage.completion_tokens ?? 0;
      // The injected usage-only frame has an empty choices array.
      if (stripUsageFrame && Array.isArray(json.choices) && json.choices.length === 0) {
        return "drop";
      }
    }
    return "forward";
  }

  /** Process complete SSE lines in the buffer; returns bytes to forward. */
  function processBuffer(flush: boolean): string {
    let out = "";
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx + 1);
      buffer = buffer.slice(idx + 1);
      out += filterLine(line);
    }
    if (flush && buffer.length > 0) {
      out += filterLine(buffer);
      buffer = "";
    }
    return out;
  }

  function filterLine(line: string): string {
    const trimmed = line.trim();
    if (trimmed.startsWith("data:")) {
      const payload = trimmed.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        try {
          if (handleData(JSON.parse(payload)) === "drop") return "";
        } catch {
          /* partial/non-JSON frame: forward as-is */
        }
      }
    }
    return line;
  }

  const reader = upstream.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        const rest = processBuffer(true);
        if (rest) controller.enqueue(encoder.encode(rest));
        controller.close();
        onComplete({ usage, model });
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      const out = processBuffer(false);
      if (out) controller.enqueue(encoder.encode(out));
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {});
    },
  });
}
