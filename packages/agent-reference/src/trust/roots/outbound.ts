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

/** The saved facts that a release rests on, besides those that it carries. */
export interface RestsOn {
  /** It names each of these. */
  readonly named: readonly AdmittedFact[];
  /** One fact of each group is enough. */
  readonly groups: readonly (readonly AdmittedFact[])[];
}

/** One answer for the action, the built message and its final publication. */
export class OutboundRoots {
  private path?: Answer;
  private scope?: string;
  private budget: EvidenceLookups;
  private refreshed = false;
  private asked: AskedAgain;
  /** The facts of the last release that was prepared. */
  private rests: RestsOn = { named: [], groups: [] };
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
    this.rests = { named: [], groups: [] };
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
    restsOn: RestsOn = { named: [], groups: [] },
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
    this.rests = {
      groups: restsOn.groups,
      named: [...restsOn.named, ...evidence.flatMap((item) => this.carried(item)?.fact ?? [])],
    };
    await this.askAgain(identifier, purpose);
    if (this.path) return;
    this.path = await this.roots.recipient(question);
    this.scope = scope;
    return;
  }

  /** Ask again about the facts of this release whose path waits, and about no other (TA-10). */
  private async askAgain(sender: Iri, purpose: Iri) {
    const ask = async ({ issuerAnswer }: AdmittedFact) => {
      if (issuerAnswer?.question.purpose === purpose) await this.asked.ask([issuerAnswer], sender);
    };
    for (const fact of this.rests.named) await ask(fact);
    for (const group of this.rests.groups) {
      const enough = () => group.some((fact) => !this.factRefusal(fact, purpose));
      for (const fact of group) if (!enough()) await ask(fact);
    }
  }

  /** Whether the release rests on a fact whose path still waits. A later try can go on. */
  waits(purpose: Iri | undefined): FactRefusal | undefined {
    const waiting = (fact: AdmittedFact) => {
      const failure = this.factRefusal(fact, purpose);
      return failure?.reason === "lookup-failed" && !failure.path?.ended ? failure : undefined;
    };
    for (const fact of this.rests.named) {
      const failure = waiting(fact);
      if (failure) return failure;
    }
    for (const group of this.rests.groups) {
      if (group.some((fact) => !this.factRefusal(fact, purpose))) continue;
      const failure = group.map(waiting).find((found) => found);
      if (failure) return failure;
    }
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
    if (path.verdict !== "pass") return { reason: path.reason ?? "lookup-failed", path };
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
    for (const item of evidence) {
      const carried = this.carried(item);
      if (!carried) continue;
      if (!carried.fact) return { reason: "evidence-invalid" };
      const failure = this.factRefusal(carried.fact, purpose);
      if (failure) return failure;
    }
    return;
  }

  commit() {
    if (!this.path) return;
    const checked = this.roots.admission([this.path]);
    if ("continuity" in checked) this.roots.saveContinuity(checked.continuity);
  }
}
