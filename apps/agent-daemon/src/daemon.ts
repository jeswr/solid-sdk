// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6
import { AuditHeadChangedError, type AuditRecord, verifyLedger } from "@jeswr/agent-audit";
import { linkedGateHead } from "@jeswr/agent-audit/verify";
import {
  type BridgeMessage,
  ChannelParseError,
  type InboundRawMessage,
} from "@jeswr/agent-channels";
import {
  AccountRecordError,
  ProposalRefusedError,
  type ProposalRelease,
  proposalApprovalTerms,
} from "@jeswr/agent-executor";
import {
  type ActionProposal,
  canonicalJson,
  digestBytes,
  digestOf,
  podRecordSchema,
} from "@jeswr/agent-model";
import { GatewayError, type ModelCall } from "@jeswr/agent-model-gateway";
import { CONFIG_ED25519 } from "@jeswr/agent-reference";
import { importInbound } from "@jeswr/agentic-legacy-bridge";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type ClientCredentialsOptions, forClientCredentials } from "@jeswr/pod-auth/node";
import { DEFAULT_CONNECTOR_RUN_TIMEOUT_MS } from "@jeswr/pod-connectors";
import { createNotifications, type Subscription, type Timers } from "@jeswr/pod-notifications";
import { createPodClient } from "@jeswr/storage-client";
import { z } from "zod";
import { createConnectorsJob } from "./connectors.js";
import {
  createConversationWatcher,
  DRAFT_OFF_REASON,
  QUESTION_GONE_REASON,
} from "./conversations.js";
import {
  type Gate,
  type GateVerdict,
  inboundAuditDecision,
  outboundAuditDecision,
  type ParseRefusal,
} from "./gate.js";
import { modelCallRecord, type TaskContext } from "./instrumentation.js";
import { scrubLog } from "./logging.js";
import { checkedProposalResult } from "./proposal-results.js";
import { AwpError } from "./settings.js";
import type {
  AuthenticatedComposition,
  Daemon,
  DaemonAccount,
  DaemonOptions,
  ProposalResult,
} from "./types.js";
import { PodWorkspace } from "./workspace.js";

export const POLL_MS = 30_000;
export const HEARTBEAT_MS = 60_000;
export function pollInterval(category: DaemonAccount["category"]): number {
  return { email: 120_000, chat: 30_000, social: 300_000 }[category];
}
const systemTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
const triageSchema = z.object({
  primary: z.enum(["noise", "waiting", "action", "needs_reply", "fyi", "read_later"]),
  urgency: z.enum(["urgent", "not_urgent"]),
  confidence: z.number().min(0).max(1),
});
function insideBoundary(root: string, boundary: readonly string[] | undefined): boolean {
  // isWithinPodScope resolves relative input against the base; require an absolute URL.
  return (
    URL.canParse(root) &&
    Array.isArray(boundary) &&
    boundary.some((entry) => typeof entry === "string" && isWithinPodScope(entry, root))
  );
}

/** pod-auth retains credentials and supplies every authenticated pod request. */
export async function composeDaemon(options: {
  credentials: ClientCredentialsOptions;
  storageRoot: string;
  ownerWebId: string;
  privateTypeIndex: string;
  /** Canonical owner profile document; defaults to the configured WebID document. */
  profileDocumentUrl?: string;
  /**
   * Opt-in scheduled connector sync (CON-A2). Off by default: the job, including a
   * `prepare`-supplied one, is composed only when `enabled` is true.
   */
  connectors?: { readonly enabled?: boolean };
  prepare: (
    workspace: PodWorkspace,
  ) => Promise<Omit<DaemonOptions, "workspace" | "notifications" | "ownerWebId">>;
}): Promise<AuthenticatedComposition> {
  // Credentials attach only inside the boundary; a storage root outside it would fail later
  // with unauthenticated 401s, so refuse the misconfiguration before logging in.
  if (!insideBoundary(options.storageRoot, options.credentials.boundary))
    throw new TypeError("storageRoot must lie inside credentials.boundary");
  const auth = await forClientCredentials(options.credentials);
  try {
    const { storage } = await createPodClient({ fetch: auth.fetch, storage: options.storageRoot });
    // Discovery may resolve a different root; it must stay inside the boundary too.
    if (!insideBoundary(storage.root, options.credentials.boundary))
      throw new Error("Discovered storage root is outside the credential boundary");
    const workspace = new PodWorkspace({
      io: auth.fetch,
      storage,
      root: storage.root,
      ownerWebId: options.ownerWebId,
      privateTypeIndex: options.privateTypeIndex,
    });
    const prepared = await options.prepare(workspace);
    const connectors =
      options.connectors?.enabled === true
        ? (prepared.connectors ??
          createConnectorsJob({
            podRoot: storage.root,
            webId: options.ownerWebId,
            profileDocumentUrl:
              options.profileDocumentUrl ?? (options.ownerWebId.split("#", 1)[0] as string),
            podFetch: auth.fetch,
            now: prepared.now,
            log: prepared.log,
          }))
        : undefined;
    const daemon = createDaemon({
      ...prepared,
      connectors,
      ownerWebId: options.ownerWebId,
      workspace,
      notifications: createNotifications({
        fetch: auth.fetch,
        storage,
        // Only for a server on this computer: the same exception the credentials were given.
        ...(options.credentials.allowInsecureLoopback && { allowInsecureLoopback: true }),
      }),
    });
    return { auth, daemon, connectors, close: () => auth.logout() };
  } catch (error) {
    await auth.logout();
    if (error instanceof AwpError) throw error;
    throw new Error("Daemon composition failed");
  }
}

/** The proposal the gate released, without the preview and terms digest the projector fills in. */
function projectedTerms({ renderedPreview: _preview, intent, ...proposal }: ActionProposal) {
  const { termsDigest: _digest, ...terms } = intent;
  return { ...proposal, intent: terms };
}

/** Serial account passes keep shared bindings and durable cursors ordered. */
export function createDaemon(o: DaemonOptions): Daemon {
  if (!o.gate || typeof o.gate.check !== "function") throw new Error("Missing inbound gate");
  if (typeof o.memory?.recall !== "function") throw new Error("Missing runtime memory");
  const proposerContext = {
    ...o.proposerContext,
    memoryRecall: (query: string) => o.memory.recall(query),
  };
  // Only a gate the daemon opens can sign the declaration. Never drop a trusted declaration.
  if (o.proposerImplementation && typeof o.gate.open !== "function")
    throw new Error(
      "proposerImplementation requires a gate the daemon opens; pass core to openGate instead",
    );
  const proposerImplementation = o.proposerImplementation && { ...o.proposerImplementation };
  if (typeof o.executor?.checkEntry !== "function")
    throw new Error("Missing executor projection check");
  if (typeof o.enqueue !== "function") throw new Error("Missing executor outbox queue");
  const now = o.now ?? Date.now;
  const timers = o.timers ?? systemTimers;
  const accounts = o.accounts.map((account) => ({ ...account }));
  if (
    new Set(accounts.map((a) => a.id)).size !== accounts.length ||
    accounts.some(
      (a) =>
        !/^[a-z0-9][a-z0-9-]{0,39}$/.test(a.id) ||
        !/^[a-z0-9][a-z0-9-]{0,39}$/.test(a.binding.id) ||
        !["email", "chat", "social"].includes(a.category),
    )
  )
    throw new Error("Invalid daemon accounts");
  const limits = { ...(o.limits ?? { maxItems: 100, maxBytes: 4 * 1024 * 1024 }) };
  if (
    !Number.isSafeInteger(limits.maxItems) ||
    limits.maxItems <= 0 ||
    !Number.isSafeInteger(limits.maxBytes) ||
    limits.maxBytes <= 0
  )
    throw new Error("Invalid ingest bounds");
  const identity = { owner: o.ownerWebId, agent: o.agentWebId };
  /** Audit and gate failures: they end the session even where other errors are contained. */
  const fatalErrors = new WeakSet<object>();
  const fatal = (error: unknown) => {
    if (typeof error === "object" && error !== null) fatalErrors.add(error);
    return error;
  };
  const append = (record: AuditRecord) =>
    appendAudit(record).catch((error) => {
      throw fatal(error);
    });
  const appendAudit = async (record: AuditRecord) => {
    const evidence = { ...record, ...identity };
    const existing = o.audit
      .entries()
      .filter(
        (entry) => entry.record.type !== "ledger-checkpoint" && entry.record.id === evidence.id,
      );
    if (existing.length > 0) {
      if (existing.length !== 1 || canonicalJson(existing[0]?.record) !== canonicalJson(evidence))
        throw new Error("Audit replay conflict");
      await o.audit.sync();
      return;
    }
    await o.audit.append(evidence, new Date(now()).toISOString());
  };
  async function calls(records: readonly ModelCall[], task: TaskContext, proposal?: string) {
    for (const call of records)
      await append({
        ...modelCallRecord(call),
        ...(call.inputTokens !== undefined && call.outputTokens !== undefined
          ? { tokens: call.inputTokens + call.outputTokens }
          : {}),
        latencyMs: Math.round(call.latencyMs),
        ...(proposal ? { proposal } : {}),
        ...task,
      });
  }
  /** Whether the ledger holds evidence that an earlier pass reached this result's projection. */
  function auditedEarlier(result: ProposalResult): boolean {
    const calls = new Set(result.calls.map((call) => call.id));
    const proposals = new Set(result.proposals.map((proposal) => proposal.id));
    return o.audit
      .entries()
      .some(
        ({ record }) =>
          (record.type === "model-call" && calls.has(record.id)) ||
          (record.type === "proposal" && proposals.has(record.id)),
      );
  }
  /** Whether an earlier pass checked and published this proposal with exactly these terms. */
  function publishedEarlier({ id, intent }: ActionProposal): boolean {
    return o.audit
      .entries()
      .some(
        ({ record }) =>
          record.type === "proposal" &&
          record.id === id &&
          record.termsDigest === intent.termsDigest,
      );
  }
  type SessionGate = Pick<Gate, "check" | "head" | "anchor" | "release"> &
    Partial<
      Pick<
        Gate,
        | "recordParseRefusal"
        | "decisions"
        | "evidence"
        | "verifyAnchor"
        | "recoverAnchor"
        | "setReleaseAudit"
      >
    >;
  // Check/release, head capture and audit append must stay together relative to witnessing.
  let gateWork: Promise<unknown> = Promise.resolve();
  function inGateOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = gateWork.then(work);
    gateWork = next.catch(() => undefined);
    return next;
  }
  type GateDecision = Extract<AuditRecord, { type: "gate-decision" }>;
  function gateDecision(
    fields: Pick<
      GateDecision,
      | "direction"
      | "outcome"
      | "reason"
      | "messageDigest"
      | "gateSeq"
      | "gateHash"
      | "taskId"
      | "conversation"
    >,
  ) {
    const { gateSeq, gateHash } = fields;
    return append({
      ...fields,
      type: "gate-decision",
      id: `urn:sha256:${digestOf({ gateSeq, gateHash }).slice(8)}`,
      configuration: CONFIG_ED25519,
      ...identity,
    });
  }
  async function reconcileGate(gate: SessionGate) {
    if (!gate.decisions) return;
    const after = o.audit
      .entries()
      .reduce((max, { record }) => Math.max(max, linkedGateHead(record)?.seq ?? 0), 0);
    for (const decision of gate.decisions(after)) await gateDecision(decision);
  }
  async function recoverGate(gate: SessionGate) {
    if (gate.evidence) {
      const entries = o.audit.entries();
      const evidence = gate.evidence();
      const verified = verifyLedger(entries, { ...evidence, allowUnwitnessedAnchors: true });
      if (!verified.ok)
        throw new Error(`Audit ledger ${verified.problem} at record ${verified.firstBadSeq}`);
      const witnessed = new Set(evidence.witnessedHeads.map(({ seq, hash }) => `${seq}:${hash}`));
      const orphans: Extract<AuditRecord, { type: "record-anchor" }>[] = [];
      for (const { record, seq } of entries) {
        if (record.type !== "record-anchor") continue;
        if (!(await gate.verifyAnchor?.(record)))
          throw new Error(`Audit ledger invalid anchor signature at record ${seq}`);
        if (!witnessed.has(`${record.seq}:${record.hash}`)) orphans.push(record);
      }
      for (const record of orphans) {
        if (!gate.recoverAnchor) throw new Error("Gate cannot recover the retained audit anchor");
        await gate.recoverAnchor(record);
      }
      if (orphans.length) await o.audit.sync();
    }
    await reconcileGate(gate);
  }
  async function recordGate(gate: SessionGate, fields: ReturnType<typeof inboundAuditDecision>) {
    if (gate.decisions) return reconcileGate(gate);
    const head = gate.head();
    await gateDecision({ ...fields, gateSeq: head.seq, gateHash: head.hash });
  }
  function anchorAudit(gate: SessionGate) {
    return inGateOrder(async () => {
      for (;;) {
        const entries = o.audit.entries();
        const head = entries.at(-1);
        if (!head) return;
        if (!verifyLedger(entries).ok) throw new Error("Audit ledger integrity failure");
        if (head.record.type === "record-anchor") {
          await o.audit.sync();
          return;
        }
        const { seq, hash } = head;
        let mirrorFailure: { error: unknown } | undefined;
        let published = false;
        try {
          await gate.anchor({ seq, hash }, async (jws) => {
            const record = {
              type: "record-anchor",
              id: `urn:sha256:${digestOf({ seq, hash, event: "record-anchor" }).slice(8)}`,
              seq,
              hash,
              jws,
              ...identity,
            } as const;
            try {
              await append(record);
            } catch (error) {
              // A failed mirror can follow a successful local append. The gate can
              // witness that durable row while the daemon reports the mirror failure.
              if (
                !o.audit
                  .entries()
                  .some((entry) => canonicalJson(entry.record) === canonicalJson(record))
              )
                throw error;
              mirrorFailure = { error };
            }
            published = true;
          });
          if (!published) throw new Error("Gate did not publish its audit anchor");
          if (mirrorFailure) throw mirrorFailure.error;
          return;
        } catch (error) {
          // An executor write can win the race. No witness is persisted for a stale head.
          if (!(error instanceof AuditHeadChangedError) || o.audit.entries().at(-1)?.hash === hash)
            throw error;
        }
      }
    });
  }
  /**
   * Gate, project, audit and publish one cached result's proposals: the single path for every
   * proposal, whether it came from a channel message or an owner conversation turn.
   * Returns the finalised result, which is durable before any proposal or audit is published.
   */
  async function publish(
    key: string,
    cached: ProposalResult,
    task: TaskContext,
    gate: SessionGate,
  ): Promise<ProposalResult | undefined> {
    let result = cached;
    const entries = [];
    const refused = [...(result.refused ?? [])];
    for (const proposal of result.proposals) {
      let entry: Awaited<ReturnType<DaemonOptions["project"]>>;
      let signed: ReturnType<Gate["release"]> | undefined;
      let audited: ReturnType<Gate["release"]> | undefined;
      let gateRelease: Extract<ProposalRelease, { ok: true }>;
      // Private copies: the projector can mutate every object it is handed.
      const draft = structuredClone(proposal);
      let released: ProposalRelease | undefined;
      const keep = (result: ProposalRelease) => {
        released ??= structuredClone(result);
      };
      const taskFields = { taskId: task.taskId, conversation: task.conversation };
      const recordRelease = (result: Awaited<ReturnType<Gate["release"]>>) =>
        recordGate(gate, { ...outboundAuditDecision(proposal, result), ...taskFields }).then(
          () => result,
        );
      gate.setReleaseAudit?.({
        proposalDigest: digestOf(proposal),
        task: taskFields,
        record(result) {
          if (audited) throw new Error("Outbox gate release mismatch");
          keep(result);
          audited = recordRelease(result);
          return audited;
        },
      });
      const sign = () => {
        signed ??= inGateOrder(async () => {
          const result = await gate.release(proposal);
          keep(result);
          return audited ?? recordRelease(result);
        }).then((result) => structuredClone(result));
        return signed;
      };
      try {
        // Snapshot the entry before any await lets the projector change it.
        entry = structuredClone(await o.project(proposal, sign));
        await signed;
        await audited;
        const release = released as ProposalRelease | undefined;
        if (!release?.ok || entry.renderable.compactJws !== release.renderable.compactJws)
          throw new Error("Outbox gate release mismatch");
        gateRelease = release;
      } catch (error) {
        // Surface a failed audit even if a projector converts it to a typed refusal.
        try {
          await signed;
          await audited;
        } catch (failure) {
          throw fatal(failure);
        }
        // Gate release, its audit and the projection that signs stay fatal.
        if (!(error instanceof ProposalRefusedError)) throw fatal(error);
        if (
          error.reason === "pending-agreement" &&
          released?.ok === false &&
          released.reason === "pending-agreement"
        )
          return undefined;
        refused.push({ id: proposal.id, reason: error.reason });
        continue;
      } finally {
        gate.setReleaseAudit?.(undefined);
      }
      // The projector supplies only the preview and the terms digest. The intent (binding,
      // target, recipient, amount, purpose) and validity are the ones the gate released.
      // Fatal like the release mismatch above: a projector that changes released terms after
      // the gate signed is a broken host, not a pod blip to retry.
      if (canonicalJson(projectedTerms(entry.proposal)) !== canonicalJson(projectedTerms(draft)))
        throw fatal(new Error("Outbox proposal mismatch"));
      if (entry.proposal.intent.termsDigest !== digestOf(proposalApprovalTerms(entry)))
        throw fatal(new Error("Outbox terms digest mismatch"));
      // CORE-OUT-7: the owner approves the gate's own summary and the exact channel preview on
      // every channel. The executor checks this with what it sends with. It gets the entry only
      // after publication below, so it can't send one that was refused here. A retried pass can't
      // take back what it already published: the owner may have answered, and the outbox may
      // hold it. The executor checks it again at every send.
      if (!publishedEarlier(entry.proposal)) {
        const checked = await o.executor.checkEntry(entry, gateRelease);
        if (!checked.ok) {
          refused.push({ id: proposal.id, reason: checked.reason });
          continue;
        }
      }
      entries.push(entry);
    }
    result = checkedProposalResult({
      calls: result.calls,
      proposals: entries.map((entry) => entry.proposal),
      ...(refused.length > 0 && { refused }),
      ...(result.reply && { reply: result.reply }),
    });
    // Publish only the finalized proposals returned by the trusted outbox projection.
    // Keep the original result durable until this replacement succeeds, so retries
    // retain model-call and proposal identities even if projection or fsync fails.
    await o.proposalResults.put(key, result);
    const proposalIds = [...result.proposals, ...refused].map(({ id }) => id);
    await calls(result.calls, task, proposalIds.length === 1 ? proposalIds[0] : undefined);
    for (const { id, reason } of refused) {
      await append({
        type: "decision",
        id: `urn:sha256:${digestOf({ proposal: id, task: task.taskId, event: "gate-refusal" }).slice(8)}`,
        proposal: id,
        status: "refused",
        reason: /^[a-z][a-z0-9-]{0,63}$/.test(reason) ? reason : "gate-refused",
        ...task,
      });
    }
    for (const entry of entries) {
      const proposal = entry.proposal;
      if (o.workspace.proposalLocation(proposal.id) === proposal.id)
        await o.workspace.proposal(proposal);
      else await o.workspace.confirmLegacyProposal(proposal);
      const terms = proposalApprovalTerms(entry);
      await append({
        type: "proposal",
        id: proposal.id,
        proposal: proposal.id,
        terms,
        termsDigest: digestOf(terms),
        ...task,
      });
      await o.enqueue(entry);
    }
    return result;
  }
  /** The owner's current settings for the account. Unreadable settings allow nothing. */
  async function allows(account: DaemonAccount, action: "read" | "triage" | "draft") {
    try {
      const access = await o.executor.accountAccess({ id: account.id }, account.binding.id);
      return access[action] === true;
    } catch (error) {
      // Only a mapping problem is named: the operator has to correct it in the host.
      const reason = error instanceof AccountRecordError ? ` (${error.message})` : "";
      o.log?.(scrubLog(`Account settings unavailable; the account is not used${reason}`));
      return false;
    }
  }
  /**
   * Refuse what a conversation may not ask of the owner: proposals for a channel on which they
   * turned Draft off for one of the host's accounts, and those of a question that is `gone`. The
   * projector picks the account later, after the gate has signed, so with several accounts on a
   * channel each of them must allow it. A refusal stands, whatever the settings say afterwards.
   */
  async function withoutBlockedDrafts(result: ProposalResult, gone = false) {
    if (result.proposals.length === 0) return result;
    const asked = new Set<string>();
    const refusedEarlier = new Set<string>();
    for (const { record } of o.audit.entries()) {
      if (record.type === "proposal") asked.add(record.id);
      else if (record.type === "decision" && record.reason === DRAFT_OFF_REASON && record.proposal)
        refusedEarlier.add(record.proposal);
    }
    const blocked = new Set<string>();
    for (const binding of new Set(result.proposals.map(({ intent }) => intent.binding)))
      for (const account of accounts)
        if (account.binding.id === binding && !(await allows(account, "draft")))
          blocked.add(binding);
    const proposals: ProposalResult["proposals"][number][] = [];
    const refused = [...(result.refused ?? [])];
    for (const proposal of result.proposals) {
      const { id, intent } = proposal;
      if (refusedEarlier.has(id)) refused.push({ id, reason: DRAFT_OFF_REASON });
      // The owner was already asked, and may have answered.
      else if (asked.has(id)) proposals.push(proposal);
      else if (gone) refused.push({ id, reason: QUESTION_GONE_REASON });
      else if (blocked.has(intent.binding)) refused.push({ id, reason: DRAFT_OFF_REASON });
      else proposals.push(proposal);
    }
    return checkedProposalResult({ ...result, proposals, ...(refused.length && { refused }) });
  }
  async function accountPass(account: DaemonAccount, gate: SessionGate) {
    if (!(await allows(account, "read"))) return;
    const cursor = await o.checkpoints.get(account.id);
    const batch = await account.binding.ingest.list({ id: account.id }, cursor, limits);
    if (
      batch.items.length + (batch.refusals?.length ?? 0) > limits.maxItems ||
      batch.items.reduce((n, item) => n + Buffer.byteLength(item.raw), 0) > limits.maxBytes
    )
      throw new Error("Ingest bound exceeded");
    if (batch.next === undefined) throw new Error("Missing ingest cursor");
    const cache = new Map<InboundRawMessage, BridgeMessage>();
    const parsed: { message: BridgeMessage; id: string; verdict: GateVerdict }[] = [];
    let waiting = false;
    const source = { binding: account.binding.id, account: account.id };
    const batchKey = { ...source, cursor: cursor ?? null };
    await inGateOrder(() => reconcileGate(gate));
    async function recordRefusal(refusal: ParseRefusal, item: string | number) {
      await inGateOrder(async () => {
        const digest = "raw" in refusal ? digestBytes(refusal.raw) : refusal.digest;
        const replayKey = digestOf({ ...batchKey, item, digest, reason: refusal.reason });
        const verdict = await gate.recordParseRefusal?.({ ...source, ...refusal, replayKey });
        if (verdict?.outcome === "refused") await recordGate(gate, inboundAuditDecision(verdict));
        if (verdict?.outcome !== "refused" || verdict.reason === "indeterminate")
          throw new Error("Inbound gate could not record the parser refusal");
      });
    }
    // importInbound prepares its ACL before pulling. Complete all checks before invoking it.
    for (const [index, { digest, reason }] of (batch.refusals ?? []).entries()) {
      await recordRefusal({ digest, reason }, index);
    }
    for (const item of batch.items) {
      let message: BridgeMessage;
      try {
        message = account.binding.ingest.parse(item);
      } catch (error) {
        if (!(error instanceof ChannelParseError)) throw new Error("Reader parse failed");
        await recordRefusal({ raw: item.raw, reason: error.reason }, item.id);
        continue;
      }
      const verdict = await inGateOrder(async () => {
        const replayKey = digestOf({ ...batchKey, item: item.id, digest: message.rawSha256 });
        const checked = await gate.check({ ...source, message, replayKey });
        await recordGate(gate, inboundAuditDecision(checked));
        return checked;
      });
      if (verdict.outcome === "admitted" || verdict.outcome === "unstructured") {
        cache.set(item, message);
        parsed.push({ message, id: item.id, verdict });
      } else if (verdict.outcome === "waiting") {
        // Keep the cursor, but still admit the rest of the batch, including a possible settlement.
        waiting = true;
      } else if (verdict.outcome !== "refused" || verdict.reason === "indeterminate") {
        throw new Error("Inbound gate could not check the batch");
      }
    }
    if (cache.size === 0) {
      if (!waiting) await o.checkpoints.put(account.id, batch.next);
      return;
    }
    // Reading was turned off meanwhile: keep the cursor, so nothing is lost if it is allowed again.
    if (!(await allows(account, "read"))) return;
    const inbox = await o.workspace.inbox(account.binding.id, account.id);
    await importInbound({
      container: inbox,
      ownerWebId: o.ownerWebId,
      interpretingAgentWebId: o.agentWebId,
      writeFetch: o.workspace.io,
      interpreter: o.interpreter,
      now: new Date(now()),
      adapter: {
        channel: account.binding.id,
        async pullInbound() {
          return [...cache.keys()];
        },
        parse(item) {
          const observed = cache.get(item);
          if (!observed) throw new Error("Missing checked message");
          return observed;
        },
      },
    });
    for (const { message, id, verdict } of parsed) {
      const source = o.workspace.messageUrl(inbox, id);
      const thread =
        account.binding.ingest.threadKey?.(message) ?? message.threadId ?? message.messageId ?? id;
      const key = digestOf({ account: account.id, source, digest: message.rawSha256 });
      // Identity precedes any model call and is stable across cursor replay/restart.
      // Hash routing context so untrusted titles, labels and proposal IDs cannot select it.
      const task: TaskContext = Object.freeze({
        taskId: `task-${key.slice(8)}`,
        conversation: `urn:sha256:${digestOf({ account: account.id, thread }).slice(8)}`,
        agent: o.agentWebId,
        owner: o.ownerWebId,
      });
      await append({
        type: "ingest",
        id: `urn:sha256:${digestOf({ source, digest: message.rawSha256 }).slice(8)}`,
        messageDigest: `sha-256:${message.rawSha256}`,
        ...task,
      });
      if (!(await allows(account, "read"))) return;
      if (!(await allows(account, "triage"))) continue;
      let extraction: Awaited<
        ReturnType<typeof o.gateway.reader.extract<z.infer<typeof triageSchema>>>
      >;
      try {
        const labelled = { ...message, gate: verdict };
        extraction = await o.gateway.reader.extract(labelled, triageSchema);
      } catch (error) {
        if (error instanceof GatewayError) await calls(error.calls, task);
        throw new Error("Reader extraction failed");
      }
      await calls(extraction.calls, task);
      const triage = triageSchema.parse(extraction.data);
      await o.workspace.triage(source, triage);
      if (!(await allows(account, "draft"))) continue;
      let result = await o.proposalResults.get(key);
      if (result) {
        const cached = checkedProposalResult(result);
        result = cached;
        const legacy = cached.proposals.filter(
          (proposal) => o.workspace.proposalLocation(proposal.id) !== proposal.id,
        );
        if (legacy.length > 0) {
          const published: boolean[] = [];
          for (const proposal of legacy)
            published.push(
              o.workspace.legacyProposal(proposal.id) &&
                (await o.workspace.legacyProposalPublished(proposal.id)),
            );
          if (auditedEarlier(cached) || published.includes(true)) {
            // An earlier release projected this result into the outbox before auditing or
            // publishing it. Keep its IDs end to end: re-projection is then idempotent, while
            // a repaired ID would add a second outbox entry for the same proposal.
            if (published.includes(false))
              throw new Error("Legacy proposal already projected; manual migration needed");
          } else {
            result = checkedProposalResult({
              calls: cached.calls,
              proposals: cached.proposals.map((proposal) => ({
                ...proposal,
                id: o.workspace.proposalLocation(proposal.id),
              })),
            });
            // No evidence of projection: repair durably before the outbox sees the new IDs.
            await o.proposalResults.put(key, result);
          }
        }
      } else {
        const flagged = await o.isFlagged(account.id, thread);
        if (!flagged && verdict.outcome !== "admitted") continue;
        let generated: Awaited<ReturnType<DaemonOptions["gateway"]["proposer"]["propose"]>>;
        try {
          generated = await o.gateway.proposer.propose(
            [{ source, message, triage, gate: verdict }],
            proposerContext,
          );
        } catch (error) {
          if (error instanceof GatewayError) await calls(error.calls, task);
          throw new Error("Proposer failed");
        }
        result = checkedProposalResult({
          calls: generated.calls,
          proposals: generated.proposals.map((untrusted) =>
            podRecordSchema.parse({
              ...untrusted,
              type: "action-proposal",
              id: o.workspace.proposalLocation(untrusted.id),
              state: "proposed",
              wasGeneratedBy:
                generated.calls.find((call) => call.id === untrusted.wasGeneratedBy)?.id ??
                `urn:sha256:${digestOf({ source, id: untrusted.id }).slice(8)}`,
            }),
          ),
        });
        // No proposal or model-call evidence may escape before its replay data is durable.
        await o.proposalResults.put(key, result);
      }
      if (!(await publish(key, result, task, gate))) waiting = true;
    }
    if (!waiting) await o.checkpoints.put(account.id, batch.next);
  }
  let active = false;
  async function session(repeat: boolean, signal?: AbortSignal) {
    if (active) throw new Error("Daemon already running");
    active = true;
    let release: (() => Promise<void>) | undefined;
    let gateSession: Gate | undefined;
    let recordingGate: SessionGate | undefined;
    let sealFailure: unknown;
    let sealing = Promise.resolve();
    let subscription: Subscription | undefined;
    let fault = false;
    let authority: Promise<void> = Promise.resolve();
    let maintenance: Promise<void> = Promise.resolve();
    let maintenanceFailure: { error: unknown } | undefined;
    let maintenanceTimer: unknown;
    let stopped = false;
    let heartbeat = -Infinity;
    const connectorController = new AbortController();
    const connectorSignal = signal
      ? AbortSignal.any([signal, connectorController.signal])
      : connectorController.signal;
    let connectorTask: Promise<void> = Promise.resolve();
    const disposers: (() => void)[] = [];
    let conversations: ReturnType<typeof createConversationWatcher> | undefined;
    // A conversation notification ends the loop's pause early, so a turn waits for no poll.
    let woken = false;
    let wakeUp: (() => void) | undefined;
    const wake = () => {
      if (!conversations) return;
      woken = true;
      wakeUp?.();
    };
    /** One connectors pass, bounded by the job's run limit (it cannot hold the lease). */
    const connectorPass = async (job: NonNullable<DaemonOptions["connectors"]>) => {
      if (signal?.aborted) return;
      const limit = new AbortController();
      const handle = timers.setTimeout(
        () => limit.abort(),
        job.runTimeoutMs ?? DEFAULT_CONNECTOR_RUN_TIMEOUT_MS,
      );
      try {
        await job.tick(AbortSignal.any([connectorSignal, limit.signal]));
      } catch {
        o.log?.(scrubLog("Connectors pass failed"));
      } finally {
        timers.clearTimeout(handle);
      }
    };
    const invalidate = (kind: "control" | "approval") => {
      // Invoke synchronously: the executor fences in-flight snapshots before waiting.
      try {
        const task =
          kind === "approval"
            ? o.executor.onApprovalChange()
            : o.executor.onControlOrMandateChange();
        // A failed hook must not release the lease ahead of its siblings. Discard
        // completed results so recurring polls never retain a history of arrays.
        const settled = task.catch(() => {
          fault = true;
        });
        authority = Promise.all([authority, settled]).then(() => undefined);
      } catch {
        fault = true;
      }
    };
    const requireHealthyMaintenance = () => {
      // A seal failure is the specific cause; report it ahead of a generic maintenance failure.
      if (sealFailure !== undefined) throw sealFailure;
      if (maintenanceFailure) throw maintenanceFailure.error;
      if (fault) throw new Error("Authority reconciliation failed");
    };
    const maintain = async () => {
      invalidate("control");
      invalidate("approval");
      await authority;
      requireHealthyMaintenance();
      // Owner-approved memory writes run under the lease, never while the agent is stopped.
      // The fence is checked again for each record right before its write. Memory faults are
      // isolated per record and never fence outbound effects; counts only, no record content.
      if (o.remember && (await o.executor.status()) !== "stopped") {
        const outcomes = await o.remember
          .settle({ proceed: async () => (await o.executor.status()) !== "stopped" })
          .catch(() => [{ status: "failed" }]);
        const failed = outcomes.filter(({ status }) => status === "failed" || status === "invalid");
        if (failed.length > 0)
          o.log?.(scrubLog(`Memory approvals: ${failed.length} record(s) failed or quarantined`));
      }
      if (now() >= heartbeat) {
        // Naming the account settings it has read lets the owner's app say they were received.
        const applied = await o.executor
          .appliedControls(accounts.map(({ id, binding }) => ({ id, binding: binding.id })))
          .catch(() => []);
        await o.workspace.heartbeat(new Date(now()), await o.executor.status(), applied);
        heartbeat = now() + HEARTBEAT_MS;
        const gate = recordingGate;
        if (gate) {
          // A slow mirror must not delay control or approval reconciliation.
          sealing = sealing
            .then(async () => {
              if (!sealFailure) await anchorAudit(gate);
            })
            .catch((error) => {
              sealFailure = error;
              fault = true;
            });
        }
      }
    };
    const armMaintenance = () => {
      if (stopped || signal?.aborted) return;
      maintenanceTimer = timers.setTimeout(() => {
        maintenance = maintain()
          .catch((error) => {
            maintenanceFailure ??= { error };
            fault = true;
          })
          .finally(armMaintenance);
      }, POLL_MS);
    };
    try {
      signal?.throwIfAborted();
      release = await o.lease.acquire();
      gateSession = await o.gate.open?.({
        actor: o.agentWebId,
        party: o.ownerWebId,
        ...(proposerImplementation && { proposerImplementation }),
      });
      const gate = gateSession ?? o.gate;
      if (!("head" in gate && "anchor" in gate && "release" in gate))
        throw new Error("Missing gate record capability");
      await inGateOrder(() => recoverGate(gate));
      await o.workspace.initialize();
      recordingGate = gate;
      await o.workspace.introduce(o.agentWebId);
      // Owner conversation turns, answered in the loop so their proposals stay in gate order.
      const converse = o.gateway.proposer.converse?.bind(o.gateway.proposer);
      conversations =
        converse &&
        createConversationWatcher({
          workspace: o.workspace,
          ownerWebId: o.ownerWebId,
          agentWebId: o.agentWebId,
          converse,
          proposerContext,
          results: o.proposalResults,
          ...(o.conversationMemory && { memory: o.conversationMemory }),
          running: async () => (await o.executor.status()) !== "stopped",
          publish: async (key, result, task, gone) =>
            publish(key, await withoutBlockedDrafts(result, gone), task, gate),
          recordCalls: calls,
          append,
          now,
          ...(o.log && { log: o.log }),
          fatal: (error) => typeof error === "object" && error !== null && fatalErrors.has(error),
        });
      if (signal) {
        try {
          subscription = await o.notifications.subscribe(
            [
              o.workspace.url("control/"),
              o.workspace.url("approvals/"),
              ...(conversations ? [o.workspace.url("conversations/")] : []),
            ],
            { pollIntervalMs: POLL_MS, signal },
          );
          disposers.push(
            subscription.on("change", (change) => {
              if (o.workspace.within(change.object, "approvals/")) invalidate("approval");
              if (o.workspace.within(change.object, "control/")) {
                invalidate("control");
                // A Resume may let waiting turns be answered; the daemon's own heartbeat cannot.
                if (change.object !== o.workspace.url("control/heartbeat.ttl")) wake();
              }
              if (o.workspace.within(change.object, "conversations/")) {
                conversations?.invalidate(change.object);
                wake();
              }
            }),
          );
          disposers.push(
            subscription.on("resync", () => {
              invalidate("control");
              invalidate("approval");
              conversations?.invalidate();
              wake();
            }),
          );
          disposers.push(
            subscription.on("state", (state) => {
              if (state !== "live") {
                invalidate("control");
                invalidate("approval");
              }
            }),
          );
        } catch {
          o.log?.(scrubLog("Notifications unavailable; polling authority stores"));
        }
      }
      const due = new Map<string, number>();
      await maintain();
      armMaintenance();
      await sealing;
      // Connector sync is isolated: its failures are logged and never fault the daemon.
      // A single pass runs after ingest and the outbox (below), so it never delays them.
      if (o.connectors && repeat && signal)
        connectorTask = o.connectors.run(connectorSignal).catch(() => {
          o.log?.(scrubLog("Connectors pass failed"));
        });
      do {
        if (signal?.aborted) break;
        const at = now();
        requireHealthyMaintenance();
        for (const account of accounts) {
          if (signal?.aborted || fault) break;
          if (!account.enabled || at < (due.get(account.id) ?? -Infinity)) continue;
          await accountPass(account, gate);
          due.set(account.id, now() + pollInterval(account.category));
        }
        woken = false;
        if (conversations && !fault && !signal?.aborted) await conversations.pass();
        await authority;
        await sealing;
        requireHealthyMaintenance();
        if (signal?.aborted) break;
        await o.executor.runOutboxOnce();
        if (!repeat || !signal) {
          if (o.connectors) await connectorPass(o.connectors);
          break;
        }
        const until = Math.min(
          now() + POLL_MS,
          ...accounts.filter((a) => a.enabled).map((a) => due.get(a.id) ?? now()),
        );
        for (;;) {
          const left = Math.max(1, until - now());
          const poll = conversations?.nextPoll() ?? left;
          await pause(Math.min(left, poll), signal, timers, (finish) => {
            wakeUp = woken ? undefined : finish;
            if (woken) finish();
          });
          wakeUp = undefined;
          if (poll >= left || woken || fault || signal.aborted) break;
          // Between passes, only the conversations in use are looked at.
          if (await conversations?.changed()) break;
        }
      } while (!signal.aborted);
    } finally {
      stopped = true;
      connectorController.abort();
      timers.clearTimeout(maintenanceTimer);
      try {
        for (const dispose of disposers) dispose();
        try {
          await subscription?.close();
        } finally {
          await maintenance;
          await authority;
          await sealing;
          await connectorTask;
          try {
            if (release) await o.executor.drain();
            if (recordingGate && !sealFailure) await anchorAudit(recordingGate);
          } finally {
            await gateSession?.close();
          }
        }
      } finally {
        try {
          await release?.();
        } finally {
          active = false;
        }
      }
    }
    requireHealthyMaintenance();
  }
  return { once: (signal) => session(false, signal), run: (signal) => session(true, signal) };
}
function pause(
  ms: number,
  signal: AbortSignal,
  timers: Timers,
  onWake?: (finish: () => void) => void,
): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      timers.clearTimeout(handle);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const handle = timers.setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    onWake?.(finish);
    if (signal.aborted) finish();
  });
}
