// AUTHORED-BY Claude Opus 5.6
/**
 * What the agent remembers about its owner, and what it has asked to remember. The addresses, the
 * exact terms that are signed and the check that a screen shows everything in a memory come from
 * @jeswr/agent-memory/contract, which the agent's own computer uses too.
 */
import { type Approval, readApprovalClaims } from "@jeswr/agent-mandate/approval";
import type { MemoryTerms, OwnerMemory } from "@jeswr/agent-memory/contract";
import { type AgentClient, AgentReadError, ConflictError, type Row } from "./client";
import { type Collection, collection, isComplete, mapBounded, selectMembers } from "./collections";
import { MEMORY_CATEGORIES, memoryScope, reissueMandate } from "./mandate-rules";
import { activateMandate, loadVerifiedMandate, readAgentIdentity } from "./mandates";
import { resourceSlug } from "./paths";
import type { ProfileSession } from "./profile";
import type { PendingApproval } from "./queue";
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
): Promise<Collection<T>> {
  const selected = selectMembers(
    (await client.list(container)).filter(
      (member) =>
        !member.container && /^[A-Za-z0-9._~-]+\.trig$/.test(member.url.slice(container.length)),
    ),
  );
  // Nothing to remember costs one listing.
  if (!selected.members.length) return collection<T>([]);
  const [shared, agentId] = await Promise.all([contract(), readAgentIdentity(client)]);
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

/** What the agent has asked to remember, whether or not it has been decided. */
export const readMemoryRequests = (client: AgentClient, owner: string) =>
  readStored(client, owner, client.paths.memoryPending, (stored) => stored);

/** What the agent remembers, each checked as the agent checks it before it uses one. */
export const readMemories = (client: AgentClient, owner: string, verifier: AgentVerifier) =>
  readStored(client, owner, client.paths.memory, async (stored): Promise<KeptMemory> => {
    const shared = await contract();
    const file = await ifPresent(() =>
      client.stored(shared.approvalEvidenceUrl(stored.id), JSON_TYPE),
    );
    const evidence = file && shared.parseMemoryEvidence(new TextDecoder().decode(file.bytes));
    if (!evidence) return { ...stored, approved: false };
    const claims = await readApprovalClaims(evidence.document, evidence.id);
    const approved =
      claims?.decision === "approve" &&
      (await verifier.verifyApproval(evidence.document, {
        id: evidence.id,
        approves: stored.terms.pending,
        termsDigest: stored.termsDigest,
      })) === "verified";
    return { ...stored, approved };
  });

export type MemoryDecision = "pending" | "approved" | "denied";
export interface MemoryRequest extends StoredMemory {
  state: MemoryDecision;
}
/**
 * What the owner has decided about each request. As on the agent's computer, a refusal of the
 * exact text beats any approval of it, and nothing settles a request on incomplete evidence.
 */
export function memoryRequests(
  requests: readonly StoredMemory[],
  approvals: readonly DisplayApproval[],
  now: number,
  complete: boolean,
): MemoryRequest[] {
  return requests.map((request) => {
    const decisions = complete
      ? approvals.filter(
          (approval) =>
            approval.approves === request.id &&
            approval.termsDigest === request.termsDigest &&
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

/** Sign again for a memory whose earlier approval has run out or whose key was removed. */
export async function renewMemory(
  client: AgentClient,
  kept: StoredMemory,
  sign: SignMemory,
  now = new Date(),
): Promise<void> {
  if (!kept.memory) throw new Error("This memory can't be shown in full, so it can't be approved.");
  await signKept(client, kept.terms, sign, now);
}

/** Why the owner's words can't be remembered as they are, or undefined when they can. */
export async function factProblem(
  fact: string,
  kept: readonly StoredMemory[],
): Promise<string | undefined> {
  const shared = await contract();
  if (kept.some(({ memory }) => memory?.fact.toLowerCase() === fact.toLowerCase()))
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
  const [shared, agentId] = await Promise.all([contract(), readAgentIdentity(client)]);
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
 * Forget a memory for good. Whatever could bring it back goes first: a leftover request with the
 * same words, then the approvals in the pod that name it. The memory itself is deleted only in
 * the version the owner was shown, and its own signature last.
 */
export async function forgetMemory(client: AgentClient, kept: StoredMemory): Promise<void> {
  const { approvalEvidenceUrl } = await contract();
  const { pending, target } = kept.terms;
  const drop = async (url: string, contentType: string) => {
    const file = await ifPresent(() => client.stored(url, contentType));
    if (file) await client.remove(url, file.etag ?? "");
  };
  const current = await ifPresent(() => client.stored(target, TRIG));
  if (current && current.etag !== kept.etag) throw new ConflictError();
  const approvals = await readApprovals(client);
  if (!isComplete(approvals)) throw new Error("Too many approvals to check");
  await drop(pending, TRIG);
  for (const row of approvals)
    if ("record" in row && row.record.approves === pending && row.record.decision === "approve")
      await drop(row.url, TRIG);
  if (current) await client.remove(target, kept.etag ?? "");
  await drop(approvalEvidenceUrl(target), JSON_TYPE);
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
/** Add these kinds of memory to the current permissions, and change nothing else in them. */
export async function allowMemories(
  client: AgentClient,
  session: ProfileSession,
  memories: readonly StoredMemory[],
  now = new Date(),
): Promise<void> {
  const mandate = await loadVerifiedMandate(client, session, now);
  if (!mandate) throw new Error("Give your agent permissions first");
  const missing = missingMemoryScope(mandate, memories);
  if (!missing.length) return;
  const next = reissueMandate(mandate, `${client.paths.mandates}${crypto.randomUUID()}.trig`);
  await activateMandate(
    client,
    session,
    { ...next, memoryScope: [...memoryScope(mandate), ...missing] },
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
