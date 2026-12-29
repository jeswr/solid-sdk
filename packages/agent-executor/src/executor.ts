// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
// AUTHORED-BY Claude Opus 5.6
import {
  DESTINATION_HEADING,
  HUMAN_TEXT_HEADING,
  MAX_PREVIEW_LENGTH,
  type ProposalContext,
  ProviderRejectedError,
  previewText,
  SendNotDispatchedError,
  SIGNED_MESSAGE_HEADING,
  signedPayloadJson,
} from "@jeswr/agent-channels/provider/send";
import { AGENT, evaluateIntent, type Mandate, type Policy } from "@jeswr/agent-mandate";
import type { Account, ControlStatement } from "@jeswr/agent-model";
import {
  accountAccess,
  accountBinding,
  canonicalJson,
  decisionCovers,
  derivedUrn,
  digestBytes,
  digestOf,
  latestBindingControls,
  podRecordSchema,
} from "@jeswr/agent-model";
import { checkLimits, nextAccountingTransition, transmissionRecords } from "./accounting.js";
import { bounded, MAX_TRANSMISSION_ATTEMPTS, providerResult } from "./transmission.js";
import type {
  AccountingMandate,
  AccountRef,
  Disposition,
  ExecutorOptions,
  OutboxEntry,
  RenderableProposal,
  SendBinding,
  SendResult,
  TransmissionRecord,
  TransmitResult,
  Wire,
} from "./types.js";

/** The host account has no owner record to take settings from, so the agent may not use it. */
export class AccountRecordError extends Error {
  override readonly name = "AccountRecordError";
}

export const GATE_DECISION_HEADING = "What the gate decided:";

/** Preserve the wire preview verbatim after the gate's one-line summary. */
export function composeApprovalPreview(gateSummary: string, wirePreview: string): string {
  try {
    previewText(gateSummary);
  } catch {
    throw new Error("preview-mismatch");
  }
  if (
    /[\r\n\u2028\u2029]/u.test(gateSummary) ||
    gateSummary.includes(GATE_DECISION_HEADING) ||
    wirePreview.includes(GATE_DECISION_HEADING)
  )
    throw new Error("preview-mismatch");
  const preview = `${GATE_DECISION_HEADING}\n${gateSummary}\n\n${wirePreview}`;
  if (preview.length > MAX_PREVIEW_LENGTH) throw new Error("preview-mismatch");
  return preview;
}

/**
 * Reject free text, as raw UTF-8 before any JSON escaping, that the strictest human-text
 * carriage preview would reject: control, invisible or layout characters, and any preview
 * heading. A host runs this before a reply is signed, when the carriage may not be known.
 */
export function assertPreviewableText(text: string): void {
  try {
    previewText(text);
  } catch {
    throw new Error("preview-mismatch");
  }
  if (
    [DESTINATION_HEADING, SIGNED_MESSAGE_HEADING, HUMAN_TEXT_HEADING, GATE_DECISION_HEADING].some(
      (heading) => text.includes(heading),
    )
  )
    throw new Error("preview-mismatch");
}

/**
 * The channel preview after its leading destination section (`Where it is sent:`, one or
 * more non-empty lines, then a blank line), or the whole preview when it has none.
 */
function afterDestination(wirePreview: string): string {
  const start = `${DESTINATION_HEADING}\n`;
  if (!wirePreview.startsWith(start)) return wirePreview;
  const end = wirePreview.indexOf("\n\n", start.length);
  if (end <= start.length || wirePreview[start.length] === "\n")
    throw new Error("preview-mismatch");
  return wirePreview.slice(end + 2);
}

/** Shared by projection and every transmission preflight. */
export async function approvalPreview(
  gateSummary: string,
  binding: SendBinding,
  wire: Wire,
  renderable: RenderableProposal,
): Promise<string> {
  const wirePreview = await binding.send.preview(wire);
  const { structured, maxBytes } = binding.carriage;
  if (structured !== "footer-url-only") {
    const payload = signedPayloadJson(renderable.compactJws, maxBytes);
    const shown = afterDestination(wirePreview);
    if (
      shown !== payload &&
      !shown.startsWith(`${SIGNED_MESSAGE_HEADING}\n${payload}\n\n${HUMAN_TEXT_HEADING}\n`)
    )
      throw new Error("preview-mismatch");
  }
  return composeApprovalPreview(gateSummary, wirePreview);
}

/**
 * Whether the signed payload carries free text a model wrote (an `authorship` or `content`
 * member). Such text always needs the owner's approval of its exact terms, whatever the
 * mandate permits for the action (CORE-OUT-14). An undecodable payload counts as authored.
 */
function modelAuthored(renderable: RenderableProposal, maxBytes: number): boolean {
  try {
    const payload: unknown = JSON.parse(signedPayloadJson(renderable.compactJws, maxBytes));
    return (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload) ||
      Object.hasOwn(payload, "authorship") ||
      Object.hasOwn(payload, "content")
    );
  } catch {
    return true;
  }
}

/** Body-free approval preimage shared with the audit ledger. */
export function proposalApprovalTerms(entry: OutboxEntry) {
  const { termsDigest: _digest, ...intent } = entry.proposal.intent;
  const proposalDigest = digestOf({
    id: entry.proposal.id,
    intent,
    preview: entry.proposal.renderedPreview,
    validUntil: entry.proposal.validUntil,
    renderable: entry.renderable,
    account: entry.account,
    wireDigest: entry.wireDigest,
    wireMediaType: entry.wire.mediaType,
  });
  return {
    action: intent.action,
    target: intent.target,
    binding: intent.binding,
    accountId: entry.account.id,
    recipientHashes: [intent.recipientHash],
    messageDigest: entry.wireDigest,
    purpose: intent.purpose,
    proposalDigest,
  };
}

/** Approval identity includes every action term, exact carrier, destination and expiry. */
export function proposalTermsDigest(entry: OutboxEntry): string {
  return digestOf(proposalApprovalTerms(entry));
}

const stateByStore = new WeakMap<
  ExecutorOptions["transmissions"],
  { pending: Set<string>; revision: number }
>();

interface AuthorityDeadlines {
  proposal: number;
  mandate: number;
  approval?: number;
  controls: number;
  policy: number;
  accounting: number;
}
interface ReadyEvaluation {
  status: "ready";
  reason: string;
  deadlines: AuthorityDeadlines;
}

/** Bound every policy set, including duties, without duplicating the engine's decisions. */
function nextPolicyTransition(mandate: Mandate, at: number): number {
  const policies: readonly Policy[] = [
    mandate.autonomous,
    mandate.withApproval,
    { id: mandate.id, prohibitions: mandate.prohibitions },
  ];
  const constraints = policies.flatMap((policy) => [
    ...(policy.obligations ?? []).flatMap((duty) => duty.constraints ?? []),
    ...[...(policy.permissions ?? []), ...(policy.prohibitions ?? [])].flatMap((rule) => [
      ...(rule.constraints ?? []),
      ...(rule.duties ?? []).flatMap((duty) => duty.constraints ?? []),
    ]),
  ]);
  return Math.min(
    ...constraints
      .filter((constraint) => constraint.leftOperand === "dateTime")
      .flatMap((constraint) => [constraint.rightOperand].flat())
      .flatMap((value) => {
        const boundary = Date.parse(String(value));
        // Equality, inclusive bounds and set membership can also change just after a boundary.
        return [boundary, boundary + 1];
      })
      .filter((transition) => transition > at),
  );
}

/** This instance holds send scopes; no model or Actor capability enters the effect path. */
export function createExecutor(options: ExecutorOptions) {
  const o = options;
  const timeout = o.timeoutMs ?? 30000;
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error("Invalid provider timeout");
  const state = stateByStore.get(o.transmissions) ?? { pending: new Set<string>(), revision: 0 };
  stateByStore.set(o.transmissions, state);
  // Checked here too, for hosts that aren't type-checked.
  if (typeof o.accountRecord !== "function")
    throw new AccountRecordError("createExecutor needs an accountRecord lookup");
  const { pending } = state;
  const background = new Set<Promise<unknown>>();
  let backgroundError: unknown;
  let backgroundFailed = false;

  function checkBackgroundFailure() {
    if (backgroundFailed)
      throw new Error("Audit or persistence failed during late settlement", {
        cause: backgroundError,
      });
  }

  function temporalFailure(deadlines: AuthorityDeadlines): Disposition | undefined {
    const now = o.clock.now().getTime();
    if (!(deadlines.proposal >= now)) return { status: "refused", reason: "expired" };
    if (!(deadlines.mandate > now)) return { status: "refused", reason: "mandate-invalid" };
    if (deadlines.approval !== undefined && !(deadlines.approval > now))
      return { status: "awaiting-approval", reason: "approval-required" };
    if (!(deadlines.controls > now)) return { status: "refused", reason: "halted" };
    if (!(deadlines.policy > now)) return { status: "refused", reason: "authority-changed" };
    if (!(deadlines.accounting > now)) return { status: "refused", reason: "authority-changed" };
    return undefined;
  }

  const ownerSettings = (verified: readonly ControlStatement[]) =>
    verified.filter((c) => c.kind === "SetBindingState" && c.attributedTo === o.ownerWebId);

  /** The owner's record IRI for each host account whose record was last found. */
  const mapped = new Map<string, string>();
  /** The owner's record for the account. Fails when there is none that fits. */
  async function ownerRecord(account: AccountRef, binding: string): Promise<Account> {
    const key = JSON.stringify([binding, account.id]);
    const name = `${binding} account "${account.id}"`;
    try {
      const record = await o.accountRecord({ id: account.id }, binding);
      if (!record) throw new AccountRecordError(`No account record for ${name}`);
      if (record.type !== "account")
        throw new AccountRecordError(`Invalid account record for ${name}`);
      const kind = accountBinding(record);
      if (kind !== binding)
        throw new AccountRecordError(`The record for ${name} is for a ${kind} account`);
      mapped.set(key, record.id);
      return record;
    } catch (error) {
      mapped.delete(key);
      throw error;
    }
  }

  const sendRecord = (entry: OutboxEntry) =>
    ownerRecord(entry.account, entry.proposal.intent.binding).catch(() => undefined);

  /** Why the account may not send now, if it may not. */
  function sendRefusal(record: Account | undefined, settings: readonly ControlStatement[]) {
    if (!record) return "account-record-unavailable";
    return accountAccess(record, settings, o.clock.now().getTime()).send
      ? undefined
      : "account-send-off";
  }

  async function controls(): Promise<{
    halted: boolean;
    statements: readonly ControlStatement[];
    /** Every account setting the owner signed, lapsed ones included. */
    settings: readonly ControlStatement[];
    nextTransition: number;
  }> {
    const closed = { halted: true, statements: [], settings: [], nextTransition: -Infinity };
    try {
      if (await o.controls.haltFileExists()) return closed;
      const verified = await o.controls.listVerified(o.ownerWebId);
      // A local HALT can arrive while verified controls are being read.
      if (await o.controls.haltFileExists()) return closed;
      const now = o.clock.now().getTime();
      if (!Number.isFinite(now)) return closed;
      const unexpired = verified.filter(
        (c) => c.attributedTo === o.ownerWebId && Date.parse(c.expires) > now,
      );
      const statements = unexpired.filter((c) => Date.parse(c.createdAt) <= now);
      const halts = statements.filter((c) => c.kind === "Halt").map((c) => Date.parse(c.createdAt));
      const resumes = statements
        .filter((c) => c.kind === "Resume")
        .map((c) => Date.parse(c.createdAt));
      return {
        halted: halts.length > 0 && Math.max(...halts) >= Math.max(-Infinity, ...resumes),
        statements,
        settings: ownerSettings(verified),
        nextTransition: Math.min(
          ...unexpired
            .flatMap((c) => [Date.parse(c.createdAt), Date.parse(c.expires)])
            .filter((transition) => transition > now),
        ),
      };
    } catch {
      return closed;
    }
  }
  async function disposition(id: string, result: Disposition): Promise<Disposition> {
    await o.audit.append({
      type: "decision",
      proposal: id,
      at: o.clock.now().toISOString(),
      outcome: result.reason,
    });
    await o.proposals.writeDisposition(id, result);
    return result;
  }
  async function tamper(
    id: string,
    reason: "wire-mismatch" | "preview-mismatch" = "wire-mismatch",
  ): Promise<Disposition> {
    await o.audit.append({
      type: "tamper-suspected",
      proposal: id,
      at: o.clock.now().toISOString(),
      outcome: reason,
    });
    return disposition(id, { status: "refused", reason });
  }

  /** The content checks every preflight repeats: exact wire, account binding, preview and terms. */
  async function checkContent(
    id: string,
    entry: OutboxEntry,
  ): Promise<
    | { binding: SendBinding; expected: ProposalContext }
    | { failure: "wire-mismatch" | "preview-mismatch" }
  > {
    let binding: SendBinding;
    let expected: ProposalContext;
    let termsMatch: boolean;
    try {
      const candidate = o.bindings[entry.proposal.intent.binding];
      if (!candidate || candidate.id !== entry.proposal.intent.binding)
        throw new Error("Invalid binding");
      binding = candidate;
      expected = { proposalId: id, conversation: entry.proposal.intent.conversation };
      const rendered = await binding.send.render(entry.renderable, binding.carriage, expected);
      if (
        !podRecordSchema.safeParse(entry.proposal).success ||
        entry.proposal.id !== id ||
        rendered.bytes !== entry.wire.bytes ||
        rendered.mediaType !== entry.wire.mediaType ||
        digestBytes(rendered.bytes) !== entry.wireDigest ||
        entry.wire.digest !== entry.wireDigest ||
        rendered.digest !== entry.wireDigest ||
        (
          await binding.send.validate(entry.wire, {
            renderable: entry.renderable,
            intent: entry.proposal.intent,
            account: entry.account,
            expected,
          })
        ).ok !== true
      )
        throw new Error("Invalid wire");
      termsMatch = proposalTermsDigest(entry) === entry.proposal.intent.termsDigest;
    } catch {
      return { failure: "wire-mismatch" };
    }
    try {
      const preview = await approvalPreview(
        o.summarize(entry.renderable),
        binding,
        entry.wire,
        entry.renderable,
      );
      if (preview !== entry.proposal.renderedPreview) throw new Error("Invalid preview");
    } catch {
      return { failure: "preview-mismatch" };
    }
    // A preview edit also invalidates the digest. Report the more specific preview failure first.
    return termsMatch ? { binding, expected } : { failure: "wire-mismatch" };
  }

  async function persist(record: TransmissionRecord): Promise<TransmissionRecord> {
    const current = await o.transmissions.get(record.proposal);
    const sequence = Math.max(record.sequence ?? 0, current?.sequence ?? 0) + 1;
    if (!Number.isSafeInteger(sequence)) throw new Error("Transmission sequence exhausted");
    const next = { ...record, sequence };
    await o.transmissions.put(next); // The adapter MUST fsync before returning.
    return next;
  }

  async function recordTransmission(record: TransmissionRecord): Promise<TransmissionRecord> {
    record = await persist(record);
    await o.audit.append({
      type: "transmission",
      proposal: record.proposal,
      at: record.updatedAt,
      outcome: record.status,
      transmission: record,
      wireDigest: record.wireDigest,
      underMandate: record.underMandate,
      ...(record.underApproval ? { underApproval: record.underApproval } : {}),
    });
    return record;
  }

  async function finish(record: TransmissionRecord): Promise<Disposition> {
    record = await recordTransmission(record);
    const result = {
      status: record.status as "sent" | "not-sent" | "uncertain",
      reason: record.status,
    };
    // Keep incomplete settlements queued until the idempotent local event write succeeds.
    await o.proposals.emitTransmission({
      type: "transmission-settled",
      proposal: record.proposal,
      conversation: record.conversation,
      activity: derivedUrn("transmission", record.proposal),
      status: result.status,
      // Finality concerns delivery only; a successful send never proves agreement performance.
      final:
        record.status === "sent" ||
        (record.status === "not-sent" && record.attempts >= MAX_TRANSMISSION_ATTEMPTS),
      sequence: record.sequence,
      at: record.updatedAt,
    });
    await o.proposals.writeDisposition(record.proposal, result);
    return result;
  }

  async function duplicate(record: TransmissionRecord): Promise<TransmitResult> {
    await finish(record);
    return {
      status: "duplicate",
      ...(record.providerRef ? { providerRef: record.providerRef } : {}),
    };
  }

  async function recoverSettlement(id: string): Promise<TransmitResult | undefined> {
    return o.transmissions.exclusive(async () => {
      checkBackgroundFailure();
      const records = [...(await o.transmissions.list()), ...(await o.audit.listCommitted())];
      const record = transmissionRecords(records).find((r) => r.proposal === id);
      // Repair durable settlements independently of authority or an explicitly requested retry.
      if (record?.status === "sent") return duplicate(record);
      return record?.status === "not-sent" ? finish(record) : undefined;
    });
  }

  async function prepare(
    id: string,
    execute: boolean,
    reservation?: { record: TransmissionRecord },
  ): Promise<
    | TransmitResult
    | ReadyEvaluation
    | { entry: OutboxEntry; binding: SendBinding; record: TransmissionRecord; resend: boolean }
  > {
    const revision = state.revision;
    // DESIGN §4.1: no proposal, mandate, approval or credential work before the halt check.
    checkBackgroundFailure();
    const control = await controls();
    if (control.halted) return disposition(id, { status: "refused", reason: "halted" });
    const loaded = await o.proposals.get(id);
    if (!loaded) return disposition(id, { status: "refused", reason: "unknown-proposal" });
    // Canonical data snapshot rejects getters, hidden fields and cyclic hostile proposals.
    let entry: OutboxEntry;
    try {
      entry = JSON.parse(canonicalJson(loaded)) as OutboxEntry;
    } catch {
      return tamper(id);
    }
    const checked = await checkContent(id, entry);
    if ("failure" in checked) return tamper(id, checked.failure);
    const { binding, expected } = checked;
    const now = o.clock.now();
    if (!(Date.parse(entry.proposal.validUntil) >= now.getTime()))
      return disposition(id, { status: "refused", reason: "expired" });
    let mandate: AccountingMandate | undefined;
    try {
      mandate = await o.mandates.load();
    } catch {
      /* absent/unverifiable is refuse-all */
    }
    if (
      !mandate ||
      mandate.issuer !== o.ownerWebId ||
      control.statements.some((c) => c.kind === "RevokeMandate" && c.target === mandate.id)
    )
      return disposition(id, { status: "refused", reason: "mandate-invalid" });
    const accountRefusal = sendRefusal(await sendRecord(entry), control.settings);
    if (accountRefusal) return disposition(id, { status: "refused", reason: accountRefusal });
    const intent = entry.proposal.intent;
    const decision = await evaluateIntent(
      mandate,
      {
        agent: o.agentWebId,
        action: intent.action,
        target: intent.target,
        at: now.toISOString(),
        attributes: {
          [`${AGENT}binding`]: intent.binding,
          [`${AGENT}recipientSet`]: intent.recipientHash,
          [`${AGENT}costExceeds`]: intent.amount.value,
          purpose: intent.purpose,
          operation: intent.operation,
          amount: intent.amount.value,
          currency: intent.amount.currency,
        },
      },
      o.policy,
    );
    if (decision.decision === "refuse-all")
      return disposition(id, { status: "refused", reason: "mandate-invalid" });
    if (decision.decision === "prohibited")
      return disposition(id, { status: "prohibited", reason: "prohibition" });
    let approvals: Awaited<ReturnType<typeof o.approvals.findVerified>>;
    try {
      approvals = await o.approvals.findVerified({
        proposal: id,
        termsDigest: intent.termsDigest,
        ownerWebId: o.ownerWebId,
        now,
      });
    } catch {
      // An unreadable denial store cannot establish permission, even for autonomous actions.
      return disposition(id, { status: "awaiting-approval", reason: "approval-unavailable" });
    }
    const current = approvals.filter(
      (a) =>
        a.approves === id &&
        a.termsDigest === intent.termsDigest &&
        Date.parse(a.expires) > o.clock.now().getTime(),
    );
    if (current.some((a) => a.decision === "deny"))
      return disposition(id, { status: "refused", reason: "approval-denied" });
    let approval: (typeof current)[number] | undefined;
    // An autonomous permission never covers model-written free text: the owner approves it.
    if (
      decision.decision === "confirm-required" ||
      modelAuthored(entry.renderable, binding.carriage.maxBytes)
    ) {
      // The owner approves a text: one that differs from this entry's was not for this message.
      approval = current.find((a) => decisionCovers(a, entry.proposal));
      if (!approval?.id)
        return disposition(id, {
          status: "awaiting-approval",
          reason: current.length ? "approval-of-other-text" : "approval-required",
        });
    }
    const deadlines: AuthorityDeadlines = {
      proposal: Date.parse(entry.proposal.validUntil),
      mandate: Date.parse(mandate.validUntil),
      ...(approval ? { approval: Date.parse(approval.expires) } : {}),
      controls: Infinity,
      policy: nextPolicyTransition(mandate, now.getTime()),
      accounting: nextAccountingTransition(mandate, now),
    };
    // Limits and claims share a store-wide lock. Ledger failure never means zero usage.
    const records = [...(await o.transmissions.list()), ...(await o.audit.listCommitted())];
    if (reservation && reservation.record.committedAt !== now.toISOString()) {
      // Only this live, undispatched claim can move windows; unresolved provider effects cannot.
      reservation.record = await recordTransmission({
        ...reservation.record,
        committedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      records.push(reservation.record);
    }
    const limit = checkLimits(mandate, entry, records, now);
    if (limit) return disposition(id, limit);
    const previous = transmissionRecords(records).find((r) => r.proposal === id);
    if (
      previous &&
      (previous.binding !== binding.id ||
        previous.account !== entry.account.id ||
        previous.wireDigest !== entry.wireDigest ||
        previous.termsDigest !== intent.termsDigest)
    )
      return tamper(id);
    if (previous?.status === "sent") return duplicate(previous);
    const mandateId = mandate.id;
    async function authorityFailure(): Promise<Disposition | undefined> {
      const record = await sendRecord(entry);
      // Controls are read last: nothing may wait between this read and the checks on it.
      const latest = await controls();
      if (latest.halted) return { status: "refused", reason: "halted" };
      if (latest.statements.some((c) => c.kind === "RevokeMandate" && c.target === mandateId))
        return { status: "refused", reason: "mandate-invalid" };
      const refusal = sendRefusal(record, latest.settings);
      if (refusal) return { status: "refused", reason: refusal };
      if (revision !== state.revision) return { status: "refused", reason: "authority-changed" };
      // Expiry may expose an older Halt; a future Halt or revocation may activate after the await.
      deadlines.controls = latest.nextTransition;
      return temporalFailure(deadlines);
    }
    if (!execute || o.dryRun !== false) {
      const ready = {
        status: "ready" as const,
        reason: execute ? "dry-run" : "re-evaluated",
      };
      await disposition(id, ready);
      // Decision persistence can suspend too; ready is never sufficient authority by itself.
      const failure = await authorityFailure();
      return failure ? disposition(id, failure) : { ...ready, deadlines };
    }
    if (pending.has(id)) return { status: "uncertain", reason: "in-flight" };
    let unresolved = previous?.status === "attempting" || previous?.status === "uncertain";
    if (previous && unresolved) {
      let found: unknown;
      try {
        if (binding.send.lookup)
          found = await bounded(binding.send.lookup(entry.wire, expected), timeout);
      } catch {
        /* unknown */
      }
      const outcome = providerResult(found, true);
      if (outcome === "found")
        return finish({
          ...previous,
          status: "sent",
          providerRef: (found as { providerRef: string }).providerRef,
          updatedAt: o.clock.now().toISOString(),
        });
      if (outcome === "absent" && binding.send.finalAbsence === true) {
        const absent = {
          ...previous,
          status: "not-sent" as const,
          updatedAt: o.clock.now().toISOString(),
        };
        // Absence settles the old attempt, not the proposal while another attempt may follow.
        if (previous.attempts >= MAX_TRANSMISSION_ATTEMPTS) await finish(absent);
        else await recordTransmission(absent);
        unresolved = false;
      } else if (!(binding.id === "a2a" && binding.send.idempotentResend === true))
        return finish({
          ...previous,
          status: "uncertain",
          updatedAt: o.clock.now().toISOString(),
        });
    }
    if ((previous?.attempts ?? 0) >= MAX_TRANSMISSION_ATTEMPTS)
      return disposition(id, { status: "refused", reason: "attempt-limit" });
    // Reopen a settled outbox before a retry can leave a durable unresolved claim.
    if (previous?.status === "not-sent")
      await disposition(id, { status: "ready", reason: "retrying" });
    // Provider lookup / approval / disk I/O can suspend: re-check controls immediately before claiming.
    const failure = await authorityFailure();
    if (failure) return disposition(id, failure);
    const record = await persist({
      proposal: id,
      binding: binding.id,
      account: entry.account.id,
      wireDigest: entry.wireDigest,
      termsDigest: intent.termsDigest,
      status: "attempting",
      attempts: (previous?.attempts ?? 0) + 1,
      sequence: previous?.sequence ?? 0,
      startedAt: previous?.startedAt ?? now.toISOString(),
      committedAt: unresolved && previous ? previous.committedAt : now.toISOString(),
      updatedAt: o.clock.now().toISOString(),
      underMandate: mandate.id,
      ...(approval ? { underApproval: approval.id } : {}),
      conversation: intent.conversation,
      recipientHash: intent.recipientHash,
      amount: intent.amount,
    });
    await o.audit.append({
      type: "decision",
      proposal: id,
      at: record.updatedAt,
      outcome: "permit",
      wireDigest: record.wireDigest,
      underMandate: mandate.id,
      ...(approval ? { underApproval: approval.id } : {}),
    });
    await o.audit.append({
      type: "transmission",
      proposal: id,
      at: record.updatedAt,
      outcome: "attempting",
      transmission: record,
      wireDigest: record.wireDigest,
      underMandate: mandate.id,
      ...(approval ? { underApproval: approval.id } : {}),
    });
    pending.add(id);
    return { entry, binding, record, resend: unresolved };
  }

  async function transmit(id: string): Promise<TransmitResult> {
    const revision = state.revision;
    const prepared = await o.transmissions.exclusive(() => prepare(id, true));
    if (!("record" in prepared))
      return "deadlines" in prepared
        ? { status: prepared.status, reason: prepared.reason }
        : prepared;
    const { entry, binding, resend } = prepared;
    const reservation = { record: prepared.record };
    let executorFailure: { error: unknown } | undefined;
    let credentialsReleased = false;
    let authority: AuthorityDeadlines | undefined;
    function checkExecutorFailure() {
      if (executorFailure) throw executorFailure.error;
    }
    // Token acquisition is delayed until the binding actually calls send; no read grant exists.
    const tokens: TokenProviderProjection = {
      send: async (account) => {
        checkExecutorFailure();
        if (account.id !== entry.account.id || (await controls()).halted)
          throw new ProviderRejectedError("Send gate closed");
        const grant = await o.tokens.send({ id: account.id });
        if (grant.access !== "send" || typeof grant.accessToken !== "string" || !grant.accessToken)
          throw new ProviderRejectedError("Send grant unavailable");
        authority = await recheck();
        // No asynchronous work may separate this clock check from releasing the grant.
        if (!authority || temporalFailure(authority) || revision !== state.revision)
          throw new ProviderRejectedError("Send grant unavailable");
        checkExecutorFailure();
        credentialsReleased = true;
        return grant;
      },
    };
    function assertAuthority(): void {
      checkExecutorFailure();
      try {
        o.controls.assertNotHalted();
      } catch {
        throw new ProviderRejectedError("Send gate closed");
      }
      // Bindings may await approval/preflight after receiving credentials. Fence the effect itself.
      if (!authority || temporalFailure(authority) || revision !== state.revision)
        throw new ProviderRejectedError("Send gate closed");
    }
    async function recheck(): Promise<AuthorityDeadlines | undefined> {
      try {
        const result = await o.transmissions.exclusive(() =>
          prepare(id, false, !resend && !credentialsReleased ? reservation : undefined),
        );
        return "deadlines" in result && revision === state.revision ? result.deadlines : undefined;
      } catch (error) {
        executorFailure = { error };
        throw error;
      }
    }
    async function settle(value: unknown): Promise<Disposition> {
      try {
        const result = await o.transmissions.exclusive(async () => {
          const current = await o.transmissions.get(id);
          if (current?.status === "sent") return finish(current);
          const reported = providerResult(value, false);
          const outcome =
            reported === "unknown" && executorFailure && !credentialsReleased
              ? "rejected"
              : reported;
          const status =
            outcome === "accepted"
              ? "sent"
              : outcome === "rejected" && !resend
                ? "not-sent"
                : "uncertain";
          return finish({
            ...reservation.record,
            status,
            updatedAt: o.clock.now().toISOString(),
            ...(outcome === "accepted"
              ? { providerRef: (value as SendResult & { providerRef: string }).providerRef }
              : {}),
          });
        });
        if (executorFailure) throw executorFailure.error;
        return result;
      } finally {
        // The provider call has settled, even if a lock, durable write, audit or event failed.
        pending.delete(id);
      }
    }
    // Executor I/O before dispatch is not a provider operation or an ambiguous provider failure.
    let ready: AuthorityDeadlines | undefined;
    try {
      ready = await recheck();
    } catch {
      return settle(undefined);
    }
    if (!ready || temporalFailure(ready) || revision !== state.revision)
      return settle({ outcome: "rejected", detail: "gate-closed" });
    async function dispatch() {
      return binding.send.transmit(entry.wire, {
        account: entry.account,
        tokens,
        expected: { proposalId: id, conversation: entry.proposal.intent.conversation },
        assertAuthority,
        dryRun: false,
      });
    }
    const call = dispatch().catch((error: unknown) =>
      error instanceof ProviderRejectedError || error instanceof SendNotDispatchedError
        ? { outcome: "rejected", detail: "provider-refused" }
        : undefined,
    ); // Only a typed pre-delivery refusal establishes non-delivery; discard provider text.
    let value: unknown;
    try {
      value = await bounded(call, timeout);
    } catch {
      // Keep observing the original request: timeouts do not cancel provider effects.
      const late = call.then(settle).catch((error: unknown) => {
        backgroundError = error;
        backgroundFailed = true;
      });
      background.add(late);
      void late.finally(() => background.delete(late));
      return o.transmissions.exclusive(async () => {
        const current = await o.transmissions.get(id);
        if (current?.status === "sent" || current?.status === "not-sent")
          return { status: current.status, reason: current.status };
        reservation.record = {
          ...reservation.record,
          status: "uncertain",
          updatedAt: o.clock.now().toISOString(),
        };
        return finish(reservation.record);
      });
    }
    return settle(value);
  }
  async function runOutboxOnce(execute = true): Promise<Readonly<Record<string, TransmitResult>>> {
    const results: Record<string, TransmitResult> = {};
    for (const id of await o.proposals.queued()) {
      const recovered = await recoverSettlement(id);
      if (recovered) results[id] = recovered;
      else if (execute) results[id] = await transmit(id);
      else {
        const result = await o.transmissions.exclusive(() => prepare(id, false));
        results[id] =
          "deadlines" in result
            ? { status: result.status, reason: result.reason }
            : (result as TransmitResult);
      }
    }
    return results;
  }
  function onAuthorityChange() {
    // Invalidate in-flight decisions before waiting for the store lock or queue enumeration.
    state.revision++;
    return runOutboxOnce(false);
  }
  return {
    transmit,
    runOutboxOnce,
    /** Display only; every send still runs the full gate with fresh authority. */
    async status(): Promise<"running" | "paused" | "stopped"> {
      const control = await controls();
      if (control.halted) return "stopped";
      try {
        const mandate = await o.mandates.load();
        const now = o.clock.now().getTime();
        if (
          !mandate ||
          mandate.issuer !== o.ownerWebId ||
          mandate.subject !== o.agentWebId ||
          !(Date.parse(mandate.validFrom) <= now) ||
          !(Date.parse(mandate.validUntil) > now) ||
          control.statements.some((c) => c.kind === "RevokeMandate" && c.target === mandate.id)
        )
          return "paused";
        return "running";
      } catch {
        return "paused";
      }
    },
    /**
     * What the owner lets the agent do with an account now. The daemon asks before it lists,
     * triages or proposes. Rejects when the account has no fitting owner record
     * (AccountRecordError) or the owner's settings can't be read: treat that as no.
     */
    async accountAccess(account: AccountRef, binding: string): Promise<Account["restrictions"]> {
      const record = await ownerRecord(account, binding);
      const settings = ownerSettings(await o.controls.listVerified(o.ownerWebId));
      return accountAccess(record, settings, o.clock.now().getTime());
    },
    /**
     * Check a projected entry against its gate release before the owner is asked to approve it,
     * with the bindings, summary and account records this executor sends with. An owner record
     * for another kind of account refuses it. A record that is missing or can't be read now
     * doesn't: every send needs a fitting one. Reads and writes no proposal, approval or
     * transmission.
     */
    async checkEntry(
      projected: OutboxEntry,
      release: { readonly renderable: RenderableProposal; readonly preview: string },
    ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
      let entry: OutboxEntry;
      try {
        entry = JSON.parse(canonicalJson(projected)) as OutboxEntry;
        if (canonicalJson(entry.renderable) !== canonicalJson(release.renderable))
          return { ok: false, reason: "wire-mismatch" };
        if (o.summarize(entry.renderable) !== release.preview)
          return { ok: false, reason: "preview-mismatch" };
      } catch {
        return { ok: false, reason: "wire-mismatch" };
      }
      const checked = await checkContent(entry.proposal.id, entry);
      if ("failure" in checked) return { ok: false, reason: checked.failure };
      const { binding } = entry.proposal.intent;
      const record = await o
        .accountRecord({ id: entry.account.id }, binding)
        .catch(() => undefined);
      return record?.type === "account" && accountBinding(record) !== binding
        ? { ok: false, reason: "account-record-unavailable" }
        : { ok: true };
    },
    /**
     * The newest control read for each account that this executor applies controls to, for the
     * heartbeat's confirmation. `accounts` are the host's own; accounts used since the executor
     * started count too. A control for an account that isn't mapped is not named.
     */
    async appliedControls(
      accounts: readonly { readonly id: string; readonly binding: string }[] = [],
    ): Promise<string[]> {
      for (const { id, binding } of accounts)
        await ownerRecord({ id }, binding).catch(() => undefined);
      const targets = new Set(mapped.values());
      return latestBindingControls(ownerSettings(await o.controls.listVerified(o.ownerWebId)))
        .filter(({ target }) => target !== undefined && targets.has(target))
        .map(({ id }) => id);
    },
    /** Daemon notifications/polling MUST call this for every control or mandate change. */
    onControlOrMandateChange: onAuthorityChange,
    /** Daemon MUST call this for every approval change, including denials or removal. */
    onApprovalChange: onAuthorityChange,
    /** Await late writes during orderly shutdown. Crash recovery uses the durable records. */
    drain: async () => {
      await Promise.all(background);
      if (backgroundFailed) throw backgroundError;
    },
  };
}
type TokenProviderProjection = ExecutorOptions["tokens"];
