// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
/** Original full-document proofs carried inside payment contracts and record disclosures. */

import { canonicalJson } from "../core/canonical.js";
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
/** Compression changes no signed byte. The full original packet is retained losslessly. */
export function encodeMessageProof(packet: MessagePacket): string {
  const bytes = Buffer.from(JSON.stringify(packet), "utf8");
  if (bytes.byteLength > CAP) throw new TypeError("Recorded packet too large");
  return PREFIX + gzipSync(bytes).toString("base64");
}
async function readRecordedMessage(
  proof: string,
  trust: TrustStore,
  ownKey?: (kid: string) => PinnedKey | undefined,
) {
  const resolveActor = (kid: string) => trust.resolver("actor")(kid) ?? ownKey?.(kid);
  if (proof.startsWith(PREFIX)) {
    try {
      if (proof.length > CAP) return undefined;
      const bytes = gunzipSync(Buffer.from(proof.slice(PREFIX.length), "base64"), {
        maxOutputLength: CAP,
      });
      const packet = strictJson(bytes, CAP);
      if (!isMessagePacket(packet)) return undefined;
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

export async function verifyRecordedMessage(
  proof: string,
  trust: TrustStore,
  ownKey?: (kid: string) => PinnedKey | undefined,
) {
  const read = await readRecordedMessage(proof, trust, ownKey);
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

  async #checked(proof: string, trust: TrustStore): Promise<VerifiedRecord | undefined> {
    const prior = this.#entries.get(proof);
    let verification = prior;
    if (!verification) {
      if (this.#entries.size >= 128 || this.#proofChars + proof.length > 8 * 1024 * 1024) {
        return readRecordedMessage(proof, trust);
      }
      this.#proofChars += proof.length;
      verification = readRecordedMessage(proof, trust).then((read) => {
        if (read) return { read, key: canonicalJson(read.pinned) };
        this.#proofChars -= proof.length;
        this.#entries.delete(proof);
        return undefined;
      });
      this.#entries.set(proof, verification);
    }
    const checked = await verification;
    if (!checked && !prior) return undefined;
    if (checked) {
      const pinned = trust.resolver("actor")(checked.read.pinned.kid);
      if (pinned && canonicalJson(pinned) === checked.key) return { ...checked.read, pinned };
    }
    return readRecordedMessage(proof, trust);
  }

  async read(proof: string, trust: TrustStore): ReturnType<typeof verifyRecordedMessage> {
    const read = await this.#checked(proof, trust);
    return read && { message: cloneMessage(read.node).live, pinned: read.pinned };
  }

  async inspectOutgoing(packet: MessagePacket, proof: string | undefined, trust: TrustStore) {
    const checked = proof?.startsWith(PREFIX) ? await this.#checked(proof, trust) : undefined;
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
