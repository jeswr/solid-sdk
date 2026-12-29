// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
/** Original full-document proofs carried inside payment contracts and record disclosures. */

import { canonicalJson, digestBytes } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { validateMessage } from "../core/schema.js";
import { TYP } from "../mechanisms/statements.js";
import type { PinnedKey, TrustStore } from "../mechanisms/trust.js";
import { cloneAttachmentDataset } from "../model/attachments.js";
import { MessageNode } from "../model/message-nodes.js";
import { Buffer, gunzipSync, gzipSync, isDeepStrictEqual } from "../platform/index.js";
import { configurationById } from "../profile/configurations.js";
import { verifyCompact } from "./jws-compact.js";
import {
  documentConfiguration,
  inspectMessagePacket,
  isMessagePacket,
  type MessagePacket,
  rememberMessagePacket,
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

/** Recover the exact wire for a fresh integrity check after a held message is approved. */
export function recordedWire(proof: string) {
  const decoded = decodeRecordedProof(proof);
  if (!decoded) return;
  return decoded.packet ?? { format: "awp-jws-compact/0.1" as const, jws: proof };
}

async function verifyDecodedProof(
  proof: string,
  packet: MessagePacket | undefined,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
) {
  const resolveActor = trust.actorResolver(trust.receiptTime(digestBytes(proof), at), ownKey);
  if (packet) {
    try {
      const declared = documentConfiguration(packet);
      if (!declared.signed) return undefined;
      const cfg = configurationById(declared.configuration);
      const suite =
        cfg?.integrity.status === "selected" && cfg.integrity.mechanism === "data-integrity"
          ? "data-integrity"
          : "jws";
      const resolve = (id: string) => resolveActor(id.replace(/^urn:awp:key:/, ""));
      const checked = await verifyMessagePacket(packet, { suite, resolve, remember: false });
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
  return parsed.ok
    ? { node: MessageNode.toNode(parsed.message), pinned: checked.pinned, packet: undefined }
    : undefined;
}

async function readRecordedMessage(
  proof: string,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
) {
  const decoded = decodeRecordedProof(proof);
  return decoded && verifyDecodedProof(proof, decoded.packet, trust, at, ownKey);
}

export async function verifyRecordedMessage(
  proof: string,
  trust: TrustStore,
  at: string,
  ownKey?: (kid: string) => PinnedKey | undefined,
) {
  const read = await readRecordedMessage(proof, trust, at, ownKey);
  return read && { message: read.node.live, pinned: read.pinned };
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
  ): Promise<VerifiedRecord | undefined> {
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
  ): ReturnType<typeof verifyRecordedMessage> {
    const read = await this.#checked(proof, trust, at);
    return read && { message: cloneMessage(read.node).live, pinned: read.pinned };
  }

  async inspectOutgoing(
    packet: MessagePacket,
    proof: string | undefined,
    trust: TrustStore,
    at: string,
  ) {
    const checked = proof?.startsWith(PREFIX) ? await this.#checked(proof, trust, at) : undefined;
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
