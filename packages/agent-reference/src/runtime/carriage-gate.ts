// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
/** Gate-side carriage checks. Readable text is derived only after signature verification. */

import { readA2a } from "../bindings/a2a.js";
import type { ByteMessage, HttpExchange } from "../bindings/bytes.js";
import { CarriageError } from "../bindings/bytes.js";
import { readEmail } from "../bindings/email.js";
import { footerText, footerVariant } from "../bindings/email-footer.js";
import { MAX_EMAIL_CARRIAGE_BYTES } from "../bindings/email-mime.js";
import {
  type ChannelToken,
  type FictionalAuthorizationServer,
  readMcpRequest,
  readMcpResult,
} from "../bindings/mcp.js";
import { digestBytes, digestOf } from "../core/canonical.js";
import { BoundsError, DEFAULT_LIMITS } from "../core/limits.js";
import { validateMessage } from "../core/schema.js";
import type { AnyMessage } from "../core/types.js";
import type { InboundGate, IntegrityResult } from "../gates/inbound.js";
import { type SigningKey, verifyCompact } from "../mechanisms/jws.js";
import { MessageNode } from "../model/message-nodes.js";
import { configurationById } from "../profile/configurations.js";
import { peekWire } from "../trace/packet.js";
import {
  carriageWire,
  DOCUMENT_MEDIA_TYPE,
  LEGACY_MEDIA_TYPE,
  MAX_DOCUMENT_PACKET_BYTES,
} from "../wire/carriage.js";
import { MAX_CARRIER_BYTES } from "../wire/carrier-envelope.js";
import {
  documentConfiguration,
  isMessagePacket,
  verifyMessagePacket,
} from "../wire/message-packet.js";
import type { StepResult } from "./agent.js";

export interface CarriageNotice {
  readonly caption: string;
  readonly fault?: string;
}

export type CarriageDelivery = (
  | { readonly carriage: "email"; readonly frame: ByteMessage }
  | {
      readonly carriage: "a2a-request" | "a2a-result" | "mcp-request" | "mcp-result";
      readonly frame: HttpExchange;
    }
) & {
  readonly server?: FictionalAuthorizationServer;
  readonly token?: ChannelToken;
  readonly notices?: readonly (string | CarriageNotice)[];
  /** Scenario provenance stays outside the frame and affects only the transport record. */
  readonly injectedA2aFault?: "a2a-text-part-instruction" | "a2a-task-state-lies";
  readonly injectedMcpFault?: "mcp-error-on-signed-reply";
};
const isDelivery = (value: unknown): value is CarriageDelivery =>
  !!value && typeof value === "object" && "carriage" in value && "frame" in value;

function outerCarriage({ carriage, frame }: CarriageDelivery) {
  return carriage === "email"
    ? { bytes: frame?.bytes, limit: MAX_EMAIL_CARRIAGE_BYTES }
    : { bytes: frame?.body, limit: MAX_CARRIER_BYTES };
}

function display(value: unknown, name: (id: string | undefined) => string): unknown {
  if (typeof value === "string")
    return value.replace(/(?:https?:\/\/|urn:)[^\s<>"{}|\\^`]+/g, (id) => {
      const label = name(id);
      return /(?:https?:\/\/|urn:)/.test(label) ? "a referenced item" : label;
    });
  if (Array.isArray(value)) return value.map((item) => display(item, name));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, display(item, name)]),
    );
  return value;
}
export function readableCopy(
  message: AnyMessage,
  name: (id: string | undefined) => string,
): string {
  return `Sent by ${name(message.from.actor)}, an automated agent, for ${name(message.from.onBehalfOf)}.\n${message.kind[0]?.toUpperCase()}${message.kind.slice(1)} message:\n${JSON.stringify(display(message.body, name), null, 2)}\n\nThe signed structured part is authoritative. Agents exchange signed descriptions to discover supported configurations.`;
}

function footerNames(message: AnyMessage, name: (id: string | undefined) => string) {
  if (message.from.onBehalfOf === undefined) return undefined;
  return { agent: name(message.from.actor), principal: name(message.from.onBehalfOf) };
}

async function signedMessage(wire: unknown, key: SigningKey): Promise<AnyMessage> {
  if (isMessagePacket(wire)) {
    const cfg = configurationById(documentConfiguration(wire).configuration);
    const suite =
      cfg?.integrity.status === "selected" && cfg.integrity.mechanism === "data-integrity"
        ? "data-integrity"
        : "jws";
    const checked = await verifyMessagePacket(wire, {
      suite,
      resolve: (id) => (id.replace(/^urn:awp:key:/, "") === key.kid ? key : undefined),
    });
    if (!checked.ok) throw new CarriageError("bad-signature", checked.detail);
    return new MessageNode(checked.root, checked.dataset).live;
  }
  const value = wire as { jws?: string };
  if (typeof value?.jws !== "string")
    throw new CarriageError(
      "no-structured-content",
      "Signed structured content is required for agent mail.",
    );
  const verified = await verifyCompact(value.jws, {
    typ: "awp-message+jws",
    allowedAlgs: [key.alg],
    limits: DEFAULT_LIMITS,
    resolve: (kid) =>
      kid === key.kid ? { ...key, subject: peekWire(wire)?.from.actor ?? "" } : undefined,
  });
  if (verified.outcome !== "valid")
    throw new CarriageError("bad-signature", "The outbound message does not verify.");
  const checked = validateMessage(verified.payload);
  if (!checked.ok) throw new CarriageError("malformed", "The outbound message is malformed.");
  return checked.message;
}

export async function signedReadable(
  wire: unknown,
  key: SigningKey,
  name: (id: string | undefined) => string,
): Promise<string> {
  return emailReadable(await signedMessage(wire, key), name);
}

function emailReadable(message: AnyMessage, name: (id: string | undefined) => string): string {
  const readable = readableCopy(message, name);
  const names = footerNames(message, name);
  return names
    ? `${readable}\n\n${footerText({ ...names, variant: footerVariant(message) })}`
    : readable;
}

/** Only the receive hand-off calls this; existing gates still decide all message semantics. */
export async function receiveCarriage(
  input: unknown,
  meta: { binding?: string; directHttp?: object },
  gate: InboundGate,
  name: (id: string | undefined) => string,
  accept: (wire: unknown, checked?: IntegrityResult) => Promise<StepResult>,
  rate: {
    oversized: (frame: ByteMessage | HttpExchange, digest: string | undefined) => StepResult;
    preflight: (
      wire: unknown,
      frameDigest?: () => string | undefined,
    ) => Promise<StepResult | undefined>;
    check: (wire: unknown) => Promise<IntegrityResult>;
    refuse: (wire: unknown) => StepResult;
    carriageRefused: () => void;
  },
): Promise<StepResult> {
  if (
    !isDelivery(input) &&
    !(input && typeof input === "object" && "bytes" in input && "mediaType" in input)
  )
    return (await rate.preflight(input)) ?? accept(input);
  const frameDigest = () => {
    const bytes = isDelivery(input) ? outerCarriage(input).bytes : (input as ByteMessage).bytes;
    return (typeof bytes === "string" || bytes instanceof Uint8Array) &&
      bytes.length <= DEFAULT_LIMITS.maxEnvelopeBytes
      ? digestBytes(bytes)
      : undefined;
  };
  const oversized = () =>
    rate.oversized(isDelivery(input) ? input.frame : (input as ByteMessage), frameDigest());
  let wire: unknown;
  let frame: ByteMessage | undefined;
  let readable: string | undefined;
  let checked: IntegrityResult | undefined;
  try {
    const notices: CarriageNotice[] = [];
    let hasDescriptionHint = false;
    if (!isDelivery(input)) frame = input as ByteMessage;
    else {
      const { bytes, limit } = outerCarriage(input);
      if (bytes?.byteLength > limit) return oversized();
      for (const notice of input.notices ?? [])
        notices.push(typeof notice === "string" ? { caption: notice } : notice);
      switch (input.carriage) {
        case "email": {
          const recovered = readEmail(input.frame);
          frame = recovered.message;
          readable = recovered.readable;
          hasDescriptionHint = recovered.description !== undefined;
          break;
        }
        case "a2a-request":
        case "a2a-result": {
          const recovered = readA2a(
            input.frame,
            input.injectedA2aFault === "a2a-text-part-instruction",
          );
          frame = recovered.message;
          for (const caption of recovered.dropped)
            notices.push({
              caption,
              ...(recovered.droppedFault ? { fault: recovered.droppedFault } : {}),
            });
          if (recovered.taskState)
            notices.push({
              caption:
                "The A2A task state is a carriage hint; the signed message determines the outcome.",
              ...(input.injectedA2aFault === "a2a-task-state-lies"
                ? { fault: input.injectedA2aFault }
                : {}),
            });
          break;
        }
        case "mcp-request": {
          if (!input.server) throw new CarriageError("malformed", "The tool server is missing.");
          const recovered = readMcpRequest(input.frame, input.server);
          if (!recovered.message)
            throw new CarriageError(
              "no-structured-content",
              "This tool call contains no signed message.",
            );
          frame = recovered.message;
          break;
        }
        case "mcp-result": {
          const recovered = readMcpResult(input.frame, input.token);
          frame = recovered.message;
          if (recovered.isError)
            notices.push({
              caption:
                "The MCP result is marked as an error. The mark is a carriage hint; the signed message determines the outcome.",
              ...(input.injectedMcpFault ? { fault: input.injectedMcpFault } : {}),
            });
          break;
        }
      }
    }
    if (frame) {
      if (
        (frame.mediaType === LEGACY_MEDIA_TYPE &&
          frame.bytes?.byteLength > DEFAULT_LIMITS.maxEnvelopeBytes) ||
        (frame.mediaType === DOCUMENT_MEDIA_TYPE &&
          frame.bytes?.byteLength > MAX_DOCUMENT_PACKET_BYTES)
      )
        return oversized();
      wire = carriageWire(frame, !isDelivery(input) && meta.directHttp !== undefined);
    }
    const refused = await rate.preflight(wire, frameDigest);
    if (refused) return refused;
    if (readable !== undefined) {
      checked = await rate.check(wire);
      if (!checked.ok && checked.rateRefused) return rate.refuse(wire);
      // A failed signature is handled by the ordinary gate, with its original reason.
      if (!checked.ok) return accept(wire, checked);
      if (!checked.signedBy)
        throw new CarriageError(
          "no-structured-content",
          "Signed structured content is required for agent mail.",
        );
      if (readable !== emailReadable(checked.message, name))
        throw new CarriageError(
          "human-parity-mismatch",
          "The readable email says something different from the signed message.",
        );
      // The description URL has no resolver here. Discovery uses an admitted signed message.
      const captions: string[] = [];
      if (checked.message.from.onBehalfOf !== undefined)
        captions.push("The standard footer matched the signed message.");
      if (hasDescriptionHint)
        captions.push(
          "Agent-Description is an unverified hint and does not select a configuration.",
        );
      if (captions.length > 0) notices.push({ caption: captions.join(" ") });
    }
    for (const { caption, fault } of notices)
      gate.emit({ part: "transport", kind: "record", caption, ...(fault ? { fault } : {}) });
  } catch (error) {
    const reason = error instanceof CarriageError ? error.reason : "malformed";
    if (
      reason === "bounds-exceeded" ||
      (error instanceof BoundsError &&
        (error.code === "too-large" ||
          error.code === "string-too-long" ||
          (error.code === "array-too-long" && frame?.mediaType === DOCUMENT_MEDIA_TYPE)))
    )
      return oversized();
    const admission = gate.arrive(wire, meta.binding, checked?.message ?? peekWire(wire), {
      frame: frameDigest(),
      verified: checked?.ok ? digestOf(checked.message) : undefined,
    });
    admission.failIntegrity(reason, "The carriage was refused before reaching the core.");
    admission.refuse(reason, "The carriage was refused before reaching the core.");
    rate.carriageRefused();
    return {
      disposition: "rejected",
      ...(meta.directHttp ? { malformedCarriage: true as const } : {}),
      reason,
      detail: error instanceof Error ? error.message : "Invalid carriage",
      outbound: [],
      decisions: [],
    };
  }
  return accept(wire, checked);
}
