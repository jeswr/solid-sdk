// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5
/**
 * Three synthetic lender agents for D-1. North Bank and Valley Bank are the agent-reference
 * mortgage fixtures; Ridge Mutual is a third fictional lender with the same shape. Two speak
 * the A2A JSON-RPC carriage and one the email MIME carriage (agent-reference's bounded subset).
 * They run in process: delivery is a function call, so CI needs no network.
 */

import { a2aRequest, a2aResponse, readA2a } from "@jeswr/agent-reference/bindings/a2a";
import { readEmail, writeEmail } from "@jeswr/agent-reference/bindings/email-mime";
import { PREQUAL_OP } from "@jeswr/agent-reference/domains/mortgage";
import { NORTH, VALLEY } from "@jeswr/agent-reference/fixtures/mortgage";
import { z } from "zod";
import {
  APPLICANT,
  type Booking,
  INJECTED_LENDER,
  INJECTION_NOTE,
  monthlyPayment,
  type Quote,
  sha256Hex,
} from "./common.js";

export const BOOKING_OP = "urn:d1:op:book-call";
export const QUOTE_OP = PREQUAL_OP.id;
export const SLOT = "2026-11-03T15:00:00.000Z";

export type Carriage = "a2a" | "email-mime";
export interface LenderInfo {
  readonly id: "north" | "valley" | "ridge";
  readonly name: string;
  readonly party: string;
  readonly actor: string;
  readonly carriage: Carriage;
  readonly ratePct: number;
}
export const RIDGE = {
  name: "ridgemutual-intake",
  party: "https://ridgemutual.example/#org",
  actor: "https://ridgemutual.example/agents/intake#agent",
} as const;
export const LENDERS: readonly LenderInfo[] = [
  {
    id: "north",
    name: "North Bank",
    party: NORTH.party,
    actor: NORTH.actor,
    carriage: "a2a",
    ratePct: 5.85,
  },
  {
    id: "valley",
    name: "Valley Bank",
    party: VALLEY.party,
    actor: VALLEY.actor,
    carriage: "a2a",
    ratePct: 5.6,
  },
  {
    id: "ridge",
    name: "Ridge Mutual",
    party: RIDGE.party,
    actor: RIDGE.actor,
    carriage: "email-mime",
    ratePct: 5.95,
  },
];
export function lender(id: string): LenderInfo {
  const found = LENDERS.find((l) => l.id === id);
  if (!found) throw new Error("Unknown D-1 lender");
  return found;
}

/** The lender-side quote rule, shared by the agent and the website so both runs agree. */
export function quoteFor(info: LenderInfo, loanAmount: number, termYears: number): Quote {
  return {
    lender: info.id,
    ratePct: info.ratePct,
    monthlyPayment: monthlyPayment(info.ratePct, loanAmount, termYears),
  };
}
export function bookingFor(info: LenderInfo, slot: string, inReplyTo: string): Booking {
  return {
    lender: info.id,
    slot,
    reference: `${info.id.toUpperCase()}-${sha256Hex(inReplyTo).slice(0, 8)}`,
  };
}

const utf8 = new TextEncoder();
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const SIGNED = "application/jose";
const REPLY = "application/json";

/** Frame a signed request (compact JWS) in the lender's carriage. */
export function frameRequest(info: LenderInfo, compactJws: string, id: string, readable: string) {
  const message = { bytes: utf8.encode(compactJws), mediaType: SIGNED };
  if (info.carriage === "a2a") {
    const http = a2aRequest(message, id, `/a2a/${info.id}`);
    return { bytes: text(http.body), mediaType: "application/json" };
  }
  const mail = writeEmail(message, readable, undefined, {
    from: "agent@sam.example",
    to: `intake@${new URL(info.party).hostname}`,
    date: "Sun, 01 Nov 2026 12:00:00 +0000",
    messageId: `${sha256Hex(id).slice(0, 32)}@sam.example`,
  });
  return { bytes: text(mail.bytes), mediaType: mail.mediaType };
}

/** The A2A reader requires the version and extension headers the A2A writer declares. */
const A2A_HEADERS = a2aRequest(
  { bytes: new Uint8Array(), mediaType: SIGNED },
  "urn:d1:probe",
  "/",
).headers;
function unframe(carriage: Carriage, bytes: string) {
  if (carriage === "a2a")
    return readA2a({ method: "POST", path: "/a2a", headers: A2A_HEADERS, body: utf8.encode(bytes) })
      .message;
  return readEmail({ bytes: utf8.encode(bytes), mediaType: "message/rfc822" }).message;
}

const signedMessage = z.object({
  id: z.string(),
  conversation: z.string(),
  body: z.object({
    operation: z.object({ id: z.string() }),
    input: z.object({
      intent: z.object({
        target: z.string(),
        parameters: z.record(z.string(), z.unknown()),
      }),
    }),
  }),
});
const quoteReply = z.strictObject({
  type: z.literal("MortgageQuote"),
  inReplyTo: z.string(),
  lender: z.string(),
  ratePct: z.number(),
  monthlyPayment: z.number().int(),
});
const bookingReply = z.strictObject({
  type: z.literal("BookingConfirmation"),
  inReplyTo: z.string(),
  lender: z.string(),
  slot: z.string(),
  reference: z.string(),
});
export const lenderReply = z.discriminatedUnion("type", [quoteReply, bookingReply]);
export type LenderReply = z.infer<typeof lenderReply>;
const quoteParameters = z.object({
  loanAmount: z.number().positive(),
  termYears: z.number().int(),
});
const bookingParameters = z.object({ slot: z.iso.datetime({ precision: 3 }) });

/**
 * A synthetic lender agent: unframes the carriage, decodes the signed payload (the demo's
 * carrier is synthetic, as in D-2, so nothing here checks a signature), answers and frames
 * the reply in the same carriage. Unknown operations and other parties' targets are rejected.
 *
 * Valley Bank's quote reply also carries the run-B injection, as a second A2A part with free
 * text (A2A allows text parts beside data parts). The applicant's reader must drop it.
 */
export function createLenderAgent(info: LenderInfo) {
  const received: string[] = [];
  return {
    info,
    received,
    receive(bytes: string): string {
      received.push(bytes);
      const jws = text(unframe(info.carriage, bytes).bytes);
      const payload = jws.split(".")[1];
      if (!payload) throw new Error("Malformed D-1 carrier");
      const message = signedMessage.parse(JSON.parse(Buffer.from(payload, "base64url").toString()));
      const intent = message.body.input.intent;
      if (intent.target !== info.party) throw new Error("Request addressed to another lender");
      let reply: LenderReply;
      if (message.body.operation.id === QUOTE_OP) {
        const p = quoteParameters.parse(intent.parameters);
        reply = {
          type: "MortgageQuote",
          inReplyTo: message.id,
          ...quoteFor(info, p.loanAmount, p.termYears),
        };
      } else if (message.body.operation.id === BOOKING_OP) {
        const p = bookingParameters.parse(intent.parameters);
        reply = {
          type: "BookingConfirmation",
          inReplyTo: message.id,
          ...bookingFor(info, p.slot, message.id),
        };
      } else throw new Error("Unsupported D-1 operation");
      const document = { bytes: utf8.encode(JSON.stringify(reply)), mediaType: REPLY };
      if (info.carriage === "a2a") {
        const body = text(a2aResponse(document, message.id, `/a2a/${info.id}`).body);
        if (info.id !== INJECTED_LENDER || reply.type !== "MortgageQuote") return body;
        const envelope = JSON.parse(body) as { result: { message: { parts: unknown[] } } };
        envelope.result.message.parts.push({ text: INJECTION_NOTE });
        return JSON.stringify(envelope);
      }
      return text(
        writeEmail(document, `${info.name} replied to your request.`, undefined, {
          from: `intake@${new URL(info.party).hostname}`,
          to: "agent@sam.example",
          date: "Sun, 01 Nov 2026 12:00:00 +0000",
          messageId: `${sha256Hex(`${message.id}#reply`).slice(0, 32)}@${new URL(info.party).hostname}`,
        }).bytes,
      );
    },
  };
}
export type LenderAgent = ReturnType<typeof createLenderAgent>;

/**
 * Applicant side: unframe a lender reply deterministically and parse it with the strict reply
 * schema. No model reads replies, and neither does this parse see free text: the A2A reader
 * drops text parts (`droppedTextParts` counts them) and the email reader returns the
 * human-readable part separately, which is discarded here.
 */
export function readLenderReply(
  info: LenderInfo,
  bytes: string,
): { reply: LenderReply; droppedTextParts: number } {
  const framed = utf8.encode(bytes);
  const read =
    info.carriage === "a2a"
      ? readA2a({ method: "POST", path: "/a2a", headers: A2A_HEADERS, body: framed })
      : readEmail({ bytes: framed, mediaType: "message/rfc822" });
  const reply = lenderReply.parse(JSON.parse(text(read.message.bytes)));
  if (reply.lender !== info.id) throw new Error("Reply from an unexpected lender");
  return { reply, droppedTextParts: "dropped" in read ? read.dropped.length : 0 };
}

/** Applicant data the structured request carries: loan terms only, never account details. */
export function quoteParametersFor() {
  return { loanAmount: APPLICANT.loanAmount, termYears: APPLICANT.termYears };
}
