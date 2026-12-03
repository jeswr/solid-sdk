// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { type ModelPrice, UsageMeter } from "./budget.js";
import { isRecord, sseEvents } from "./protocol.js";

const forwardedEvents = new Set([
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "message_delta",
  "message_stop",
  "ping",
]);

export type FinishSpend = (cost: number) => Promise<boolean>;

const maxQueuedBytes = 1024 * 1024;
const encoder = new TextEncoder();
const encodeEvent = (type: string, json: string) =>
  encoder.encode(`event: ${type}\ndata: ${json}\n\n`);
const streamError = () =>
  encodeEvent("error", '{"type":"error","error":{"message":"Model stream failed."}}');

interface Frame {
  bytes: Uint8Array;
  held: boolean;
}

interface Fragment {
  frame: Frame;
  text: string;
}

function prefixAtEnd(text: string, key: string): number {
  for (let length = Math.min(text.length, key.length - 1); length > 0; length--) {
    if (text.endsWith(key.slice(0, length))) return length;
  }
  return 0;
}

/** Hold frames contributing to a possible key prefix, preserving wire order. */
class StreamKeyFilter {
  private readonly encodedKey: string;
  private readonly tails = new Map<"text" | number, Fragment[]>();
  private queue: Frame[] = [];
  private queuedBytes = 0;

  constructor(private readonly key: string) {
    this.encodedKey = JSON.stringify(key).slice(1, -1);
  }

  push(type: string, event: Record<string, unknown>): boolean {
    const json = JSON.stringify(event);
    if (json.includes(this.encodedKey)) return false;
    const frame = { bytes: encodeEvent(type, json), held: false };
    const { content_block: block, delta, index } = event;
    if (type === "content_block_start" && isRecord(block) && block.type === "text") {
      if (typeof block.text === "string" && !this.checkFragment("text", block.text, frame))
        return false;
    }
    if (type === "content_block_delta" && isRecord(delta)) {
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        if (!this.checkFragment("text", delta.text, frame)) return false;
      }
      if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        if (typeof index !== "number" || !this.checkFragment(index, delta.partial_json, frame))
          return false;
      }
    }
    if (type === "content_block_stop" && typeof index === "number") {
      for (const fragment of this.tails.get(index) ?? []) fragment.frame.held = false;
      this.tails.delete(index);
    }
    this.queue.push(frame);
    this.queuedBytes += frame.bytes.byteLength;
    return this.queuedBytes <= maxQueuedBytes;
  }

  private checkFragment(channel: "text" | number, text: string, frame: Frame): boolean {
    if (text === "") return true;
    const tail = this.tails.get(channel) ?? [];
    const combined = tail.map((fragment) => fragment.text).join("") + text;
    const keys = channel === "text" ? [this.key] : [this.key, this.encodedKey];
    if (keys.some((key) => combined.includes(key))) return false;
    const withheld = Math.max(...keys.map((key) => prefixAtEnd(combined, key)));
    let safeLength = combined.length - withheld;
    frame.held = true;
    tail.push({ frame, text });
    for (const fragment of tail) {
      if (safeLength < fragment.text.length) {
        fragment.text = fragment.text.slice(safeLength);
        fragment.frame.held = true;
        break;
      }
      safeLength -= fragment.text.length;
      fragment.frame.held = false;
    }
    const remaining = tail.filter((fragment) => fragment.frame.held);
    if (remaining.length === 0) this.tails.delete(channel);
    else this.tails.set(channel, remaining);
    return true;
  }

  *drain(complete = false) {
    let count = 0;
    for (const frame of this.queue) {
      if (frame.held && !complete) break;
      count++;
      this.queuedBytes -= frame.bytes.byteLength;
      yield frame.bytes;
    }
    this.queue = this.queue.slice(count);
  }
}

async function* streamEvents(
  body: ReadableStream<Uint8Array>,
  apiKey: string,
  price: ModelPrice,
  maxTokensCap: number,
  finishSpend: FinishSpend,
) {
  const meter = new UsageMeter();
  let filter: StreamKeyFilter | undefined = new StreamKeyFilter(apiKey);
  let finalUsage = false;
  let startCostWithOutputCap: number | undefined;
  try {
    for await (const event of sseEvents(body)) {
      const type = event.type;
      if (type === "error") {
        if (startCostWithOutputCap !== undefined) await finishSpend(startCostWithOutputCap);
        break;
      }
      if (typeof type !== "string" || !forwardedEvents.has(type)) continue;
      if (
        type === "message_start" &&
        isRecord(event.message) &&
        event.message.usage !== undefined
      ) {
        meter.observe(event.message.usage);
        startCostWithOutputCap = meter.costWithOutputCap(price, maxTokensCap);
      }
      if (type === "message_delta" && event.usage !== undefined) {
        finalUsage = meter.observe(event.usage) || finalUsage;
      }
      if (filter && !filter.push(type, event)) filter = undefined;
      if (type === "message_stop") {
        if (!finalUsage) break;
        if ((await finishSpend(meter.cost(price))) && filter) yield* filter.drain(true);
        else yield streamError();
        return;
      }
      if (filter) yield* filter.drain();
    }
  } catch {
    // Decode, transport and usage failures are reported with the same safe SSE error.
  }
  // Truncation or an upstream error without start usage leaves the reservation in place.
  yield streamError();
}

export function meteredStream(
  body: ReadableStream<Uint8Array>,
  apiKey: string,
  price: ModelPrice,
  maxTokensCap: number,
  finishSpend: FinishSpend,
): { body: ReadableStream<Uint8Array>; done: Promise<void> } {
  let forwarding = true;
  let done!: Promise<void>;
  const outbound = new ReadableStream(
    {
      start(controller) {
        done = (async () => {
          // Bound the outbound queue while accounting continues after a client disconnect.
          for await (const event of streamEvents(body, apiKey, price, maxTokensCap, finishSpend)) {
            if (!forwarding) continue;
            if ((controller.desiredSize ?? 0) <= 0) {
              forwarding = false;
              controller.error(new Error("Model stream failed."));
            } else {
              controller.enqueue(event);
            }
          }
          if (forwarding) controller.close();
        })();
      },
      cancel() {
        forwarding = false;
      },
    },
    { highWaterMark: maxQueuedBytes, size: (chunk) => chunk.byteLength },
  );
  return { body: outbound, done };
}
