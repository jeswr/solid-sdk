// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
/**
 * Executor-only A2A send half: the reference `a2a-data-part/1.0` request, carrying the
 * gate-released compact JWS byte for byte to an operator-pinned A2A JSON-RPC endpoint.
 */
import type { ChannelBinding } from "../binding.js";
import {
  type CarriageSendOptions,
  createCarriageSend,
  readRequest,
  record,
  signedCopy,
} from "../carriage-http.js";
import { ChannelParseError } from "../errors.js";
import { A2A_DATA_PART } from "../profiles.js";
import type { PinnedPeer } from "../types.js";

/** The Answerable message-format extension the reference binding declares. */
export const A2A_EXTENSION = "https://w3id.org/jeswr/awp#message-format/v1";
/** Wire media type: canonical JSON of the pinned endpoint and the exact request body. */
export const A2A_WIRE_MEDIA_TYPE = "application/vnd.jeswr.a2a-request+json";

export interface A2aSendOptions extends CarriageSendOptions {
  /** Operator-pinned peers. The signed `to.actor` selects one; content never supplies one. */
  readonly peers: readonly PinnedPeer[];
}

/** The reference `a2aRequest` body, byte for byte, with the message ID as JSON-RPC ID. */
function request(compactJws: string, id: string): string {
  const copy = signedCopy(compactJws);
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "SendMessage",
    params: {
      message: {
        messageId: id,
        role: "ROLE_USER",
        parts: [{ data: copy, mediaType: copy.mediaType }],
        extensions: [A2A_EXTENSION],
      },
    },
  });
}

const ROLES: readonly unknown[] = ["ROLE_USER", "ROLE_AGENT"];
/** The A2A 1.0 `TaskState` enum, without the unspecified value. */
const TASK_STATES: readonly unknown[] = [
  "TASK_STATE_SUBMITTED",
  "TASK_STATE_WORKING",
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_REJECTED",
  "TASK_STATE_AUTH_REQUIRED",
];
const PART_KEYS: readonly string[] = [
  "text",
  "raw",
  "url",
  "file",
  "data",
  "mediaType",
  "filename",
  "metadata",
];
const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);
const isString = (value: unknown) => typeof value === "string";
/** A2A 1.0 `raw` bytes are standard base64 (padding optional). */
const isBase64 = (value: unknown) =>
  typeof value === "string" && value.length % 4 !== 1 && /^[A-Za-z0-9+/]*={0,2}$/.test(value);
const isObject = (value: unknown) => {
  try {
    return Boolean(record(value));
  } catch {
    return false;
  }
};
/**
 * One part: exactly one variant, either an A2A 1.0 Part variant (`text`, `raw` or `url`
 * string, or `data` object) or the nested `file` shape (a string `uri` or `bytes`) that this
 * package and the reference binding write, plus the optional `mediaType`, `filename` and
 * `metadata`. Any other member refuses.
 */
function validPart(value: unknown): boolean {
  const part = record(value);
  const variants = ["text", "raw", "url", "file", "data"].filter((key) => part[key] !== undefined);
  const file = part.file === undefined ? {} : record(part.file);
  return (
    Object.keys(part).every((key) => PART_KEYS.includes(key)) &&
    variants.length === 1 &&
    optional(part.text, isString) &&
    optional(part.raw, isBase64) &&
    optional(part.url, isString) &&
    optional(part.data, isObject) &&
    (part.file === undefined ||
      (Object.keys(file).every((key) => ["uri", "bytes", "mediaType", "name"].includes(key)) &&
        isString(file.uri) !== isString(file.bytes) &&
        optional(file.uri, isString) &&
        optional(file.bytes, isString) &&
        optional(file.mediaType, isString) &&
        optional(file.name, isString))) &&
    optional(part.mediaType, isString) &&
    optional(part.filename, isString) &&
    optional(part.metadata, isObject)
  );
}
function validMessage(value: unknown): boolean {
  const message = record(value);
  const parts = message.parts as unknown[];
  return (
    typeof message.messageId === "string" &&
    ROLES.includes(message.role) &&
    Array.isArray(parts) &&
    parts.every(validPart)
  );
}
function validTask(value: unknown): boolean {
  const task = record(value);
  const status = record(task.status);
  return (
    typeof task.id === "string" &&
    TASK_STATES.includes(status.state) &&
    (status.message === undefined || validMessage(status.message))
  );
}
/** A JSON-RPC `SendMessage` result: exactly one valid message or task acknowledgement. */
function delivered(result: Record<string, unknown>): boolean {
  try {
    const { message, task } = result;
    if ((message === undefined) === (task === undefined)) return false;
    return message === undefined ? validTask(task) : validMessage(message);
  } catch {
    return false;
  }
}

/** Construct the send half. No lookup or idempotent resend: unresolved sends stay uncertain. */
export function createA2aSend(options: A2aSendOptions): NonNullable<ChannelBinding["send"]> {
  return createCarriageSend(
    {
      name: "A2A",
      profile: A2A_DATA_PART,
      mediaType: A2A_WIRE_MEDIA_TYPE,
      ref: "a2a",
      request,
      compact(body) {
        // A missing member throws inside readRequest, which refuses the request.
        const read = readRequest(
          body,
          (value) =>
            (value as { params: { message: { parts: [{ data: unknown }] } } }).params.message
              .parts[0].data,
        );
        if (request(read.compactJws, read.id) !== body)
          throw new ChannelParseError("A2A request is not the reference data-part request");
        return read;
      },
      // The reference A2A binding sends no channel credential. The grant is the executor's fence.
      headers: () => ({
        "Content-Type": "application/json",
        "A2A-Version": "1.0",
        "A2A-Extensions": A2A_EXTENSION,
      }),
      // Delivery needs a structurally valid acknowledgement: one A2A message or one task with
      // an ID and a status state, in any state. Anything else leaves delivery uncertain.
      delivered,
    },
    options,
    options.peers,
  );
}
