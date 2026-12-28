// AUTHORED-BY Claude Opus 5.6
/**
 * Reads an OpenAI Responses answer that arrives as server-sent events. Only the start of the
 * owner's reply is shown while it is written. What the model may do comes from the finished
 * response alone, which goes through the same checks as an answer that arrives in one piece.
 */
import { z } from "zod";
import { stepOf, textSoFar } from "./progress.js";
import type { ConversationProgress } from "./types.js";

/** Each word comes in an event of its own, so a stream is many times the size of its answer. */
export const STREAM_LIMIT = 16 * 1024 * 1024;

const event = z.object({ type: z.string() }).passthrough();
const added = z.object({
  output_index: z.number().int().nonnegative().optional(),
  item: z.object({ type: z.string(), id: z.string().optional(), name: z.string().optional() }),
});
const delta = z.object({
  output_index: z.number().optional(),
  item_id: z.string().optional(),
  delta: z.unknown(),
});
const finished = z.object({ response: z.record(z.string(), z.unknown()) });
const FINAL = new Set(["response.completed", "response.incomplete", "response.failed"]);

export interface ResponseStream {
  write(chunk: Uint8Array): void;
  /** The finished response, once nothing more will arrive. */
  end(): { completed: boolean; response: Record<string, unknown> };
}

export function responseStream(report: (progress: ConversationProgress) => void): ResponseStream {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let data: string[] = [];
  let result: { completed: boolean; response: Record<string, unknown> } | undefined;
  let done = false;
  let reply: { id: string; index: number; json: string; shown?: string } | undefined;

  function follow(type: string, value: unknown) {
    if (type === "response.output_item.added") {
      reply = undefined;
      const { item, output_index: index } = added.parse(value);
      const progress = item.type === "function_call" && stepOf(item.name ?? "");
      if (!progress) return;
      report(progress);
      // Words are shown only when it is certain which item they belong to.
      if (progress.step === "writing" && item.id && index !== undefined)
        reply = { id: item.id, index, json: "" };
    } else if (type === "response.function_call_arguments.delta") {
      const part = delta.parse(value);
      if (!reply || part.item_id !== reply.id || part.output_index !== reply.index) return;
      reply.json += z.string().parse(part.delta);
      const text = textSoFar(reply.json);
      if (text === undefined || text === reply.shown) return;
      reply.shown = text;
      report({ step: "writing", text });
    } else if (
      type === "response.function_call_arguments.done" ||
      type === "response.output_item.done"
    ) {
      reply = undefined;
    }
  }
  function dispatch(text: string) {
    if (done) throw new Error("Events after the end");
    if (text === "[DONE]") {
      if (!result) throw new Error("No finished response");
      done = true;
      return;
    }
    if (result) throw new Error("Events after the finished response");
    const value = event.parse(JSON.parse(text));
    if (value.type === "error") throw new Error("Provider failed");
    if (FINAL.has(value.type)) {
      const { response } = finished.parse(value);
      const completed = value.type === "response.completed" && response.status === "completed";
      result = { completed, response };
    } else follow(value.type, value);
  }
  function line(text: string) {
    if (text !== "") {
      if (text.startsWith("data:")) data.push(text.slice(5).replace(/^ /, ""));
      return;
    }
    if (data.length === 0) return;
    const whole = data.join("\n");
    data = [];
    dispatch(whole);
  }
  function lines(last: boolean) {
    // A carriage return at the very end may be half of a line ending.
    const ending = last ? /\r\n|\n|\r/ : /\r\n|\n|\r(?=[\s\S])/;
    const parts = buffer.split(ending);
    buffer = parts.pop() as string;
    for (const part of parts) line(part);
  }
  return {
    write(chunk) {
      buffer += decoder.decode(chunk, { stream: true });
      lines(false);
    },
    end() {
      buffer += decoder.decode();
      lines(true);
      if (buffer || data.length > 0 || !result) throw new Error("Interrupted stream");
      return result;
    },
  };
}

/** Feed a body that a caller's own fetch returned; the guarded one shows its parts by itself. */
export async function readInto(stream: ResponseStream, response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const ignore = () => {};
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => reject(new Error("Stopped"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  });
  // Without this, a stream that ends first would leave a rejection that nobody handles.
  stopped.catch(ignore);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), stopped]);
      if (done) return;
      size += value.byteLength;
      if (size > STREAM_LIMIT) throw new Error("Response is too large");
      stream.write(value);
    }
  } catch (error) {
    void reader.cancel().catch(ignore);
    throw error;
  }
}
