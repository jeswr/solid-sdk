// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import {
  abortable,
  checkAbort,
  type FetchTransport,
  isPositiveInteger,
  isRecord,
  mediaType,
  readUtf8,
  sseEvents,
} from "./protocol.js";

export type { FetchTransport } from "./protocol.js";

export interface SampleMessage {
  role: "user" | "assistant";
  content: string;
}

export interface SampleTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly execute: (input: Record<string, unknown>) => Promise<unknown>;
}

export interface SampleOptions {
  tools: SampleTool[];
  cache?: boolean;
  onText?: (event: { text: string }) => void;
  signal?: AbortSignal;
}

export type SampleFn = (
  input: SampleMessage[],
  options: SampleOptions,
) => Promise<{ text: string }>;

/** Default Anthropic Messages model. The hosting proxy must allow the selected model. */
export const DEFAULT_MODEL = "claude-sonnet-5-5";

export interface ProxySampleOptions {
  endpoint: string | URL;
  model?: string;
  system?: string;
  maxTokens?: number;
  maxTurns?: number;
  stream?: boolean;
  sessionToken?: string;
  signal?: AbortSignal;
  fetch: FetchTransport;
}

type Block = Record<string, unknown>;
type EmitText = (text: string) => void;
type Message = { role: SampleMessage["role"]; content: string | Block[] };

class SampleError extends Error {}

function invalidMessage(): never {
  throw new SampleError("Invalid model response.");
}

function textIn(block: Block): string {
  if (block.type !== "text") return "";
  if (typeof block.text !== "string") return invalidMessage();
  return block.text;
}

async function readJson(response: Response, emit: EmitText, signal?: AbortSignal) {
  if (!response.body) return invalidMessage();
  const value: unknown = JSON.parse(await readUtf8(response.body, signal));
  if (!isRecord(value) || !Array.isArray(value.content) || !value.content.every(isRecord)) {
    return invalidMessage();
  }
  for (const block of value.content) emit(textIn(block));
  return { content: value.content as Block[], stopReason: value.stop_reason };
}

async function readStream(response: Response, emit: EmitText, signal?: AbortSignal) {
  if (!response.body) return invalidMessage();
  const content: Block[] = [];
  const open = new Map<number, string[]>();
  let started = false;
  let stopReason: unknown;

  for await (const event of sseEvents(response.body, signal)) {
    checkAbort(signal);
    switch (event.type) {
      case "error":
        throw new SampleError("Model stream failed.");
      case "message_start":
        if (started) return invalidMessage();
        started = true;
        break;
      case "content_block_start": {
        const block = event.content_block;
        if (!started || event.index !== content.length || !isRecord(block)) return invalidMessage();
        open.set(content.length, []);
        content.push(block);
        emit(textIn(block));
        break;
      }
      case "content_block_delta": {
        const index = event.index;
        if (typeof index !== "number" || !isRecord(event.delta)) return invalidMessage();
        const fragments = open.get(index);
        const block = content[index];
        if (!fragments || !block) return invalidMessage();
        if (event.delta.type === "text_delta" && block.type === "text") {
          if (typeof event.delta.text !== "string") return invalidMessage();
          block.text = textIn(block) + event.delta.text;
          emit(event.delta.text);
        }
        // Thinking blocks go back unchanged in the next turn, so keep text and signature.
        if (event.delta.type === "thinking_delta" && block.type === "thinking") {
          if (typeof event.delta.thinking !== "string" || typeof block.thinking !== "string")
            return invalidMessage();
          block.thinking += event.delta.thinking;
        }
        if (event.delta.type === "signature_delta" && block.type === "thinking") {
          if (typeof event.delta.signature !== "string" || typeof block.signature !== "string")
            return invalidMessage();
          block.signature += event.delta.signature;
        }
        if (event.delta.type === "input_json_delta" && block.type === "tool_use") {
          if (typeof event.delta.partial_json !== "string") return invalidMessage();
          fragments.push(event.delta.partial_json);
        }
        break;
      }
      case "content_block_stop": {
        const index = event.index;
        if (typeof index !== "number") return invalidMessage();
        const fragments = open.get(index);
        const block = content[index];
        if (!fragments || !block) return invalidMessage();
        if (fragments.length > 0) block.input = JSON.parse(fragments.join(""));
        if (block.type === "thinking" && (typeof block.signature !== "string" || !block.signature))
          return invalidMessage();
        open.delete(index);
        break;
      }
      case "message_delta":
        if (isRecord(event.delta) && typeof event.delta.stop_reason === "string") {
          stopReason = event.delta.stop_reason;
        }
        break;
      case "message_stop":
        if (!started || open.size !== 0 || stopReason === undefined) return invalidMessage();
        return { content, stopReason };
    }
  }
  return invalidMessage();
}

function toolCalls(content: Block[]) {
  const calls = content.filter((block) => block.type === "tool_use");
  const ids = new Set();
  if (calls.length === 0) return invalidMessage();
  return calls.map(({ id, name, input }) => {
    if (
      typeof id !== "string" ||
      !id ||
      ids.has(id) ||
      typeof name !== "string" ||
      input === undefined
    ) {
      return invalidMessage();
    }
    ids.add(id);
    // The app owns input validation. Preserve even schema-invalid values for its validator.
    return { id, name, input: input as Record<string, unknown> };
  });
}

async function toolResult(
  id: string,
  tool: SampleTool | undefined,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Block> {
  checkAbort(signal);
  const result = { type: "tool_result", tool_use_id: id };
  if (!tool) return { ...result, content: "Tool is unavailable.", is_error: true };
  try {
    const output = await abortable(tool.execute(input), signal);
    checkAbort(signal);
    return { ...result, content: JSON.stringify(output) ?? "null" };
  } catch {
    checkAbort(signal);
    return { ...result, content: "Tool execution failed.", is_error: true };
  }
}

export function createProxySample(options: ProxySampleOptions): SampleFn {
  const {
    endpoint,
    model = DEFAULT_MODEL,
    system,
    // Thinking counts toward max_tokens; the Errand proxy caps requests at 2,048.
    maxTokens = 2048,
    maxTurns = 8,
    stream = true,
    sessionToken,
    signal: factorySignal,
    fetch: send,
  } = options;
  if (!isPositiveInteger(maxTokens) || !isPositiveInteger(maxTurns)) {
    throw new Error("Invalid model sampling limits.");
  }
  if (typeof send !== "function") throw new Error("Model sampling requires a fetch transport.");

  return async (input, { tools, cache, onText, signal: requestSignal }) => {
    const signal =
      factorySignal && requestSignal
        ? AbortSignal.any([factorySignal, requestSignal])
        : (factorySignal ?? requestSignal);
    try {
      checkAbort(signal);
      const emit: EmitText = (text) => {
        checkAbort(signal);
        if (text) onText?.({ text });
      };
      const messages: Message[] = [...input];
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      const cacheControl = { type: "ephemeral" };
      const definitions = tools.map(({ name, description, inputSchema }, index) => ({
        name,
        description,
        input_schema: inputSchema,
        ...(cache && index === tools.length - 1 ? { cache_control: cacheControl } : {}),
      }));
      const systemPrompt =
        system === undefined || !cache
          ? system
          : [{ type: "text", text: system, cache_control: cacheControl }];

      for (let turn = 0; turn < maxTurns; turn++) {
        checkAbort(signal);
        const response = await abortable(
          send(endpoint, {
            method: "POST",
            credentials: "omit",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
            },
            body: JSON.stringify({
              model,
              messages,
              max_tokens: maxTokens,
              stream,
              ...(definitions.length > 0 ? { tools: definitions } : {}),
              ...(systemPrompt === undefined ? {} : { system: systemPrompt }),
            }),
            signal,
          }),
          signal,
        );
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          throw new SampleError(`Model request failed (${response.status}).`);
        }
        const { content, stopReason } = await (mediaType(response.headers) === "text/event-stream"
          ? readStream(response, emit, signal)
          : readJson(response, emit, signal));
        checkAbort(signal);
        if (stopReason === "end_turn") return { text: content.map(textIn).join("") };
        if (stopReason !== "tool_use") throw new SampleError("Model turn ended before completion.");
        if (turn + 1 === maxTurns) break;

        const results: Block[] = [];
        for (const { id, name, input: args } of toolCalls(content)) {
          results.push(await toolResult(id, byName.get(name), args, signal));
        }
        messages.push({ role: "assistant", content }, { role: "user", content: results });
      }
      throw new SampleError("Model turn limit reached.");
    } catch (error) {
      checkAbort(signal);
      if (error instanceof SampleError) throw error;
      throw new Error("Model request failed.");
    }
  };
}
