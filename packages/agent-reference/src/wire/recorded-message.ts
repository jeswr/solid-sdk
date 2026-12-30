// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
/** Original full-document proofs carried inside payment contracts and record disclosures. */

import { canonicalJson, digestBytes, digestOf } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { validateMessage } from "../core/schema.js";
import type { AnyMessage } from "../core/types.js";
import { TYP } from "../mechanisms/statements.js";
import type { PinnedKey, TrustStore } from "../mechanisms/trust.js";
import { cloneAttachmentDataset } from "../model/attachments.js";
import { MessageNode } from "../model/message-nodes.js";
import { Buffer, gunzipSync, gzipSync, isDeepStrictEqual } from "../platform/index.js";
import { verifyCompact } from "./jws-compact.js";
import {
  documentConfiguration,
  inspectMessagePacket,
  isMessagePacket,
  type LocalConfigurations,
  type MessagePacket,
  messageJwsVersion,
  messageProofOptions,
  rememberMessagePacket,
  usesVersionedJws,
  verifyMessagePacket,
} from "./message-packet.js";
import { strictJson } from "./strict-json.js";

const PREFIX = "awp-jsonld-gzip:";
const CAP = 12 * 1024 * 1024;
const RESTORE_ENTRIES = 128;
const RESTORE_PROOF_CHARS = 8 * 1024 * 1024;
const RESTORE_DECODED_BYTES = 32 * 1024 * 1024;

/** Compression changes no signed byte. The full original packet is retained losslessly. */
export function encodeMessageProof(packet: MessagePacket): string {
  const bytes = Buffer.from(JSON.stringify(packet), "utf8");
  if (bytes.byteLength > CAP) throw new TypeError("Recorded packet too large");
  return PREFIX + gzipSync(bytes).toString("base64");
}

function decodeRecordedProof(
  proof: string,
): { packet: MessagePacket | undefined; byteLength: number } | undefined {
  // The legacy compact JWS is ASCII and its encoded length bounds its decoded payload.
  if (!proof.startsWith(PREFIX)) return { packet: undefined, byteLength: proof.length };
  if (proof.length > CAP) return undefined;
  try {
    const bytes = gunzipSync(Buffer.from(proof.slice(PREFIX.length), "base64"), {
      maxOutputLength: CAP,
    });
    const packet = strictJson(bytes, CAP);
    return isMessagePacket(packet) ? { packet, byteLength: bytes.byteLength } : undefined;
  } catch {
    return undefined;
  }
}

async function verifyDecodedProof(
  proof: string,
  packet: MessagePacket | undefined,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
  local?: LocalConfigurations,
) {
  const resolveActor = trust.actorResolver(trust.receiptTime(digestBytes(proof), at), ownKey);
  if (packet) {
    try {
      const declared = documentConfiguration(packet, local);
      if (!declared.signed) return undefined;
      const resolve = (id: string) => resolveActor(id.replace(/^urn:awp:key:/, ""));
      const checked = await verifyMessagePacket(packet, {
        ...messageProofOptions(declared.configuration, local),
        resolve,
        remember: false,
      });
      const pinned = checked.ok && checked.kid ? resolve(checked.kid) : undefined;
      return checked.ok && pinned
        ? { node: new MessageNode(checked.root, checked.dataset), pinned, packet }
        : undefined;
    } catch {
      return undefined;
    }
  }
  const checked = await verifyCompact(proof, {
    resolve: resolveActor,
    typ: TYP.message,
    allowedAlgs: ["EdDSA", "ES256"],
    limits: DEFAULT_LIMITS,
  });
  if (checked.outcome !== "valid") return undefined;
  const parsed = validateMessage(checked.payload);
  // CORE-L-17 fixes the profile version for each published configuration ID used by the store.
  return parsed.ok && messageJwsVersion(parsed.message.configuration, local) === "0.1"
    ? { node: MessageNode.toNode(parsed.message), pinned: checked.pinned, packet: undefined }
    : undefined;
}

async function readRecordedMessage(
  proof: string,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
  local?: LocalConfigurations,
) {
  const decoded = decodeRecordedProof(proof);
  return decoded && verifyDecodedProof(proof, decoded.packet, trust, at, ownKey, local);
}

export async function verifyRecordedMessage(
  proof: string,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
  local?: LocalConfigurations,
) {
  const read = await readRecordedMessage(proof, trust, at, ownKey, local);
  return read && { message: read.node.live, pinned: read.pinned };
}

/**
 * Read a proof from the agent's own state again, without a new decision about its sender. The
 * bytes were verified at admission, so they only have to be the ones that were saved then.
 */
export async function readSavedMessage(
  proof: string,
  saved: { readonly digest: string; readonly envelopeDigest?: string },
): Promise<AnyMessage | undefined> {
  const decoded = decodeRecordedProof(proof);
  if (!decoded) return undefined;
  const { packet } = decoded;
  if (saved.envelopeDigest && saved.envelopeDigest !== digestBytes(packet ? packet.jsonld : proof))
    return undefined;
  let message: AnyMessage | undefined;
  if (packet) message = await inspectMessagePacket(packet);
  else {
    try {
      const parsed = validateMessage(
        strictJson(Buffer.from(proof.split(".")[1] ?? "", "base64url"), CAP),
      );
      message = parsed.ok ? MessageNode.toNode(parsed.message).live : undefined;
    } catch {
      return undefined;
    }
  }
  return message && digestOf(message) === saved.digest ? message : undefined;
}

type VerifiedRecord = NonNullable<Awaited<ReturnType<typeof readRecordedMessage>>>;

function cloneMessage(node: MessageNode): MessageNode {
  // Each runtime attaches its own credential resolver to the dataset.
  return new MessageNode(node.id, cloneAttachmentDataset(node.dataset));
}

/** Share verification of the same proof across runtimes during one checkpoint restore. */
export class RecordedMessageRestore {
  readonly #entries = new Map<
    string,
    Promise<{ readonly read: VerifiedRecord; readonly key: string } | undefined>
  >();
  #proofChars = 0;
  #decodedBytes = 0;
  #closed = false;

  /** Drop the shared projections when restore finishes, including on startup failure. */
  close(): void {
    this.#closed = true;
    this.#entries.clear();
  }

  async #checked(
    proof: string,
    trust: TrustStore,
    at: string,
    local?: LocalConfigurations,
  ): Promise<VerifiedRecord | undefined> {
    // Shared restores must not reuse a projection admitted by another profile version.
    if (usesVersionedJws(local)) return readRecordedMessage(proof, trust, at, undefined, local);
    const prior = this.#entries.get(proof);
    let verification = prior;
    if (!verification) {
      if (
        this.#closed ||
        this.#entries.size >= RESTORE_ENTRIES ||
        this.#proofChars + proof.length > RESTORE_PROOF_CHARS
      ) {
        return readRecordedMessage(proof, trust, at);
      }
      const decoded = decodeRecordedProof(proof);
      if (!decoded) return undefined;
      const { packet, byteLength } = decoded;
      if (this.#decodedBytes + byteLength > RESTORE_DECODED_BYTES) {
        return verifyDecodedProof(proof, packet, trust, at);
      }
      // Reserve the decoded packet (including attachment carriage) before verification
      // yields, so simultaneous restores share the same limit.
      this.#proofChars += proof.length;
      this.#decodedBytes += byteLength;
      let retained = false;
      verification = verifyDecodedProof(proof, packet, trust, at)
        .then((read) => {
          if (!read) return undefined;
          const key = canonicalJson(read.pinned);
          retained = true;
          return { read, key };
        })
        .finally(() => {
          if (retained || this.#closed) return;
          this.#proofChars -= proof.length;
          this.#decodedBytes -= byteLength;
          this.#entries.delete(proof);
        });
      this.#entries.set(proof, verification);
    }
    const checked = await verification;
    if (!checked && !prior) return undefined;
    if (checked) {
      // The receipt and pin are specific to the runtime requesting this proof.
      const keyAt = trust.receiptTime(digestBytes(proof), at);
      const pinned = trust.actorResolver(keyAt)(checked.read.pinned.kid);
      if (pinned && canonicalJson(pinned) === checked.key) return { ...checked.read, pinned };
    }
    return readRecordedMessage(proof, trust, at);
  }

  async read(
    proof: string,
    trust: TrustStore,
    at: string,
    local?: LocalConfigurations,
  ): ReturnType<typeof verifyRecordedMessage> {
    const read = await this.#checked(proof, trust, at, local);
    return read && { message: cloneMessage(read.node).live, pinned: read.pinned };
  }

  async inspectOutgoing(
    packet: MessagePacket,
    proof: string | undefined,
    trust: TrustStore,
    at: string,
    local?: LocalConfigurations,
  ) {
    const checked = proof?.startsWith(PREFIX)
      ? await this.#checked(proof, trust, at, local)
      : undefined;
    // A checked record already passed document, attachment and shape admission. Reuse
    // its graph only when the entire packet, including all carried bytes, matches.
    if (checked?.packet && isDeepStrictEqual(checked.packet, packet)) {
      const node = cloneMessage(checked.node);
      try {
        await rememberMessagePacket(packet, node);
        return node.live;
      } catch {
        return undefined;
      }
    }
    return inspectMessagePacket(packet);
  }
}
