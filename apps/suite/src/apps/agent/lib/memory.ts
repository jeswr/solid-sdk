// AUTHORED-BY Claude Opus 5.6
/**
 * What the agent remembers about its owner, and what it has asked to remember. The addresses, the
 * exact terms that are signed and the check that a screen shows everything in a memory come from
 * @jeswr/agent-memory/contract, which the agent's own computer uses too.
 */
import { type Approval, readApprovalClaims } from "@jeswr/agent-mandate/approval";
import type { MemoryEvidence, MemoryTerms, OwnerMemory } from "@jeswr/agent-memory/contract";
import { type AgentClient, AgentReadError, ConflictError, type Row } from "./client";
import {
  type Collection,
  collection,
  isComplete,
  mapBounded,
  selectMembers,
  selectTrustMembers,
} from "./collections";
import { MEMORY_CATEGORIES, memoryScope, reissueMandate } from "./mandate-rules";
import {
  AgentIdentityError,
  activateMandate,
  agentIdentity,
  loadVerifiedMandate,
} from "./mandates";
import { resourceSlug } from "./paths";
import type { ProfileSession } from "./profile";
import type { PendingApproval } from "./queue";
import { RecordTooLargeError } from "./rdf";
import { type DisplayApproval, newest, readApprovals } from "./readers";
import type { AgentVerifier } from "./verify";

const TRIG = "application/trig";
const JSON_TYPE = "application/json";
/** Its RDF libraries are only needed by an owner whose agent has something to remember. */
const contract = () => import("@jeswr/agent-memory/contract");

/** Signs a decision with the owner's key on this device and returns the signed document. */
export type SignMemory = (claims: Approval) => Promise<string>;

export interface StoredMemory {
  /** Its address: where it waits, or where it is kept. */
  id: string;
  /** Its name in a link, where the address can be used as one. */
  slug: string | undefined;
  etag: string | null;
  terms: MemoryTerms;
  termsDigest: string;
  /** Everything it says. Missing when it holds something this app can't show the owner. */
  memory?: OwnerMemory | undefined;
  at?: string | undefined;
}
export interface KeptMemory extends StoredMemory {
  /** The agent uses a memory only while the owner's signature on exactly this text holds. */
  approved: boolean;
  /** Something in the pod says the owner declined it or had it forgotten. It can't be used again. */
  refused: boolean;
  /** That is so, by the owner's own signature. Anyone who can write to the pod can claim it. */
  refusedByOwner: boolean;
}

const isGone = (error: unknown) =>
  error instanceof AgentReadError && (error.status === 404 || error.status === 410);
const ifPresent = async <T>(load: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await load();
  } catch (error) {
    if (isGone(error)) return undefined;
    throw error;
  }
};

async function readStored<T extends StoredMemory>(
  client: AgentClient,
  owner: string,
  container: string,
  finish: (stored: StoredMemory) => T | Promise<T>,
  only?: ReadonlySet<string>,
): Promise<Collection<T>> {
  const selected = selectMembers(
    (await client.list(container)).filter(
      (member) =>
        !member.container &&
        (!only || only.has(member.url)) &&
        /^[A-Za-z0-9._~-]+\.trig$/.test(member.url.slice(container.length)),
    ),
  );
  // Nothing to remember costs one listing.
  if (!selected.members.length) return collection<T>([]);
  const [shared, agentId] = await Promise.all([
    contract(),
    agentIdentity(client, owner).catch((error) => {
      // Whoever wrote that file must not hide what is kept. Nothing is approved for that agent.
      if (error instanceof AgentIdentityError) return undefined;
      throw error;
    }),
  ]);
  const waiting = container === client.paths.memoryPending;
  const rows = await mapBounded(selected.members, async ({ url }): Promise<Row<T>[]> => {
    try {
      const file = await ifPresent(() => client.stored(url, TRIG));
      // Decided or forgotten since the listing.
      if (!file) return [];
      const terms: MemoryTerms = {
        ownerWebId: owner,
        // Terms for an agent that hasn't introduced itself match nothing it would accept.
        agentId: agentId ?? "",
        pending: waiting ? url : shared.memoryPending(url, client.paths.memory),
        target: waiting ? shared.memoryTarget(url, client.paths.memory) : url,
        trig: shared.decodeMemory(file.bytes),
      };
      const read = await shared.readOwnerMemory(terms, client.paths.memory);
      // A kind of information this app has no name for is something the owner can't be shown.
      const memory = read?.categories.every((category) =>
        MEMORY_CATEGORIES.some(({ id }) => id === category),
      )
        ? read
        : undefined;
      const record = await finish({
        id: url,
        slug: resourceSlug(url),
        etag: file.etag,
        terms,
        termsDigest: shared.memoryTermsDigest(terms),
        memory,
        at: memory?.at,
      });
      return [{ url, etag: file.etag, verified: "unchecked", record }];
    } catch (error) {
      return [{ url, error }];
    }
  });
  return collection(newest(rows.flat()), { ...selected, total: selected.total });
}

/** A request, and what declining it would also end. */
export interface StagedMemory extends StoredMemory {
  /**
   * What the agent already remembers at the address where this would be kept. A refusal covers the
   * address, so it ends that memory too. Only another app puts a request there. It is "unknown"
   * when something is there that can't be shown to be the owner's: an app that can write to the
   * pod can also break the check.
   */
  replaces?: KeptMemory | "unknown" | undefined;
}
/**
 * What the agent has asked to remember, whether or not it has been decided. With a verifier, each
 * also says what declining it would end.
 */
export async function readMemoryRequests(
  client: AgentClient,
  owner: string,
  verifier?: AgentVerifier,
): Promise<Collection<StagedMemory>> {
  const requests = await readStored(
    client,
    owner,
    client.paths.memoryPending,
    (stored): StagedMemory => stored,
  );
  const records = requests.flatMap((row) => ("record" in row ? [row.record] : []));
  if (!verifier || !records.length) return requests;
  const shared = await contract();
  const targets = new Set(records.map(({ terms }) => terms.target));
  // What can't be read must not hide the request, and must not pass for nothing either.
  const [kept, names] = await Promise.all([
    readMemories(client, owner, verifier, targets),
    client.list(client.paths.memory).then((members) => new Set(members.map(({ url }) => url))),
  ]).catch(() => []);
  for (const record of records) {
    const { target } = record.terms;
    // A signature without its memory: another app may have put the memory aside.
    if (!names || (!names.has(target) && names.has(shared.approvalEvidenceUrl(target))))
      record.replaces = "unknown";
    for (const row of kept ?? []) {
      if (row.url !== target) continue;
      if (!("record" in row)) record.replaces = "unknown";
      // Anyone can write a refusal with a key nobody knows, so only the owner's own settles it.
      else if (!row.record.refusedByOwner)
        record.replaces = row.record.approved ? row.record : "unknown";
    }
  }
  return requests;
}

/** Whether something in the pod refuses a memory, and whether the owner's key signed that. */
type Refusal = { readonly verified: boolean } | undefined;
/**
 * What refuses a memory, by its address or its exact terms. The signed refusals are read once,
 * and only the ones for a memory that is there are checked. A list that can't be read in full
 * throws, because a refusal could be missing from it.
 */
async function refusals(
  client: AgentClient,
  verifier: AgentVerifier,
): Promise<(memory: StoredMemory) => Promise<Refusal>> {
  const shared = await contract();
  const { approvals, memory } = client.paths;
  const selected = selectTrustMembers(
    (await client.list(approvals)).filter(
      (member) => !member.container && member.url.endsWith(".trig"),
    ),
  );
  if (!selected.complete) throw new Error("Too many approvals to check");
  const found = await mapBounded(selected.members, async ({ url }) => {
    try {
      const { bytes } = await client.stored(url, TRIG);
      return { id: url, document: new TextDecoder().decode(bytes) };
    } catch (error) {
      // Deleted since the listing, or so large that it is no decision: neither this app nor the
      // agent writes one like that, and one such file must not close the whole Memory page.
      if (isGone(error) || error instanceof RecordTooLargeError) return undefined;
      throw error;
    }
  });
  const named = new Map<string, Set<MemoryEvidence>>();
  await shared.refusedMemories(
    found.filter((document) => document !== undefined),
    memory,
    async (document, { id, approves, termsDigest }) => {
      const evidence = { id, document };
      for (const key of [approves, termsDigest])
        named.set(key, (named.get(key) ?? new Set()).add(evidence));
      return "listed";
    },
  );
  return async ({ terms: { pending }, termsDigest }) => {
    const about = [pending, termsDigest].flatMap((key) => [...(named.get(key) ?? [])]);
    const refused = await shared.refusedMemories(
      [...new Set(about)],
      memory,
      async (document, claims) => {
        const result = await verifier.verifyApproval(document, claims);
        return typeof result === "string" ? result : result.invalid;
      },
    );
    const byAddress = refused.get(pending);
    return byAddress?.verified ? byAddress : (refused.get(termsDigest) ?? byAddress);
  };
}

/** What the agent remembers, each checked as the agent checks it before it uses one. */
export function readMemories(
  client: AgentClient,
  owner: string,
  verifier: AgentVerifier,
  only?: ReadonlySet<string>,
) {
  let refusing: ReturnType<typeof refusals> | undefined;
  return readStored(
    client,
    owner,
    client.paths.memory,
    async (stored): Promise<KeptMemory> => {
      refusing ??= refusals(client, verifier);
      const refusal = await (await refusing)(stored);
      if (refusal)
        return { ...stored, approved: false, refused: true, refusedByOwner: refusal.verified };
      const ignored = { ...stored, approved: false, refused: false, refusedByOwner: false };
      const shared = await contract();
      const file = await ifPresent(() =>
        client.stored(shared.approvalEvidenceUrl(stored.id), JSON_TYPE),
      );
      const evidence = file && shared.parseMemoryEvidence(new TextDecoder().decode(file.bytes));
      if (!evidence) return ignored;
      const claims = await readApprovalClaims(evidence.document, evidence.id);
      const approved =
        claims?.decision === "approve" &&
        (await verifier.verifyApproval(evidence.document, {
          id: evidence.id,
          approves: stored.terms.pending,
          termsDigest: stored.termsDigest,
        })) === "verified";
      return { ...ignored, approved };
    },
    only,
  );
}

export type MemoryDecision = "pending" | "approved" | "denied";
export interface MemoryRequest extends StagedMemory {
  state: MemoryDecision;
}
/**
 * What the owner has decided about each request. As on the agent's computer, a refusal covers the
 * request's address, whatever it says now, and beats any approval. An approval covers the exact
 * text only. Nothing settles a request on incomplete evidence.
 */
export function memoryRequests(
  requests: readonly StagedMemory[],
  approvals: readonly DisplayApproval[],
  now: number,
  complete: boolean,
): MemoryRequest[] {
  return requests.map((request) => {
    const decisions = complete
      ? approvals.filter(
          (approval) =>
            approval.approves === request.id &&
            (approval.decision === "deny" || approval.termsDigest === request.termsDigest) &&
            approval.verification === "verified" &&
            Date.parse(approval.createdAt) <= now &&
            Date.parse(approval.expires) > now,
        )
      : [];
    const state = decisions.some(({ decision }) => decision === "deny")
      ? "denied"
      : decisions.length
        ? "approved"
        : "pending";
    return { ...request, state };
  });
}

/**
 * Sign and store the owner's decision. The signature covers the bytes that were read for the
 * card, so a memory that changes afterwards is not approved by it. A refusal also deletes the
 * request, because the words the owner refused should not stay in the pod.
 */
export async function decideMemory(
  client: AgentClient,
  request: StoredMemory,
  decision: "approve" | "deny",
  sign: SignMemory,
  now = new Date(),
): Promise<void> {
  if (decision === "approve" && !request.memory)
    throw new Error("This memory can't be shown in full, so it can't be approved.");
  const { memoryApprovalExpiry } = await contract();
  const id = `${client.paths.approvals}${crypto.randomUUID()}.trig`;
  const document = await sign({
    id,
    approves: request.id,
    termsDigest: request.termsDigest,
    expires: memoryApprovalExpiry(now),
    decision,
  });
  await client.create(id, document, TRIG);
  if (decision === "deny" && request.etag)
    // The signed refusal is what counts: the agent never saves a request that has one.
    await client.remove(request.id, request.etag).catch(() => {});
}

/** The owner's signature on a memory, in the place where the agent looks for it. */
async function signKept(client: AgentClient, terms: MemoryTerms, sign: SignMemory, now: Date) {
  const shared = await contract();
  const url = shared.approvalEvidenceUrl(terms.target);
  const document = await sign({
    id: url,
    approves: terms.pending,
    termsDigest: shared.memoryTermsDigest(terms),
    expires: shared.memoryApprovalExpiry(now),
    decision: "approve",
  });
  const current = await ifPresent(() => client.stored(url, JSON_TYPE));
  const body = shared.writeMemoryEvidence({ id: url, document });
  if (current) await client.replace(url, body, current.etag ?? "", JSON_TYPE);
  else await client.create(url, body, JSON_TYPE);
}

/** Sign for a memory that has no approval that counts. One that was refused stays refused. */
export async function renewMemory(
  client: AgentClient,
  kept: KeptMemory,
  sign: SignMemory,
  now = new Date(),
): Promise<void> {
  if (!kept.memory) throw new Error("This memory can't be shown in full, so it can't be approved.");
  if (kept.refused) throw new Error("This memory was refused, so it can't be approved again.");
  await signKept(client, kept.terms, sign, now);
}

/** Why the owner's words can't be remembered as they are, or undefined when they can. */
export async function factProblem(
  fact: string,
  kept: readonly KeptMemory[],
): Promise<string | undefined> {
  const shared = await contract();
  if (
    kept.some(
      ({ approved, memory }) => approved && memory?.fact.toLowerCase() === fact.toLowerCase(),
    )
  )
    return "Your agent already remembers that.";
  return {
    ok: undefined,
    empty: "Type something for your agent to remember.",
    control: "That text has characters that can't be seen. Type it again instead of pasting it.",
    "too-long": `That is too long. Keep it to ${shared.MAX_REMEMBER_FACT_LENGTH} characters or fewer.`,
  }[shared.checkRememberFact(fact) ?? "ok"];
}

/**
 * Remember the owner's own words straight away. Typing them here and pressing the button is the
 * decision, so this writes the memory with its signature, as the agent would after an approval.
 */
export async function addMemory(
  client: AgentClient,
  owner: string,
  fact: string,
  sign: SignMemory,
  now = new Date(),
): Promise<void> {
  const [shared, agentId] = await Promise.all([contract(), agentIdentity(client, owner)]);
  if (!agentId) throw new Error("Your agent hasn't introduced itself yet.");
  const memory = await shared.prepareOwnerMemory({
    ownerWebId: owner,
    agentId,
    container: client.paths.memory,
    source: client.paths.memory,
    fact,
    batchId: crypto.randomUUID(),
    now,
  });
  // The signature first: on its own it says nothing, and a memory without one is never used.
  await signKept(client, memory, sign, now);
  await client.create(memory.target, memory.trig, TRIG);
}

/**
 * Forget a memory for good. Its approval would still be valid in anyone's copy of the files, so
 * the owner first signs a refusal, which the agent and this app put before any approval of
 * anything at this memory's address.
 * Nothing is deleted until that is stored. Then goes whatever could bring the memory back: a
 * leftover request with the same words, and the approvals in the pod that name it. The memory
 * itself is deleted only in the version the owner was shown, and its own signature last.
 *
 * Without `sign`, on a device that has no key, the files are only deleted: whoever puts them back
 * brings the memory back.
 */
export async function forgetMemory(
  client: AgentClient,
  kept: StoredMemory,
  verifier: AgentVerifier,
  sign: SignMemory | undefined,
  now = new Date(),
): Promise<void> {
  const shared = await contract();
  const { pending, target } = kept.terms;
  const evidenceUrl = shared.approvalEvidenceUrl(target);
  const drop = async (url: string, contentType: string) => {
    const file = await ifPresent(() => client.stored(url, contentType));
    if (file) await client.remove(url, file.etag);
  };
  const current = await ifPresent(() => client.stored(target, TRIG));
  if (current && current.etag !== kept.etag) throw new ConflictError();
  const approvals = await readApprovals(client, verifier);
  if (!isComplete(approvals)) throw new Error("Too many approvals to check");
  if (sign) {
    // This covers the address, so also any words the owner approved there before they were changed.
    const id = `${client.paths.approvals}${crypto.randomUUID()}.trig`;
    const document = await sign({
      id,
      approves: pending,
      termsDigest: kept.termsDigest,
      expires: shared.memoryApprovalExpiry(now),
      decision: "deny",
    });
    await client.create(id, document, TRIG);
  }
  await drop(pending, TRIG);
  for (const row of approvals)
    if ("record" in row && row.record.approves === pending && row.record.decision === "approve")
      await drop(row.url, TRIG);
  if (current) await client.remove(target, current.etag);
  await drop(evidenceUrl, JSON_TYPE);
}

/** The conversation a memory came from, as the chat screen names it. */
export function memoryConversation(
  client: Pick<AgentClient, "paths">,
  memory: OwnerMemory,
): string | undefined {
  const { conversations } = client.paths;
  if (!memory.source.startsWith(conversations)) return undefined;
  const [slug, turn, ...more] = memory.source.slice(conversations.length).split("/");
  return slug && turn && !more.length && resourceSlug(`${conversations}${slug}`) === slug
    ? slug
    : undefined;
}

type Permissions = Awaited<ReturnType<typeof loadVerifiedMandate>>;
/** The kinds of memory among these that the current permissions leave out. */
export function missingMemoryScope(
  mandate: NonNullable<Permissions>,
  memories: readonly StoredMemory[],
): string[] {
  const allowed = new Set(memoryScope(mandate));
  return [...new Set(memories.flatMap(({ memory }) => memory?.categories ?? []))].filter(
    (category) => !allowed.has(category),
  );
}
/** Whether the agent may use these memories: it needs permissions, and ones that cover them. */
export function memoryUse(
  mandate: Permissions,
  memories: readonly StoredMemory[],
): "allowed" | "no-permissions" | "not-allowed" {
  if (!mandate) return "no-permissions";
  return missingMemoryScope(mandate, memories).length ? "not-allowed" : "allowed";
}
/** Add exactly these kinds of memory to the current permissions, and change nothing else. */
export async function allowMemories(
  client: AgentClient,
  session: ProfileSession,
  categories: readonly string[],
  now = new Date(),
): Promise<void> {
  const mandate = await loadVerifiedMandate(client, session, now);
  if (!mandate) throw new Error("Give your agent permissions first");
  const allowed = memoryScope(mandate);
  const missing = categories.filter((category) => !allowed.includes(category));
  if (!missing.length) return;
  const next = reissueMandate(mandate, `${client.paths.mandates}${crypto.randomUUID()}.trig`);
  await activateMandate(
    client,
    session,
    { ...next, memoryScope: [...allowed, ...missing] },
    now,
    mandate,
  );
}

/** Everything that waits for the owner's answer, counted the same way wherever it is shown. */
export function waitingForOwner(
  queue: readonly PendingApproval[],
  memories: readonly MemoryRequest[],
) {
  return {
    // The agent can't do what the permissions forbid, so there is nothing to answer.
    requests: queue.filter((row) => row.state === "pending" && row.reason !== "Never"),
    memories: memories.filter((request) => request.state === "pending"),
  };
}
