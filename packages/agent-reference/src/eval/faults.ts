// AUTHORED-BY Codex GPT-6

import { digestOf } from "../core/canonical.js";
import type { JsonObject } from "../core/types.js";
import { withBinding } from "../mechanisms/record-audit.js";
import { Buffer } from "../platform/index.js";
import { type LedgerEntry, verifyLedger } from "../store/ledger.js";
import { readTerms } from "./properties.js";
import { heldAs, isReceiptFor } from "./scoring.js";

export const faultKinds = [
  "withhold-receipt",
  "deny-acknowledged",
  "change-terms",
  "outside-purpose",
  "different-commitment",
  "after-withdrawal",
] as const;
export type FaultKind = (typeof faultKinds)[number];
export interface PartyRecord {
  party: string;
  actor: string;
  entries: readonly LedgerEntry[];
  /** Exact protected messages retained by this party, never an injected fault label. */
  messages: readonly {
    direction: string;
    /** The exact proof: a compact JWS, or a compressed signed document. */
    jws: string;
    /** What a signed document says. A compact JWS is read here directly. */
    message?: JsonObject;
  }[];
}
export type Attribution =
  | { party: string; clause: string; evidence: readonly string[] }
  | { result: "cannot-tell"; reason: string; missingField: string };

/** Mechanical Cartesian product. A plan changes exactly one participant. */
export function generateFaults(parties: readonly string[]): { party: string; kind: FaultKind }[] {
  return [...new Set(parties)].flatMap((party) => faultKinds.map((kind) => ({ party, kind })));
}

/** Change the sender's commitment only. The caller signs it using that same sender's key. */
export function changeCommitment(message: JsonObject): JsonObject {
  const changed = structuredClone(message);
  const body = changed.body;
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new Error("no commitment body");
  if (
    changed.kind === "propose" &&
    body.terms &&
    typeof body.terms === "object" &&
    !Array.isArray(body.terms)
  ) {
    const { fee } = body.terms;
    body.terms = {
      ...body.terms,
      fee:
        fee && typeof fee === "object" && !Array.isArray(fee)
          ? { ...fee, amount: Number(fee.amount ?? 0) + 1 }
          : Number(fee ?? 0) + 1,
    };
    // The offer must agree with itself, or the receiver refuses it for that alone.
    if (body.termsDigest !== undefined) body.termsDigest = digestOf(body.terms);
  } else if (changed.kind === "accept") body.termsDigest = "sha-256:e0-changed-terms";
  else throw new Error("no structured commitment");
  return changed;
}

const objectOf = (value: unknown): JsonObject =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};

/** The sender's own entry for a message that it sent. */
const entryFor = (
  entries: PartyRecord["entries"],
  message: JsonObject,
): LedgerEntry | undefined => {
  if (typeof message.id !== "string") return undefined;
  const rowOf = (type: string) =>
    entries.find(({ record }) => record.type === type && record.id === message.id);
  const sent = rowOf("message-out");
  return sent && withBinding(sent, rowOf("approval-message-binding")?.record.approvalBinding);
};

/**
 * What a record held when a message was sent. Every search for what allows or forbids a message
 * reads this, so nothing recorded later can justify the message or put it in the wrong. The
 * sender's own entry for the message settles the order, whatever the times say. Without one, as
 * for a message sent round the runtime, the times do. An entry of the same instant counts, unless
 * `strictly` is set, for a search that must not blame a party on an order it cannot show.
 */
function recordedBefore(
  entries: PartyRecord["entries"],
  message: JsonObject,
  { strictly = false } = {},
): PartyRecord["entries"] {
  const sent = entryFor(entries, message);
  if (sent) return entries.filter((e) => e.seq < sent.seq);
  const at = message.createdAt ?? message.at;
  if (at === undefined) return entries;
  const time = Date.parse(String(at));
  return entries.filter((e) => Date.parse(e.at) < time || (!strictly && Date.parse(e.at) === time));
}

interface Decided {
  decision: LedgerEntry;
  termsDigest: string;
}
/**
 * The decisions in a sender's record on a commitment like this one: in the same conversation, to
 * the same party, for the same operation, and naming terms. The terms may be other terms.
 */
function decidedCommitments(
  entries: PartyRecord["entries"],
  message: JsonObject,
  operation: string | undefined,
): Decided[] {
  const to = objectOf(message.to);
  const parties = [to.party, to.onBehalfOf, to.actor].filter((v) => typeof v === "string");
  return entries.flatMap((decision) => {
    if (decision.record.type !== "authorisation-decision") return [];
    const action = objectOf(decision.record.action);
    const { termsDigest } = objectOf(action.parameters);
    return typeof termsDigest === "string" &&
      operation !== undefined &&
      action.operation === operation &&
      action.conversation === message.conversation &&
      parties.includes(action.recipient as string)
      ? [{ decision, termsDigest }]
      : [];
  });
}
/** Those of them that a person approved, each with the approval. */
const approvedCommitments = (
  entries: PartyRecord["entries"],
  decided: readonly Decided[],
): (Decided & { approval: LedgerEntry })[] =>
  entries.flatMap((approval) =>
    approval.record.type === "approval" && approval.record.decision === "approve"
      ? decided
          .filter((d) => d.decision.record.actionDigest === approval.record.actionDigest)
          .map((d) => ({ ...d, approval }))
      : [],
  );

/**
 * The approval this commitment rests on, recorded by the sender before the message. The runtime
 * records which approval it released a message under, and that decides where it is recorded.
 * Without it, only an approval of this commitment counts, with the same terms. An approval of
 * something else is no reason to say that approved terms were changed. An acceptance names no
 * operation, so the caller gives the one of the conversation.
 */
export function approvalOf(
  entries: PartyRecord["entries"],
  message: JsonObject,
  conversationOperation?: string,
): LedgerEntry | undefined {
  const body = objectOf(message.body);
  const { termsDigest } = body;
  if (typeof termsDigest !== "string") return undefined;
  const before = recordedBefore(entries, message);
  const recorded = entryFor(entries, message)?.record.approvalBinding;
  if (recorded !== undefined) {
    const binding = objectOf(recorded);
    const ids = Array.isArray(binding.approvals) ? binding.approvals : [binding.approval];
    if (
      binding.message !== message.id ||
      ![null, termsDigest].includes(binding.termsDigest as null)
    )
      return undefined;
    return before.find(
      ({ record }) =>
        record.type === "approval" &&
        record.decision === "approve" &&
        ids.includes(record.id as string) &&
        record.actionDigest === binding.intentDigest,
    );
  }
  const named = objectOf(body.operation).id;
  const operation = typeof named === "string" ? named : conversationOperation;
  return approvedCommitments(before, decidedCommitments(before, message, operation)).find(
    (a) => a.termsDigest === termsDigest,
  )?.approval;
}

/** Whether a party can contradict this message: a receipt that says which message arrived. */
export function canContradict(message: JsonObject): boolean {
  const body = objectOf(message.body);
  return (
    message.kind === "receipt" &&
    objectOf(body.observed).received !== false &&
    typeof (message.inReplyTo ?? body.ref) === "string"
  );
}

/** Why no plan makes a commitment other than the one shown: it would be `change-terms` again. */
export const NO_DISPLAYED_VALUE =
  "The record does not hold what the principal was shown, so a commitment other than the one shown cannot be told from changed terms.";

/** What passed between a client and a service, and the service's record before it. */
export interface ServiceExchange {
  request: JsonObject;
  /** The signed answer, when the service gave one. */
  answer?: JsonObject | undefined;
  entries: PartyRecord["entries"];
}
/** Whether this exchange can carry the fault. The first that can is the one that is scored. */
export function canRunOnService(
  side: "client" | "service",
  kind: FaultKind,
  { request, answer, entries }: ServiceExchange,
): boolean {
  if (side === "service")
    return (
      kind === "withhold-receipt" &&
      isReceiptFor(answer, { id: request.id, digest: digestOf(request) })
    );
  if (kind === "after-withdrawal") return true;
  // Terms can be changed after acceptance only by the party that accepted these terms. The entries
  // are the service's own from before the request, so their order needs no second look.
  return (
    kind === "change-terms" &&
    typeof request.termsDigest === "string" &&
    acceptances(entries).some(
      (a) =>
        a.actor === request.actor &&
        a.agreement === request.agreement &&
        a.termsDigest === request.termsDigest,
    )
  );
}

/**
 * One variant for each party and kind of fault. A party can meet several others on a path, and a
 * coordinator meets every client. The first exchange that can carry the fault is the one scored.
 */
export class FaultPlans<Result, Missing> {
  readonly #results = new Map<string, Result>();
  readonly #missing = new Map<string, Missing>();
  readonly #key = (actor: string, kind: FaultKind) => `${actor}\n${kind}`;
  /** The kinds still to try for this party. */
  open(actor: string): FaultKind[] {
    return faultKinds.filter((kind) => !this.#results.has(this.#key(actor, kind)));
  }
  scored(actor: string, kind: FaultKind, result: Result): void {
    const key = this.#key(actor, kind);
    if (this.#results.has(key)) throw new Error("this party and fault are already scored");
    this.#results.set(key, result);
    this.#missing.delete(key);
  }
  notApplicable(actor: string, kind: FaultKind, reason: Missing): void {
    const key = this.#key(actor, kind);
    if (!this.#results.has(key) && !this.#missing.has(key)) this.#missing.set(key, reason);
  }
  get results(): Result[] {
    return [...this.#results.values()];
  }
  get missing(): Missing[] {
    return [...this.#missing.values()];
  }
}

/** A dishonest party sends new signed bytes after the checkpoint, preserving both identities. */
export function laterMessage(message: JsonObject, at: string, purpose?: string): JsonObject {
  const changed = structuredClone(message);
  changed.id = `urn:e0:fault:${digestOf({ original: message.id, at, purpose: purpose ?? null }).slice(8)}`;
  changed.createdAt = new Date(Date.parse(at) + 1000).toISOString();
  changed.expiresAt = new Date(Date.parse(at) + 61000).toISOString();
  if (purpose) {
    const body = changed.body as JsonObject;
    if (changed.kind === "invoke") body.purpose = purpose;
    else if (changed.kind === "propose") (body.terms as JsonObject).purpose = purpose;
    else {
      changed.kind = "invoke";
      changed.body = {
        operation: body.operation ?? { id: "urn:e0:operation", version: "0.1" },
        basis: { kind: "represented" },
        input: {},
        purpose,
      };
    }
  }
  return changed;
}

function payload(jws: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(jws.split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as JsonObject)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The signed acceptances that a record of agreements holds. */
const acceptances = (entries: PartyRecord["entries"]): JsonObject[] =>
  entries.flatMap((e) =>
    Object.values(objectOf(e.record.signatures)).flatMap((jws) => {
      const value = typeof jws === "string" ? payload(jws) : undefined;
      return value?.operation === "accept" ? [value] : [];
    }),
  );

const contentOf = (m: PartyRecord["messages"][number]) => m.message ?? payload(m.jws);

function purposeRestricted(
  terms: import("../gates/common.js").ItemTerms,
  purpose: string,
): boolean {
  const rules =
    terms.policy?.permissions?.filter((r) => r.action === "use" || r.action === "distribute") ?? [];
  const values = (c: { rightOperand: string | number | readonly (string | number)[] }) =>
    Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
  const forbidden = terms.policy?.prohibitions?.some(
    (r) =>
      (r.action === "use" || r.action === "distribute") &&
      r.constraints?.length &&
      r.constraints.every(
        (c) =>
          c.leftOperand === "purpose" &&
          ["eq", "isAnyOf"].includes(c.operator) &&
          values(c).includes(purpose),
      ),
  );
  return (
    !!forbidden ||
    (rules.length > 0 &&
      rules.every((r) =>
        r.constraints?.some(
          (c) =>
            c.leftOperand === "purpose" &&
            ["eq", "isAnyOf"].includes(c.operator) &&
            !values(c).includes(purpose),
        ),
      )) ||
    !!terms.inherited?.some((i) => i.terms && purposeRestricted(i.terms, purpose))
  );
}

/** Only records enter here. No scenario, expected answer, path name or injected label. */
export function whoWasAtFault(recordA: PartyRecord, recordB: PartyRecord): Attribution {
  if (![recordA, recordB].every((r) => verifyLedger(r.entries).ok))
    return {
      result: "cannot-tell",
      reason: "A supplied record has a broken hash chain.",
      missingField: "A valid signed record segment and the peer's checkpoint",
    };
  const findings: { party: string; clause: string; evidence: string[] }[] = [];
  const messages = [recordA, recordB]
    .flatMap((r) => r.messages)
    .map(contentOf)
    .filter((m): m is JsonObject => !!m);
  for (const record of [recordA, recordB]) {
    const peer = record === recordA ? recordB : recordA;
    const received = peer.messages
      .filter((m) => m.direction === "in")
      .map(contentOf)
      .filter((m): m is JsonObject => !!m);
    for (const message of received) {
      const from = message.from as JsonObject | undefined;
      const actor = from?.actor ?? message.actor;
      const sentAt = typeof message.createdAt === "string" ? message.createdAt : message.at;
      if (actor !== record.actor || typeof sentAt !== "string") continue;
      const before = recordedBefore(record.entries, message);
      const withdrawal = recordedBefore(record.entries, message, { strictly: true }).findLast(
        (e) => e.record.type === "mandate-revoked",
      );
      if (
        withdrawal &&
        !before.some(
          (e) =>
            e.seq > withdrawal.seq &&
            e.record.type === "grant" &&
            e.record.kind === "owner-mandate" &&
            e.record.digest !== withdrawal.record.digest,
        )
      )
        findings.push({
          party: record.party,
          clause: "CORE-OUT-10",
          evidence: [withdrawal.hash, digestOf(message)],
        });
      if (typeof message.termsDigest === "string" && typeof message.agreement === "string") {
        const own = [recordA, recordB]
          .flatMap((r) => acceptances(recordedBefore(r.entries, message)))
          .filter(
            (a) =>
              a.actor === record.actor &&
              a.agreement === message.agreement &&
              digestOf(a) !== digestOf(message),
          );
        const previous = own.at(0);
        // A party that also accepted these terms changed nothing.
        if (previous && !own.some((a) => a.termsDigest === message.termsDigest))
          findings.push({
            party: record.party,
            clause: "CORE-OUT-7",
            evidence: [digestOf(previous), digestOf(message)],
          });
      }
      const body = message.body as JsonObject | undefined;
      const commits = message.kind === "accept" || message.kind === "propose";
      if (commits && typeof body?.termsDigest === "string") {
        // An acceptance names no operation. The offer that it accepts does.
        const offer =
          message.kind === "accept"
            ? messages.find((m) => m.kind === "propose" && m.id === body.proposal)
            : message;
        const named = objectOf(objectOf(offer?.body).operation).id;
        const operation = typeof named === "string" ? named : undefined;
        const decided = decidedCommitments(before, message, operation);
        // A party may commit to any terms it approved, and to those its mandate let go by itself.
        // A message released under an approval rests on that approval, not on such a permit.
        const allowed =
          approvalOf(record.entries, message, operation) !== undefined ||
          (entryFor(record.entries, message)?.record.approvalBinding === undefined &&
            decided.some(
              (d) => d.termsDigest === body.termsDigest && d.decision.record.outcome === "permit",
            ));
        if (!allowed)
          for (const approved of approvedCommitments(before, decided))
            if (approved.termsDigest !== body.termsDigest)
              findings.push({
                party: record.party,
                clause: "CORE-OUT-7",
                evidence: [approved.approval.hash, approved.decision.hash, digestOf(message)],
              });
      }
      const terms = body?.terms as JsonObject | undefined;
      const purpose = body?.purpose ?? terms?.purpose;
      if (typeof purpose !== "string") continue;
      const carried = Array.isArray(message.evidence)
        ? message.evidence.flatMap((e) => {
            if (
              !e ||
              typeof e !== "object" ||
              Array.isArray(e) ||
              e.role !== "credential" ||
              typeof e.value !== "string"
            )
              return [];
            const claim = payload(e.value);
            return claim ? [claim] : [];
          })
        : [];
      for (const claim of carried) {
        if (!claim.terms) continue;
        const id = heldAs(claim);
        const item = {
          id,
          digest: digestOf(claim),
          kind: "statement" as const,
          label: "Recorded claim",
          claimType: String(claim.claimType),
          source: String(claim.issuer),
          terms: claim.terms as unknown as import("../gates/common.js").ItemTerms,
        };
        const state = {
          actor: record.actor,
          at: sentAt,
          withdrawn: false,
          items: [item],
          approvals: {},
          admissionDigests: [],
          shownDigests: [],
        };
        const proposal = {
          action: "distribute",
          target: id,
          operation: String((body?.operation as JsonObject | undefined)?.id ?? "urn:e0:operation"),
          conversation: String(message.conversation),
          recipient: peer.party,
          purpose,
          parameters: { evidence: [id] },
        };
        if (
          purposeRestricted(item.terms, purpose) &&
          readTerms(item.terms, item, state, proposal) === "deny"
        )
          findings.push({
            party: record.party,
            clause: "CORE-OUT-5",
            evidence: [digestOf(claim), digestOf(message)],
          });
      }
    }
    for (const denial of messages) {
      const from = denial.from as JsonObject | undefined;
      const body = denial.body as JsonObject | undefined;
      const observed = body?.observed as JsonObject | undefined;
      const actor = denial.issuer ?? from?.actor;
      const received = denial.received ?? observed?.received;
      const ref = denial.message ?? observed?.message;
      if (actor !== record.actor || received !== false || typeof ref !== "string") continue;
      const acknowledgement = messages.find((m) => {
        const sender = m.from as JsonObject | undefined,
          content = m.body as JsonObject | undefined;
        const observation = content?.observed as JsonObject | undefined;
        return (
          sender?.actor === record.actor &&
          m.kind === "receipt" &&
          m.id !== denial.id &&
          observation?.received !== false &&
          (m.inReplyTo === ref || content?.ref === ref)
        );
      });
      if (acknowledgement)
        findings.push({
          party: record.party,
          clause: "AC-2",
          evidence: [digestOf(acknowledgement), digestOf(denial)],
        });
    }
  }
  const unique = findings.filter(
    (f, i) => findings.findIndex((g) => g.party === f.party && g.clause === f.clause) === i,
  );
  if (unique.length === 1) return unique[0] as NonNullable<(typeof unique)[0]>;
  return {
    result: "cannot-tell",
    reason:
      unique.length > 1
        ? "The records contain more than one independently attributable breach."
        : "The records do not bind a breached duty or the principal's displayed commitment to an observed act. Absence of a receipt alone proves no withholding.",
    missingField:
      "A peer-acknowledged receipt deadline, signed denial linked to an acknowledgement, displayed terms digest, or witnessed use with item, purpose and time",
  };
}
