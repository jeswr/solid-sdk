// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { guardedFetch } from "@jeswr/guarded-fetch";
import { z } from "zod";
import { type ResponseStream, readInto, responseStream, STREAM_LIMIT } from "./openai-stream.js";
import {
  type ConversationProgress,
  GatewayError,
  type GatewayFailure,
  type GatewayOptions,
  type ModelCall,
} from "./types.js";

const origins = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
} as const;
export const ORIGINS: ReadonlySet<string> = new Set(Object.values(origins));
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const usageSchema = z.object({
  input_tokens: count,
  output_tokens: count,
  cache_creation_input_tokens: count.nullish(),
  cache_read_input_tokens: count.nullish(),
});
export type Usage = z.infer<typeof usageSchema>;
export function anthropicInputTokens(usage: Usage): number {
  return (
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  );
}
export const limitsSchema = z.object({
  provider: z.enum(["anthropic", "openai"]),
  model: z.string().trim().min(1).max(200),
  account: z.string().min(1),
  maxTokens: z.number().int().min(1).max(128000),
  maxRetries: z.number().int().min(0).max(3).default(0),
  maxTurns: z.number().int().min(1).max(32).default(8),
  timeoutMs: z.number().int().min(1).max(300000).default(60000),
  effort: z.enum(["low", "medium", "high"]).optional(),
});
export function configuration(options: GatewayOptions) {
  const limits = limitsSchema.parse(options);
  const origin = origins[limits.provider];
  const url = new URL(options.baseURL ?? origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("Model gateway origin is not allowed");
  return { ...limits, origin };
}
export type Configuration = ReturnType<typeof configuration>;

export function record(
  config: Configuration,
  context: ModelCall["context"],
  usage: Usage | undefined,
  toolCalls: number,
  latencyMs: number,
  retries: number,
  failed = false,
  refused = false,
): ModelCall {
  const call = {
    id: `urn:uuid:${crypto.randomUUID()}`,
    context,
    provider: config.provider,
    model: config.model,
    toolCalls,
    latencyMs: Math.max(0, latencyMs),
    retries,
    ...(failed ? { failed: true as const } : {}),
    ...(refused ? { refused: true as const } : {}),
  };
  if (!usage) return call;
  const input = config.provider === "anthropic" ? anthropicInputTokens(usage) : usage.input_tokens;
  return {
    ...call,
    tokens: { input, output: usage.output_tokens },
    inputTokens: input,
    outputTokens: usage.output_tokens,
  };
}

/** The reason an inner gateway failure already carries; anything else is `unavailable`. */
export function failureOf(error: unknown): GatewayFailure {
  return error instanceof GatewayError ? error.reason : "unavailable";
}
/** Only the status is used: provider error text can echo prompts or credentials. */
function failure(status: number): GatewayFailure {
  if (status === 401 || status === 403) return "key-refused";
  if (status === 402) return "billing";
  if (status === 404) return "model-not-found";
  if (status === 429) return "rate-limited";
  return [400, 413, 415, 422].includes(status) ? "request-refused" : "unavailable";
}

/**
 * Claude Opus 5.6 refuses every request from an account without 30-day retention, with a 400 like
 * any other. Only this yes or no leaves the provider's text; the text itself is dropped.
 */
export const needsRetention = (text: string): boolean =>
  /must have data retention enabled/i.test(text);

const EVENTS = "text/event-stream";
const mediaType = (response: Response) =>
  String(response.headers.get("content-type")).replace(/;.*$/s, "").trim().toLowerCase();

export function transport(options: GatewayOptions, config: Configuration) {
  const own = options.fetch;
  type Init = Parameters<NonNullable<typeof own>>[1];
  const send = (url: string, init: Init, stream: ResponseStream | undefined) => {
    if (own) return own(url, init);
    return guardedFetch(url, {
      ...init,
      maxRedirects: 0,
      timeoutMs: config.timeoutMs,
      ...(stream && {
        maxBytes: STREAM_LIMIT,
        onResponseChunk: (chunk: Uint8Array, contentType: string) => {
          if (contentType === EVENTS) stream.write(chunk);
        },
      }),
    });
  };
  const now = options.now ?? Date.now;
  return async (
    body: unknown,
    context: ModelCall["context"],
    calls: ModelCall[],
    /** OpenAI only: ask for the answer in parts, and say what they show. */
    onProgress?: (progress: ConversationProgress) => void,
  ): Promise<unknown> => {
    const start = now();
    let retries = 0;
    let usage: Usage | undefined;
    let toolCalls = 0;
    let failed = false;
    // Nothing is charged before a request is sent, or for one the provider turned down.
    let refused = true;
    try {
      const key = await options.tokens.read(config.account);
      if (!key || /\s/.test(key)) throw new GatewayError();
      const headers =
        config.provider === "openai"
          ? { authorization: `Bearer ${key}`, "content-type": "application/json" }
          : {
              "x-api-key": key,
              "anthropic-version": "2023-06-01",
              "content-type": "application/json",
            };
      while (true) {
        // Unless the provider says no, an attempt may be charged: a lost answer was still written.
        refused = false;
        const url = `${config.origin}/v1/${config.provider === "openai" ? "responses" : "messages"}`;
        const signal = AbortSignal.timeout(config.timeoutMs);
        const init = {
          method: "POST",
          headers,
          body: JSON.stringify(onProgress ? { ...(body as object), stream: true } : body),
          redirect: "error" as const,
          signal,
        };
        const stream: ResponseStream | undefined = onProgress && responseStream(onProgress);
        const response = await send(url, init, stream);
        if (!response.ok) {
          refused = true;
          const retention =
            response.status === 400 &&
            config.provider === "anthropic" &&
            needsRetention(await response.text());
          if (retention) throw new GatewayError([], "data-retention");
          if (!response.bodyUsed) await response.body?.cancel();
          if (retries >= config.maxRetries || (response.status !== 429 && response.status < 500))
            throw new GatewayError([], failure(response.status));
          retries++;
          continue;
        }
        let answer: unknown;
        let completed = true;
        if (stream && mediaType(response) === EVENTS) {
          if (own) await readInto(stream, response, signal);
          ({ completed, response: answer } = stream.end());
        } else answer = await response.json();
        const value = z.object({ usage: usageSchema }).passthrough().parse(answer);
        usage = value.usage;
        const blocks = config.provider === "openai" ? value.output : value.content;
        toolCalls = z
          .array(z.object({ type: z.string() }))
          .parse(blocks)
          .filter((block) => block.type === "function_call" || block.type === "tool_use").length;
        // Counted above: a stream that broke off was still paid for.
        if (!completed) throw new GatewayError();
        return value;
      }
    } catch (error) {
      failed = true;
      throw new GatewayError(calls, failureOf(error));
    } finally {
      calls.push(
        record(
          config,
          context,
          usage,
          toolCalls,
          now() - start,
          retries,
          failed,
          failed && refused,
        ),
      );
    }
  };
}
