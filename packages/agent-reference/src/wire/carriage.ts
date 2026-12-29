// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09)
/** Temporary legacy serializer boundary. Bindings also accept writeDocument's bytes unchanged. */

import type { ByteMessage } from "../bindings/bytes.js";
import { BoundsError, DEFAULT_LIMITS, parseBoundedJson, resolveLimits } from "../core/limits.js";
import { ATTACHMENT_LIMITS } from "./attachments.js";
import { isMessagePacket } from "./message-packet.js";
export const DOCUMENT_MEDIA_TYPE = "application/vnd.answerable.document+json";
export const LEGACY_MEDIA_TYPE = "application/vnd.answerable.signed+json";
export const MAX_DOCUMENT_PACKET_BYTES = ATTACHMENT_LIMITS.perPacket * 1.5;
export function carriageBytes(wire: unknown): ByteMessage {
  return {
    bytes: new TextEncoder().encode(JSON.stringify(wire)),
    mediaType: isMessagePacket(wire) ? DOCUMENT_MEDIA_TYPE : LEGACY_MEDIA_TYPE,
  };
}

/** Read the packet wrapper so HTTP envelopes can recognize document copies before selection. */
export function readCarriagePacket(bytes: Uint8Array) {
  const wire = parseBoundedJson(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    resolveLimits({
      maxEnvelopeBytes: MAX_DOCUMENT_PACKET_BYTES,
      maxStringLength: 4 * Math.ceil(ATTACHMENT_LIMITS.perAttachment / 3),
    }),
  );
  if (!isMessagePacket(wire)) throw new TypeError("Malformed document carriage");
  return wire;
}

export function carriageWire(message: ByteMessage, checkLegacyWrapper = false): unknown {
  if (message.mediaType === DOCUMENT_MEDIA_TYPE) {
    const packet = readCarriagePacket(message.bytes);
    if (packet.attachments.length > ATTACHMENT_LIMITS.count)
      throw new BoundsError(
        "array-too-long",
        `Packet exceeds ${ATTACHMENT_LIMITS.count} attachments`,
      );
    return packet;
  }
  if (message.mediaType !== LEGACY_MEDIA_TYPE)
    throw new Error(
      "The current runtime requires its legacy signed serialization; the graph lane supplies the JSON-LD reader.",
    );
  const wire = parseBoundedJson(
    new TextDecoder("utf-8", { fatal: true }).decode(message.bytes),
    // The wire wrapper contains an encoded envelope, whose own decoded strings are
    // checked against maxStringLength by the ordinary inbound parser.
    resolveLimits({ maxStringLength: DEFAULT_LIMITS.maxEnvelopeBytes }),
  );
  if (checkLegacyWrapper) {
    if (!wire || typeof wire !== "object") throw new TypeError("Malformed legacy carriage");
    const wrapper = wire as Record<string, unknown>;
    if (
      Object.keys(wrapper).length !== 2 ||
      !(
        (wrapper.format === "awp-jws-compact/0.1" && typeof wrapper.jws === "string") ||
        (wrapper.format === "awp-unsigned-json/0.1" && typeof wrapper.payload === "string")
      )
    )
      throw new TypeError("Malformed legacy carriage");
  }
  return wire;
}
