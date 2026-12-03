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

// The finish callback receives undefined when a successful response cannot be metered.
export type FinishSpend = (cost?: number) => Promise<boolean>;

const encoder = new TextEncoder();
const encodeEvent = (type: string, json: string) =>
  encoder.encode(`event: ${type}\ndata: ${json}\n\n`);
const streamError = () =>
  encodeEvent("error", '{"type":"error","error":{"message":"Model stream failed."}}');

const suffix = (value: string, key: string) =>
  value.slice(Math.max(0, value.length - key.length + 1));

function streamKeyCheck(key: string) {
  const encodedKey = JSON.stringify(key).slice(1, -1);
  let textTail = "";
  const toolTails = new Map<number, string>();
  return (event: Record<string, unknown>, json: string) => {
    if (json.includes(encodedKey)) return true;
    const index = event.index;
    const block = event.content_block;
    const delta = event.delta;
    const text =
      event.type === "content_block_start" && isRecord(block) && block.type === "text"
        ? block.text
        : event.type === "content_block_delta" && isRecord(delta) && delta.type === "text_delta"
          ? delta.text
          : undefined;
    if (typeof text === "string") {
      const joined = textTail + text;
      if (joined.includes(key)) return true;
      textTail = suffix(joined, key);
    }
    if (typeof index !== "number") return false;
    if (event.type === "content_block_stop") toolTails.delete(index);
    if (
      event.type === "content_block_delta" &&
      isRecord(delta) &&
      delta.type === "input_json_delta" &&
      typeof delta.partial_json === "string"
    ) {
      const joined = (toolTails.get(index) ?? "") + delta.partial_json;
      if (joined.includes(encodedKey) || joined.includes(key)) return true;
      toolTails.set(index, suffix(joined, encodedKey));
    }
    return false;
  };
}

async function* streamEvents(
  body: ReadableStream<Uint8Array>,
  apiKey: string,
  price: ModelPrice,
  finishSpend: FinishSpend,
) {
  const meter = new UsageMeter();
  const reflectsKey = streamKeyCheck(apiKey);
  let finalUsage = false;
  let complete = false;
  let reflected = false;
  try {
    for await (const event of sseEvents(body)) {
      const type = event.type;
      if (type === "error") break;
      if (typeof type !== "string" || !forwardedEvents.has(type)) continue;
      if (
        type === "message_start" &&
        isRecord(event.message) &&
        event.message.usage !== undefined
      ) {
        meter.observe(event.message.usage);
      }
      if (type === "message_delta" && event.usage !== undefined) {
        finalUsage = meter.observe(event.usage) || finalUsage;
      }
      const json = JSON.stringify(event);
      reflected ||= reflectsKey(event, json);
      if (type === "message_stop") {
        if (!finalUsage) break;
        const cost = meter.cost(price);
        complete = true;
        if ((await finishSpend(cost)) && !reflected) yield encodeEvent(type, json);
        else yield streamError();
        return;
      }
      if (!reflected) yield encodeEvent(type, json);
    }
  } catch {
    // Decode, transport and usage failures are reported with the same safe SSE error.
  }
  if (!complete) await finishSpend();
  yield streamError();
}

export function meteredStream(
  body: ReadableStream<Uint8Array>,
  apiKey: string,
  price: ModelPrice,
  finishSpend: FinishSpend,
): ReadableStream<Uint8Array> {
  let forwarding = true;
  let meter: Promise<void>;
  return new ReadableStream(
    {
      start(controller) {
        meter = (async () => {
          // Keep metering even if the client stops reading. Bound the outbound queue so a
          // stalled reader cannot trade off accounting against memory in the proxy.
          for await (const event of streamEvents(body, apiKey, price, finishSpend)) {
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
        return meter;
      },
    },
    { highWaterMark: 1024 * 1024, size: (chunk) => chunk.byteLength },
  );
}
