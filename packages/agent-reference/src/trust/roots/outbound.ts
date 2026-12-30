// AUTHORED-BY Codex GPT-6.2 Sol
import { digestOf } from "../../core/canonical.js";
import type { ActionIntent, EvidenceItem, Iri, MessageKind, ReasonCode } from "../../core/types.js";
import type { AdmittedFact } from "../../gates/common.js";
import { isClaimEvidence, unverifiedEvidenceClaim } from "../../mechanisms/selective.js";
import { type ContentVocabulary, type KnownContent, releaseClaims } from "../../profile/content.js";
import { isRootIdentifier } from "./entry.js";
import type { Answer, InboundRootResolver } from "./inbound.js";
import { AskedAgain, EvidenceLookups } from "./proofs.js";
import type { RootResolution } from "./question.js";

export interface FactRefusal {
  readonly reason: ReasonCode;
  readonly path?: RootResolution;
}

/** The saved facts that an action or a message rests on. */
export interface RestsOn {
  readonly purpose?: Iri;
  /** What it needs. Of each group one fact is enough, and each is fit and permitted for this use. */
  readonly groups: readonly (readonly AdmittedFact[])[];
  /** It also needs something that no saved fact gives, so no lookup can help. */
  readonly missing?: boolean;
}

/** Whether a later lookup can still change this answer. */
export function canWait({ reason, path }: Partial<FactRefusal>): boolean {
  return reason === "lookup-failed" && !!path && !path.ended;
}

/** One answer for all of them: what no lookup can change goes before what still waits. */
export function firstRefusal<T extends Partial<FactRefusal>>(
  refusals: readonly T[],
): T | undefined {
  return refusals.find((refusal) => !canWait(refusal)) ?? refusals[0];
}

/** One answer for the action, the built message and its final publication. */
export class OutboundRoots {
  private path?: Answer;
  private scope?: string;
  private budget: EvidenceLookups;
  private refreshed = false;
  private asked: AskedAgain;
  /** What the last release that was prepared rests on. */
  private rests: readonly RestsOn[] = [];
  constructor(
    private readonly roots: InboundRootResolver,
    private readonly limit: number,
    private readonly facts: ReadonlyMap<Iri, AdmittedFact>,
  ) {
    this.budget = new EvidenceLookups(limit);
    this.asked = new AskedAgain(roots, this.budget);
  }

  clear() {
    this.path = undefined;
    this.scope = undefined;
    this.refreshed = false;
    this.budget = new EvidenceLookups(this.limit);
    this.asked = new AskedAgain(this.roots, this.budget);
    this.rests = [];
  }

  async prepare(
    conversation: Iri,
    peer: { actor?: Iri; party?: Iri },
    operation: Iri | undefined,
    purpose: Iri | undefined,
    evidence: readonly EvidenceItem[],
    expected?: Iri,
    role: "actor" | "party" = "actor",
    payload?: {
      kind: MessageKind;
      body: object;
      vocabulary: ContentVocabulary;
      known: KnownContent;
    },
    restsOn: readonly RestsOn[] = [],
  ): Promise<ReasonCode | undefined> {
    const identifier = role === "actor" ? peer.actor : peer.party;
    const party = peer.party ?? identifier;
    if (
      !identifier ||
      !party ||
      !purpose ||
      !operation ||
      !isRootIdentifier(identifier) ||
      !isRootIdentifier(party) ||
      identifier.length > 512 ||
      party.length > 512
    )
      return "unsupported-configuration";
    if (expected && expected !== party) return "sender-key-mismatch";
    if (evidence.length > this.limit) return "bounds-exceeded";
    const { claimTypes } = releaseClaims(
      evidence,
      payload?.kind,
      payload?.body ?? {},
      payload?.vocabulary ?? {},
      payload?.known,
    );
    if (!claimTypes) return "evidence-invalid";
    const question = {
      identifier,
      party,
      role,
      purpose,
      actions: [operation],
      claimTypes,
    };
    const scope = digestOf([conversation, question]);
    if (this.path && scope !== this.scope) return "approval-mismatch";
    if (!this.path && !this.budget.take()) return "bounds-exceeded";
    const carried = evidence.flatMap((item) => this.carried(item) ?? []);
    this.rests = [
      ...restsOn,
      {
        purpose,
        groups: carried.flatMap(({ fact }) => (fact ? [[fact]] : [])),
        missing: carried.some(({ fact }) => !fact),
      },
    ];
    await this.askAgain(identifier);
    if (this.path) return;
    this.path = await this.roots.recipient(question);
    this.scope = scope;
    return;
  }

  /** Ask again about the facts of this release whose path waits, and about no other (TA-10). */
  private async askAgain(sender: Iri) {
    for (const { purpose, groups } of this.rests)
      for (const group of groups)
        for (const fact of group) {
          if (group.some((other) => !this.factRefusal(other, purpose))) break;
          const answer = fact.issuerAnswer;
          if (answer && answer.question.purpose === purpose) await this.asked.ask([answer], sender);
        }
  }

  /** Why none of these facts can count now. When one still waits, that is the reason. */
  private groupRefusal(group: readonly AdmittedFact[], purpose: Iri | undefined) {
    const refusals: FactRefusal[] = [];
    for (const fact of group) {
      const refusal = this.factRefusal(fact, purpose);
      if (!refusal) return;
      refusals.push(refusal);
    }
    return refusals.find(canWait) ?? refusals[0];
  }

  /** Whether only an unanswered lookup keeps the whole release back. A later try can go on. */
  waits(): FactRefusal | undefined {
    if (this.rests.some(({ missing }) => missing)) return;
    const refusals = this.rests.flatMap(({ purpose, groups }) =>
      groups.flatMap((group) => this.groupRefusal(group, purpose) ?? []),
    );
    const refusal = firstRefusal(refusals);
    return refusal && canWait(refusal) ? refusal : undefined;
  }

  /** If the path ended during a wait, ask once more for the very same release. */
  async refresh() {
    const path = this.path;
    if (
      !path ||
      this.refreshed ||
      path.result.verdict !== "pass" ||
      this.current()?.reason !== "lookup-failed"
    )
      return;
    this.refreshed = true;
    if (!this.budget.take()) return;
    const next = await this.roots.recipient(path.question);
    const previous = path.result.identity?.method?.kid;
    if (next.result.verdict === "pass" && next.result.identity?.method?.kid !== previous) {
      this.path = { ...next, result: { ...next.result, verdict: "fail", reason: "unknown-key" } };
      return;
    }
    this.path = next;
  }

  snapshot() {
    const path = this.path;
    return () => {
      if (!path || this.path !== path)
        return { detail: "The recipient needs a new check.", recipient: true };
      const result = this.roots.current(path);
      if (result.verdict !== "pass")
        return {
          detail: "The recipient path is no longer current.",
          recipient: true,
          reason: result.reason ?? "lookup-failed",
          path: result,
        };
    };
  }

  current(): RootResolution | undefined {
    return this.path && this.roots.current(this.path);
  }

  resolveRecipient(party: Iri | undefined, actor?: Iri, operation?: Iri, purpose?: Iri) {
    const question = this.path?.question;
    if (
      !question ||
      question.party !== party ||
      (actor && question.identifier !== actor) ||
      (operation && !question.actions.includes(operation)) ||
      (purpose && purpose !== question.purpose)
    )
      return;
    return this.current();
  }

  covers(claimTypes: readonly string[]) {
    const asked = this.path?.question.claimTypes;
    return !!asked && claimTypes.every((type) => asked.includes(type));
  }

  get key() {
    const result = this.current();
    return result?.identity?.method?.kid ?? result?.change?.found;
  }

  get binding() {
    const { identifier, party, role } = this.path!.question;
    return { identifier, party, role, kid: this.key ?? null };
  }

  /** Include the actual recipient and method in the signed action digest. */
  bind(intent: ActionIntent): ActionIntent {
    return { ...intent, recipientKey: this.binding };
  }

  matches(intent: ActionIntent) {
    return digestOf(intent) === digestOf(this.bind(intent));
  }

  factRefusal(fact: AdmittedFact, purpose: Iri | undefined): FactRefusal | undefined {
    const answer = fact.issuerAnswer;
    if (
      !answer ||
      !this.roots.matchesFact(answer, fact) ||
      fact.supersededBy ||
      fact.disputedWith?.length
    )
      return { reason: "evidence-invalid" };
    const path = this.asked.current(answer);
    // A path that has ended stays ended, whatever a lookup says about it now.
    if (
      path.verdict !== "pass" &&
      !(fact.issuerPathEnded && canWait({ reason: path.reason, path }))
    )
      return { reason: path.reason ?? "lookup-failed", path };
    if (fact.issuerPathEnded)
      return {
        reason: "lookup-failed",
        path: {
          ...path,
          verdict: "indeterminate",
          reason: "lookup-failed",
          ended: fact.issuerPathEnd ?? "route-changed",
          attempted: path,
        },
      };
    if (answer.question.purpose !== purpose) return { reason: "purpose-not-permitted", path };
  }

  /** Until when a saved fact counts for this release. */
  factUntil({ issuerAnswer }: AdmittedFact): string | undefined {
    return issuerAnswer && this.asked.standIn(issuerAnswer).result.reuseUntil;
  }

  private carried(item: EvidenceItem) {
    if (!isClaimEvidence(item)) return;
    const claim = unverifiedEvidenceClaim(item);
    const digest = digestOf(claim);
    const fact = this.facts.get(String(claim.id ?? digest));
    const same = fact?.digest === digest && fact.compactProofDigest === digestOf(item.value);
    return { fact: same ? fact : undefined };
  }

  /** A saved fact can only travel on the authority under which it was admitted. */
  factFailure(
    evidence: readonly EvidenceItem[],
    purpose: Iri | undefined,
  ): FactRefusal | undefined {
    return firstRefusal(
      evidence.flatMap((item): FactRefusal[] => {
        const carried = this.carried(item);
        if (!carried) return [];
        if (!carried.fact) return [{ reason: "evidence-invalid" }];
        return [this.factRefusal(carried.fact, purpose) ?? []].flat();
      }),
    );
  }

  commit() {
    if (!this.path) return;
    const checked = this.roots.admission([this.path]);
    if ("continuity" in checked) this.roots.saveContinuity(checked.continuity);
  }
}
