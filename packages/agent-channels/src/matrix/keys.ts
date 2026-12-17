// AUTHORED-BY Claude Opus 5.5
// Outgoing E2EE key-upkeep requests (sst-dpn part B): an allowlist of exactly four
// client-server endpoints, validated before any credential is requested.
import { ChannelParseError } from "../errors.js";
import type { AccountRef, TokenProvider } from "../types.js";
import { json, type matrixRest, record } from "./shared.js";

export const MATRIX_OUTGOING_TYPES = Object.freeze([
  "keys-upload",
  "keys-query",
  "keys-claim",
  "to-device",
] as const);
export type MatrixOutgoingType = (typeof MATRIX_OUTGOING_TYPES)[number];
/** One request the crypto machine needs sent; `body` is the JSON request body. */
export interface MatrixOutgoingRequest {
  readonly id: string;
  readonly type: MatrixOutgoingType;
  readonly body: string;
  /** `to-device` only: the event type and transaction ID of `PUT /sendToDevice`. */
  readonly eventType?: string;
  readonly txnId?: string;
}
/**
 * To-device event types the key upkeep and room-key sharing need: Olm-encrypted payloads
 * (room keys, forwarded keys), key requests, session-repair dummies and withheld notices.
 */
export const MATRIX_TO_DEVICE_TYPES: ReadonlySet<string> = new Set([
  "m.room.encrypted",
  "m.room_key_request",
  "m.dummy",
  "m.room_key.withheld",
]);
/** Requests handled per flush; the machine keeps the rest queued for the next one. */
export const MATRIX_OUTGOING_CAP = 64;

function token(value: unknown, what: string): string {
  if (typeof value !== "string" || !value || value.length > 255 || /[\s\p{Cc}]/u.test(value))
    throw new ChannelParseError(`invalid Matrix ${what}`);
  return value;
}
/** Map an allowlisted request to its endpoint; anything else refuses before credentials. */
export function outgoingEndpoint(request: MatrixOutgoingRequest): {
  path: string;
  method: "POST" | "PUT";
  body: string;
} {
  const value = record(request);
  token(value.id, "key request ID");
  if (typeof value.body !== "string")
    throw new ChannelParseError("invalid Matrix key request body");
  const body = JSON.stringify(json(value.body));
  switch (value.type) {
    case "keys-upload":
      return { path: "/keys/upload", method: "POST", body };
    case "keys-query":
      return { path: "/keys/query", method: "POST", body };
    case "keys-claim":
      return { path: "/keys/claim", method: "POST", body };
    case "to-device":
      if (!MATRIX_TO_DEVICE_TYPES.has(value.eventType as string))
        throw new ChannelParseError("Matrix to-device event type is not allowlisted");
      return {
        path: `/sendToDevice/${encodeURIComponent(token(value.eventType, "to-device event type"))}/${encodeURIComponent(token(value.txnId, "to-device transaction ID"))}`,
        method: "PUT",
        body,
      };
    default:
      throw new ChannelParseError("Matrix key request type is not allowlisted");
  }
}
/** Send one allowlisted request on the pinned homeserver; returns the JSON response body. */
export async function sendOutgoing<Access extends "read" | "send">(
  rest: ReturnType<typeof matrixRest>,
  request: MatrixOutgoingRequest,
  account: AccountRef,
  tokens: Pick<TokenProvider, Access>,
  access: Access,
  assertAuthority?: () => void,
): Promise<string> {
  const endpoint = outgoingEndpoint(request);
  const response = await rest(
    endpoint.path,
    account,
    tokens,
    access,
    { method: endpoint.method, body: endpoint.body },
    undefined,
    assertAuthority,
  );
  if (!response.ok) throw new Error(`Matrix key request failed: HTTP ${response.status}`);
  return JSON.stringify(json(await response.text()));
}
/** The two upkeep methods of `MatrixCrypto`, as the flush needs them. */
export interface MatrixKeyUpkeep {
  outgoing(): Promise<readonly MatrixOutgoingRequest[]>;
  markSent(id: string, type: MatrixOutgoingType, response: string): Promise<void>;
}
/**
 * Send the machine's pending upkeep requests in order and report each response back.
 * Any failure throws: the caller keeps its cursor, and unsent requests stay queued.
 */
export async function flushOutgoing(
  crypto: MatrixKeyUpkeep,
  send: (request: MatrixOutgoingRequest) => Promise<string>,
): Promise<void> {
  const requests = await crypto.outgoing();
  if (!Array.isArray(requests)) throw new ChannelParseError("invalid Matrix key requests");
  for (const request of requests.slice(0, MATRIX_OUTGOING_CAP)) {
    const response = await send(request);
    await crypto.markSent(request.id, request.type, response);
  }
}
