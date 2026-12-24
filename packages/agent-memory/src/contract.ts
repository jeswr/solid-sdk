// AUTHORED-BY Claude Opus 5.6
/**
 * What the agent's computer and the owner's app must agree on about one memory: where it is
 * kept, the exact terms an approval signs, how it is written and what it is allowed to say.
 * Browser-safe: no I/O, no credentials and no Node imports of its own. Both sides import this
 * module, so neither can drift from the other.
 */
import { type Approval, readApprovalClaims } from "@jeswr/agent-mandate/approval";
import { digestBytes } from "@jeswr/agent-model";
import {
  type Batch,
  buildNanopublications,
  createFactAssertion,
  memoryCategory,
  type Nanopublications,
  parseNanopublications,
  pkgId,
  serializeNanopublications,
} from "@jeswr/pkg-memory";
import { digestQuads } from "@jeswr/solid-vc";
import { DataFactory as df } from "n3";
import type { RememberClaim } from "./types.js";

export { agentIdentities } from "./identity.js";

const SCHEMA = "https://schema.org/";
const YEAR_MS = 365.25 * 86_400_000;

/**
 * How long an owner's decision about a memory stays valid. A memory is recalled only while its
 * approval verifies, so this is how long it lasts. The approval covers one exact text, at one
 * address, for one owner and one agent; it can't authorise anything else, so a long validity
 * adds no authority. The owner ends it by forgetting the memory, which signs a refusal of that
 * address (see `refusedMemories`), or by removing the signing key. Deleting the files alone
 * doesn't end it: whoever kept a copy could put them back. A refusal is valid as long.
 */
export const MEMORY_APPROVAL_YEARS = 100;
export const memoryApprovalExpiry = (now: Date): string =>
  new Date(now.getTime() + MEMORY_APPROVAL_YEARS * YEAR_MS).toISOString();

/** The last part of a memory's address. Throws unless `url` is a memory directly in `container`. */
export function memoryName(url: string, container: string): string {
  if (!url.startsWith(container) || !/^[A-Za-z0-9._~-]+\.trig$/.test(url.slice(container.length)))
    throw new TypeError("Expected a directly contained memory TriG resource");
  return url.slice(container.length);
}
export const pendingContainer = (container: string) => new URL("pending/", container).href;
export const approvalEvidenceUrl = (target: string) => `${target}.approval.json`;
/** Where an approved pending memory is kept, and where one that is kept was pending. */
export const memoryTarget = (pending: string, container: string) =>
  new URL(memoryName(pending, pendingContainer(container)), container).href;
export const memoryPending = (target: string, container: string) =>
  new URL(memoryName(target, container), pendingContainer(container)).href;

export interface MemoryTerms {
  readonly ownerWebId: string;
  readonly agentId: string;
  /** The memory's address while it waits. It is the proposal that an approval names. */
  readonly pending: string;
  readonly target: string;
  /** The stored text, exactly. */
  readonly trig: string;
}
/** The digest an approval signs: these exact bytes, for this owner, agent and destination. */
export const memoryTermsDigest = (terms: MemoryTerms): string =>
  digestBytes(
    JSON.stringify([
      "remember",
      terms.ownerWebId,
      terms.agentId,
      terms.pending,
      terms.target,
      terms.trig,
    ]),
  );

/** The stored bytes as text, losslessly: malformed UTF-8 throws and a leading mark is kept. */
export const decodeMemory = (bytes: Uint8Array): string =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

export interface MemoryEvidence {
  readonly id: string;
  readonly document: string;
}
/** The approval kept beside a memory. It is only read here: its signature is checked on use. */
export function parseMemoryEvidence(text: string): MemoryEvidence | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    "document" in value &&
    typeof value.document === "string"
    ? { id: value.id, document: value.document }
    : undefined;
}
export const writeMemoryEvidence = ({ id, document }: MemoryEvidence): string =>
  JSON.stringify({ id, document });

/**
 * What was refused: the address each refusal names (where the memory waited) and the digest of
 * the terms it was signed for, each with whether the owner's signature on it was checked.
 */
export type RefusedMemories = ReadonlyMap<string, { readonly verified: boolean }>;
/** Whether a memory was refused, by its address, whatever its text is now, or by its exact terms. */
export const isRefused = (
  refused: { has(addressOrDigest: string): boolean },
  pending: string,
  termsDigest: string,
): boolean => refused.has(pending) || refused.has(termsDigest);
/**
 * Which memories the owner has refused or made the agent forget, from the signed documents in the
 * approvals folder. A refusal ends every approval of anything at the same address, whichever is
 * newer: each memory has an address of its own, and whoever can write to the pod can change the
 * text there before the owner refuses it and put the approved text back afterwards. `verify`
 * returns `"verified"`, or why not: a refusal whose key can't be found any more still counts,
 * because an unread or removed key must not bring a memory back. One with a wrong signature or
 * that has run out doesn't count. To remember the same words again takes a new memory, which has
 * a new address.
 */
export async function refusedMemories(
  documents: readonly MemoryEvidence[],
  container: string,
  verify: (document: string, claims: Approval) => Promise<string>,
): Promise<RefusedMemories> {
  const refused = new Map<string, { verified: boolean }>();
  for (const { id, document } of documents) {
    const claims = await readApprovalClaims(document, id);
    if (claims?.decision !== "deny" || !claims.approves.startsWith(pendingContainer(container)))
      continue;
    const covers = [claims.approves, claims.termsDigest];
    if (covers.every((key) => refused.get(key)?.verified)) continue;
    const result = await verify(document, claims);
    if (result !== "verified" && result !== "key") continue;
    for (const key of covers)
      refused.set(key, { verified: result === "verified" || refused.get(key)?.verified === true });
  }
  return refused;
}

/** `@jeswr/pkg-memory` caps an origin quote, which is the whole fact, at 300 code points. */
export const MAX_REMEMBER_FACT_LENGTH = 300;
/** Why a fact is refused before anything is staged. */
export type RememberFactRefusal = "empty" | "control" | "too-long";
// At least one character that is not whitespace, a separator, a control or a format character.
const VISIBLE = /[^\p{White_Space}\p{Z}\p{Cc}\p{Cf}]/u;
/**
 * Characters that a reader can't see but a model can: controls other than tab and line breaks,
 * bidirectional overrides, invisible format characters and tags, lone surrogates, and variation
 * selectors beyond the one an emoji needs. Joiners and direction marks belong to real writing.
 */
const HIDDEN =
  /(?![\t\n\r\u200c-\u200f])[\p{Cc}\p{Cf}\p{Cs}]|[\u{e0100}-\u{e01ef}]|[\ufe00-\ufe0f]{2}/u;

/**
 * Check the trimmed text of a fact: `undefined` when it may be remembered, otherwise why not.
 * Every path that remembers the owner's words uses this check.
 */
export function checkRememberFact(fact: string): RememberFactRefusal | undefined {
  if (!VISIBLE.test(fact)) return "empty";
  if (HIDDEN.test(fact)) return "control";
  if ([...fact].length > MAX_REMEMBER_FACT_LENGTH) return "too-long";
  return undefined;
}
/**
 * The claim behind the owner's own words at `source`: a self-reported preference with property
 * id `note`. Call only with a fact `checkRememberFact` accepted.
 */
export function rememberClaim(source: string, fact: string): RememberClaim {
  return {
    fact: { template: "preference", value: { propertyID: "note", value: fact } },
    categories: ["pd:Preference"],
    origin: { kind: "owner-conversation", source, quote: fact },
  };
}

export const memoryFileName = (ownerWebId: string, batchId: string) =>
  `${pkgId("agent-memory", ownerWebId, batchId).slice("urn:uuid:".length)}.trig`;

/** One claim as the nanopublication batch that both sides write and read. */
export function rememberBatch(
  ownerWebId: string,
  agentId: string,
  claim: RememberClaim,
  batchId: string,
): Batch {
  const { origin } = claim;
  return {
    batch_id: batchId,
    worker: { agent_id: agentId, agent_label: "Agent memory" },
    sources: [{ id: "origin", kind: "document", url: origin.source }],
    claims: [
      {
        id: "claim",
        assertion: createFactAssertion(ownerWebId, claim.fact),
        categories: claim.categories.map(memoryCategory),
        epistemic: origin.kind === "owner-conversation" ? "SelfReportedExplicit" : "Inferred",
        evidence: [{ source: "origin", ...(origin.quote ? { quote: origin.quote } : {}) }],
        ...(origin.kind === "inference" ? { inference: { rule: origin.rule } } : {}),
      },
    ],
  };
}

export interface PreparedMemory extends MemoryTerms {
  readonly termsDigest: string;
}
/** The owner's own words, ready to be stored, with the terms that their approval must sign. */
export async function prepareOwnerMemory(options: {
  readonly ownerWebId: string;
  readonly agentId: string;
  readonly container: string;
  readonly source: string;
  readonly fact: string;
  readonly batchId: string;
  readonly now: Date;
}): Promise<PreparedMemory> {
  const { ownerWebId, agentId, container, source, fact, batchId, now } = options;
  const refusal = checkRememberFact(fact);
  if (refusal) throw new TypeError(`This can't be remembered: ${refusal}`);
  const trig = await serializeNanopublications(
    await buildNanopublications(
      rememberBatch(ownerWebId, agentId, rememberClaim(source, fact), batchId),
      { owner: ownerWebId, generatedAt: now.toISOString() },
    ),
  );
  const target = new URL(memoryFileName(ownerWebId, batchId), container).href;
  const terms = {
    ownerWebId,
    agentId,
    pending: memoryPending(target, container),
    target,
    trig,
  };
  return { ...terms, termsDigest: memoryTermsDigest(terms) };
}

/** Everything a stored memory says, so that a screen showing these fields shows all of it. */
export interface OwnerMemory {
  readonly fact: string;
  /** The resource the owner said it in. */
  readonly source: string;
  readonly categories: readonly string[];
  readonly at: string;
}
function literal(data: Nanopublications, graph: string, predicate: string): string | undefined {
  const found = data.dataset.getObjects(null, df.namedNode(predicate), df.namedNode(graph));
  return found.length === 1 && found[0]?.termType === "Literal" ? found[0].value : undefined;
}
/**
 * Read a stored memory for the person who is asked to sign it, or `undefined` when it holds
 * anything the fields above don't show: another fact, owner, agent or address, a different way
 * of knowing it, a second statement, a changed quotation, hidden characters or any extra
 * property. The fields are written out again and must give the same RDF dataset. Comments and
 * layout of the file are not compared; recall never returns them.
 */
export async function readOwnerMemory(
  terms: MemoryTerms,
  container: string,
): Promise<OwnerMemory | undefined> {
  const { ownerWebId, agentId, pending, target, trig } = terms;
  try {
    const data = await parseNanopublications(trig, pending);
    const [np, ...more] = data.nanopubs;
    const source = np?.evidence[0]?.source;
    const fact = np && literal(data, np.assertionId, `${SCHEMA}value`);
    if (!np || more.length || source === undefined || fact === undefined) return undefined;
    if (checkRememberFact(fact) || HIDDEN.test(source)) return undefined;
    if (
      memoryTarget(pending, container) !== target ||
      memoryName(target, container) !== memoryFileName(ownerWebId, np.batch)
    )
      return undefined;
    const again = await buildNanopublications(
      rememberBatch(
        ownerWebId,
        agentId,
        { ...rememberClaim(source, fact), categories: np.categories },
        np.batch,
      ),
      { owner: ownerWebId, generatedAt: np.generatedAt },
    );
    if ((await digestQuads([...again.dataset])) !== (await digestQuads([...data.dataset])))
      return undefined;
    return { fact, source, categories: np.categories, at: np.generatedAt };
  } catch {
    // Not a memory this version writes, so there is nothing it can vouch for showing.
    return undefined;
  }
}
