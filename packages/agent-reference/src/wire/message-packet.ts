// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
/** Complete document carriage. No compatibility envelope is emitted here. */

import { canonicalJson, digestOf } from "../core/canonical.js";
import { DEFAULT_LIMITS, type PilotLimits } from "../core/limits.js";
import type { AnyMessage } from "../core/types.js";
import { materializeAttachments } from "../model/attachments.js";
import { type MessageNode, requireMessageNode } from "../model/message-nodes.js";
import { Buffer } from "../platform/index.js";
import { configurationById } from "../profile/configurations.js";
import { type Configuration, profileVersion } from "../suites/registry.js";
import {
  type AttachmentDocument,
  admitAttachments,
  checkCarriageSize,
  type DocumentAttachment,
  readAttachmentDocument,
  writeAttachmentDocument,
} from "./attachments.js";
import {
  type Authenticity,
  assertEmbeddedJwsPayloads,
  digest,
  type SignOptions,
  sign,
  verify,
} from "./authenticity.js";
import { DocumentError } from "./contexts.js";
import { outerProof } from "./data-integrity-proof.js";
import { type ReadResult, readJson, refusal, toTrig, toTurtle, validateRoot } from "./document.js";
import { type PublicKeyRecord, peekHeader } from "./jws-compact.js";

export interface MessagePacket {
  readonly format: "awp-jsonld/0.1";
  /** Exact UTF-8 document bytes, including the pinned context and authenticity proof. */
  readonly jsonld: string;
  readonly attachments: readonly DocumentAttachment[];
}

/** Shared native carriage for explicitly signed or signature-stripped test senders. */
export async function writeMessagePacket(
  node: MessageNode,
  options: SignOptions | { readonly unsigned: true; readonly limits?: PilotLimits },
): Promise<MessagePacket> {
  const prepared = await writeAttachmentDocument(node, options);
  const document =
    "unsigned" in options ? prepared.document : await sign(prepared.document, options);
  return {
    format: "awp-jsonld/0.1",
    jsonld: JSON.stringify(document),
    attachments: prepared.attachments,
  };
}

/** Restore the exact unsigned graph and carriage retained while principal review is pending. */
export async function readHeldMessagePacket(
  packet: MessagePacket,
  limits: PilotLimits,
): Promise<AttachmentDocument> {
  const read = await readAttachmentDocument(packet.jsonld, packet.attachments, { limits });
  if (!read.ok)
    throw new DocumentError(
      read.detail,
      read.reason === "bounds-exceeded" ? "bounds-exceeded" : "malformed",
    );
  requireMessageNode(read.root, read.dataset);
  return {
    document: readJson(packet.jsonld, limits),
    attachments: packet.attachments,
    dataset: read.dataset,
  };
}
export interface PacketDocumentView {
  readonly jsonld: string;
  readonly context: string | readonly string[];
  readonly rdf: string;
  readonly attachments: readonly {
    readonly digest: string;
    readonly mediaType: string;
    readonly byteLength: number;
  }[];
}
const cache = new WeakMap<
  object,
  {
    node: MessageNode;
    view: PacketDocumentView;
    attachments: readonly DocumentAttachment[];
    repeatedProof?: string;
  }
>();
export function isMessagePacket(value: unknown): value is MessagePacket {
  return (
    !!value &&
    typeof value === "object" &&
    Object.keys(value).every((key) => ["format", "jsonld", "attachments"].includes(key)) &&
    (value as MessagePacket).format === "awp-jsonld/0.1" &&
    typeof (value as MessagePacket).jsonld === "string" &&
    Array.isArray((value as MessagePacket).attachments)
  );
}
export async function rememberMessagePacket(
  packet: MessagePacket,
  node: MessageNode,
): Promise<void> {
  const document = readJson(packet.jsonld);
  const named = node.dataset.getGraphs(null, null, null).some((g) => g.termType !== "DefaultGraph");
  const { proof, ...unsigned } = document;
  const jws = proof && typeof proof === "object" && "jws" in proof ? proof.jws : undefined;
  const repeatedProof =
    typeof jws === "string" &&
    jws.split(".")[1] === Buffer.from(canonicalJson(unsigned)).toString("base64url")
      ? jws
      : undefined;
  cache.set(packet, {
    node,
    attachments: packet.attachments.map((attachment) => ({ ...attachment })),
    repeatedProof,
    view: {
      jsonld: packet.jsonld,
      context: document["@context"] as string | string[],
      rdf: await (named ? toTrig(node.dataset) : toTurtle(node.dataset)),
      attachments: packet.attachments.map(({ digest, mediaType, byteLength }) => ({
        digest,
        mediaType,
        byteLength,
      })),
    },
  });
}
export function packetDocumentView(wire: unknown): PacketDocumentView | undefined {
  return wire && typeof wire === "object" ? cache.get(wire)?.view : undefined;
}
export function cachedMessage(wire: unknown): AnyMessage | undefined {
  return wire && typeof wire === "object" ? cache.get(wire)?.node.live : undefined;
}
/** The parsed projection belongs only to the exact document and attachments read. */
export function cachedMessageProjection(wire: MessagePacket) {
  const entry = cache.get(wire);
  if (
    entry?.view.jsonld === wire.jsonld &&
    entry.attachments.length === wire.attachments.length &&
    entry.attachments.every((saved, index) => {
      const current = wire.attachments[index];
      return (
        current?.bytes === saved.bytes &&
        current.digest === saved.digest &&
        current.mediaType === saved.mediaType &&
        current.byteLength === saved.byteLength
      );
    })
  )
    return { node: entry.node, repeatedProof: entry.repeatedProof };
}
/** Display only. The actual integrity boundary always verifies again with pinned material. */
export async function inspectMessagePacket(wire: unknown): Promise<AnyMessage | undefined> {
  if (!isMessagePacket(wire)) return undefined;
  const read = await readAttachmentDocument(wire.jsonld, wire.attachments);
  if (!read.ok) return undefined;
  try {
    await validateRoot(materializeAttachments(read.dataset), read.root);
    const node = requireMessageNode(read.root, read.dataset);
    await rememberMessagePacket(wire, node);
    return node.live;
  } catch {
    return undefined;
  }
}
export async function verifyMessagePacket(
  packet: MessagePacket,
  options: {
    suite: Authenticity;
    jwsVersion?: string;
    local?: LocalConfigurations;
    resolve: (id: string) => PublicKeyRecord | undefined;
    unsigned?: boolean;
    limits?: PilotLimits;
    /** Cache the packet's presentation for trace consumers holding the packet. */
    remember?: boolean;
  },
): Promise<ReadResult & { readonly kid?: string }> {
  try {
    checkCarriageSize(packet.jsonld, packet.attachments);
    const read = options.unsigned
      ? await readAttachmentDocument(packet.jsonld, packet.attachments, { limits: options.limits })
      : await verify(packet.jsonld, "application/ld+json", options);
    if (!read.ok) return read;
    if (!options.unsigned)
      await admitAttachments(read.dataset, packet.jsonld, packet.attachments, read.root);
    const materialized = materializeAttachments(read.dataset);
    if (options.suite === "jws" && options.jwsVersion === "0.2" && packet.attachments.length)
      assertEmbeddedJwsPayloads(materialized, read.root);
    await validateRoot(materialized, read.root);
    const node = requireMessageNode(read.root, read.dataset);
    // A JSON-LD projection can express the configuration differently from the routing hint.
    const named = messageProofOptions(node.configuration, options.local);
    if (
      !options.unsigned &&
      (named.suite !== options.suite ||
        (named.suite === "jws" && named.jwsVersion !== (options.jwsVersion ?? "0.1")))
    )
      return {
        ok: false,
        reason: "configuration-mismatch",
        detail: "configuration differs from proof profile",
      };
    if (options.remember !== false) await rememberMessagePacket(packet, node);
    const document = readJson(packet.jsonld);
    const kid = options.unsigned
      ? undefined
      : options.suite === "data-integrity"
        ? outerProof(read.dataset, read.root).proof.verificationMethod
        : peekHeader(String((document.proof as Record<string, unknown>).jws)).kid;
    return { ...read, ...(kid ? { kid } : {}) };
  } catch (error) {
    return refusal(error);
  }
}
export interface LocalConfigurations {
  readonly configuration?: Configuration;
  readonly configurations?: Readonly<Record<string, Configuration>>;
}

/** Use the local definition of exactly the wire configuration, even during proof routing. */
export function messageJwsVersion(wireId: string, local?: LocalConfigurations): string {
  const mapped =
    local?.configurations && Object.hasOwn(local.configurations, wireId)
      ? local.configurations[wireId]
      : undefined;
  const selected =
    mapped?.pilotConfiguration === wireId
      ? mapped
      : local?.configuration?.pilotConfiguration === wireId
        ? local.configuration
        : undefined;
  return profileVersion(
    selected?.layers.authenticity === "jws" ? selected : undefined,
    "authenticity",
  );
}

export function messageProofOptions(wireId: string, local?: LocalConfigurations) {
  const integrity = configurationById(wireId)?.integrity;
  const suite: Authenticity =
    integrity?.status === "selected" && integrity.mechanism === "data-integrity"
      ? "data-integrity"
      : "jws";
  return { suite, local, jwsVersion: messageJwsVersion(wireId, local) };
}

/** Whether a message under this configuration can be a compact JWS (CORE-L-17). */
export function sealsAsCompactJws(wireId: string, local?: LocalConfigurations): boolean {
  const { suite, jwsVersion } = messageProofOptions(wireId, local);
  return suite === "jws" && jwsVersion === "0.1";
}

export function usesVersionedJws(local?: LocalConfigurations): boolean {
  return (
    !!local &&
    [local.configuration, ...Object.values(local.configurations ?? {})].some(
      (config) => config && messageJwsVersion(config.pilotConfiguration, local) !== "0.1",
    )
  );
}

/** Match already verified retries before charging for a fresh message. */
export function messageProofReplayDigest(
  packet: MessagePacket,
  limits: PilotLimits,
  local?: LocalConfigurations,
): string | undefined {
  if (!usesVersionedJws(local)) return;
  try {
    const { proof, ...unsigned } = readJson(packet.jsonld, limits);
    if (messageJwsVersion(configurationId(unsigned.configuration), local) !== "0.2") return;
    const candidate = proof as { type?: unknown; jws?: unknown } | undefined;
    if (
      candidate?.type !== "JwsProof" ||
      typeof candidate.jws !== "string" ||
      Object.keys(candidate).length !== 2
    )
      return;
    const [head, payload, signature, extra] = candidate.jws.split(".", 4);
    if (!head || !signature || extra !== undefined) return;
    const canonical = canonicalJson(unsigned);
    if (payload && payload !== Buffer.from(canonical).toString("base64url")) return;
    // The pre-verification quota counts a newly signed proof as a new arrival, so a retry reuses the signature.
    return digestOf([canonical, head, signature, packet.attachments]);
  } catch {
    return undefined; // A routing hint cannot admit malformed input.
  }
}

/** A document can write its configuration as an identifier or as a node with one. */
function configurationId(reference: unknown): string {
  const node = reference as { id?: unknown; "@id"?: unknown } | null | undefined;
  const configuration = node?.id ?? node?.["@id"];
  return typeof configuration === "string" ? configuration : String(reference ?? "");
}

export function documentConfiguration(packet: MessagePacket): {
  configuration: string;
  signed: boolean;
} {
  const document = readJson(packet.jsonld);
  return {
    configuration: configurationId(document.configuration),
    signed: document.proof !== undefined || document.proofGraph !== undefined,
  };
}

/**
 * Routing hint only: the kid a JWS document's outer proof names. The caller must still verify
 * the exact document with whatever key this selects. Undefined when absent or unreadable.
 */
export function declaredJwsKid(packet: MessagePacket): string | undefined {
  try {
    const proof = readJson(packet.jsonld).proof as Record<string, unknown> | undefined;
    if (!proof || typeof proof.jws !== "string") return undefined;
    const kid = peekHeader(proof.jws).kid;
    return typeof kid === "string" ? kid : undefined;
  } catch {
    return undefined;
  }
}

/** Who a document says sent it, for whom and for which purpose. */
export interface DeclaredRouting {
  readonly actor?: string;
  readonly onBehalfOf?: string;
  readonly purpose?: string;
}

/**
 * Routing hints only, read before any proof is checked: the sender's binding and the block of
 * the declared party are decided again on the verified graph. Empty when unreadable.
 */
export function declaredRouting(packet: MessagePacket): DeclaredRouting {
  try {
    const document = readJson(packet.jsonld);
    const included = Array.isArray(document["@included"]) ? document["@included"] : [];
    const node = (value: unknown): Record<string, unknown> => {
      if (!value || typeof value !== "object") return {};
      const { id } = value as { id?: unknown };
      const full = included.find((item) => typeof id === "string" && item?.id === id);
      return { ...full, ...value };
    };
    // Offered terms are carried as a list of named values.
    const proposed = (terms: unknown) => {
      const items = node(terms).itemListElement;
      const named = Array.isArray(items) ? items.map(node) : [];
      return node(named.find((item) => item.name === "purpose")?.domainValue).id;
    };
    const from = node(document.from);
    const body = node(document.body);
    const hints = {
      actor: from.actor,
      onBehalfOf: from.onBehalfOf,
      purpose:
        document.kind === "invoke"
          ? body.purpose
          : document.kind === "propose"
            ? proposed(body.terms)
            : undefined,
    };
    return Object.fromEntries(
      Object.entries(hints).filter(([, value]) => typeof value === "string"),
    );
  } catch {
    return {};
  }
}

/** Unverified outer proof routing hint for the inbound limiter. */
export function declaredSender(
  packet: MessagePacket,
  limits: PilotLimits,
): { signed: boolean; kid?: string } {
  try {
    const { proof, proofGraph } = readJson(packet.jsonld, limits);
    const keyFrom = (item: unknown): string | undefined => {
      if (!item || typeof item !== "object") return undefined;
      const { jws, verificationMethod } = item as Record<string, unknown>;
      if (typeof jws === "string") return peekHeader(jws).kid;
      if (typeof verificationMethod === "string")
        return verificationMethod.replace(/^urn:awp:key:/, "");
      if (
        verificationMethod &&
        typeof verificationMethod === "object" &&
        "id" in verificationMethod &&
        typeof verificationMethod.id === "string"
      )
        return verificationMethod.id.replace(/^urn:awp:key:/, "");
      return undefined;
    };
    const hint = keyFrom(proof);
    if (hint) return { signed: true, kid: hint };
    if (
      proofGraph &&
      typeof proofGraph === "object" &&
      "@graph" in proofGraph &&
      Array.isArray(proofGraph["@graph"])
    )
      return { signed: true, kid: proofGraph["@graph"].map(keyFrom).find(Boolean) };
    return { signed: proof !== undefined || proofGraph !== undefined };
  } catch {
    // The integrity check owns malformed input. Budget it with unattributed signed traffic.
    return { signed: true };
  }
}

/** Inspector metadata only; the gate independently verifies the indicated proof. */
export function packetProofInfo(
  packet: MessagePacket,
  actorKey = "pinned actor key",
): { summary: string; raw: Record<string, unknown> } | undefined {
  const document = readJson(packet.jsonld);
  const proof = document.proof as Record<string, unknown> | undefined;
  if (!proof) {
    const node = cache.get(packet)?.node;
    if (node) {
      try {
        return {
          summary: `signed (eddsa-rdfc-2022, ${actorKey})`,
          raw: { ...outerProof(node.dataset, node.id).proof },
        };
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
  if (proof.type === "JwsProof" && typeof proof.jws === "string") {
    const raw = peekHeader(proof.jws);
    return { summary: `signed (JWS ${raw.alg ?? "unknown"}, ${actorKey})`, raw };
  }
  return { summary: `signed (eddsa-rdfc-2022, ${actorKey})`, raw: { ...proof } };
}

export async function packetDocumentDigest(
  packet: MessagePacket,
  suite: Authenticity,
): Promise<string> {
  return digest(readJson(packet.jsonld), suite);
}

/** Native documents always fit the default document bounds; hosts may tighten them. */
export function nativeDocumentLimits(limits: PilotLimits): PilotLimits {
  return {
    ...limits,
    maxEnvelopeBytes: Math.min(limits.maxEnvelopeBytes, DEFAULT_LIMITS.maxEnvelopeBytes),
    maxStringLength: Math.min(limits.maxStringLength, DEFAULT_LIMITS.maxStringLength),
    maxJsonDepth: Math.min(limits.maxJsonDepth, DEFAULT_LIMITS.maxJsonDepth),
    maxJsonNodes: Math.min(limits.maxJsonNodes, DEFAULT_LIMITS.maxJsonNodes),
    maxArrayLength: Math.min(limits.maxArrayLength, DEFAULT_LIMITS.maxArrayLength),
  };
}
