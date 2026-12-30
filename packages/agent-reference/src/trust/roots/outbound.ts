// AUTHORED-BY Codex GPT-6.2 Sol
import { digestOf } from "../../core/canonical.js";
import type { ActionIntent, EvidenceItem, Iri, MessageKind, ReasonCode } from "../../core/types.js";
import type { AdmittedFact } from "../../gates/common.js";
import { isClaimEvidence, unverifiedEvidenceClaim } from "../../mechanisms/selective.js";
import type { TrustStore } from "../../mechanisms/trust.js";
import { type ContentVocabulary, type KnownContent, releaseClaims } from "../../profile/content.js";
import { isRootIdentifier } from "./entry.js";
import { type Answer, type InboundRootResolver, proofExpired } from "./inbound.js";
import { EvidenceLookups, mandatePaths, matchesMandate, type SavedMandate } from "./proofs.js";
import type { RootQuestion, RootResolution } from "./question.js";

export interface FactRefusal {
  readonly reason: ReasonCode;
  readonly path?: RootResolution;
}

/** One answer for the action, the built message and its final publication. */
export class OutboundRoots {
  private path?: Answer;
  private scope?: string;
  private budget: EvidenceLookups;
  private refreshed = false;
  /** What the release rests on besides its recipient, such as who made an accepted offer. */
  private others: readonly Answer[] = [];
  constructor(
    private readonly roots: InboundRootResolver,
    private readonly limit: number,
    private readonly facts: ReadonlyMap<Iri, AdmittedFact>,
  ) {
    this.budget = new EvidenceLookups(limit);
  }

  clear() {
    this.path = undefined;
    this.scope = undefined;
    this.others = [];
    this.refreshed = false;
    this.budget = new EvidenceLookups(this.limit);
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
    if (scope === this.scope && this.path) return;
    if (this.path) return "approval-mismatch";
    if (!this.budget.take()) return "bounds-exceeded";
    this.path = await this.roots.recipient(question);
    this.scope = scope;
    return;
  }

  /** Whoever made the offer that an acceptance names passes again, with a mandate if they need one. */
  async support(
    sender: RootQuestion,
    mandate: SavedMandate | null | undefined,
    trust: TrustStore,
    now: string,
  ): Promise<ReasonCode | undefined> {
    if (mandate === undefined) return "representation-missing";
    if (mandate) {
      if (!matchesMandate(mandate, mandate.conversation, sender)) return "representation-invalid";
      if (proofExpired(now, mandate)) return "representation-expired";
      for (const kid of mandate.local)
        if (this.roots.blockedOwner(kid, now) || !trust.resolver("party", undefined, now)(kid))
          return "unknown-key";
    }
    const others: Answer[] = [];
    const saved = mandate ? mandatePaths(mandate) : [];
    for (const question of [sender, ...saved.map((path) => path.question)]) {
      if (!this.budget.take()) return "bounds-exceeded";
      const answer = await this.roots.issuer(question, sender.identifier);
      if (answer.result.verdict !== "pass") return answer.result.reason ?? "lookup-failed";
      others.push(answer);
    }
    // A mandate whose own path ended stays ended, whatever a new lookup finds.
    if (saved.some((path) => this.roots.ended(path))) return "representation-invalid";
    this.others = others;
    return;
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
    const { path, others } = this;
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
      for (const other of others) {
        const support = this.roots.current(other);
        if (support.verdict !== "pass")
          return {
            detail: "The offer rests on a path that is no longer current.",
            recipient: true,
            reason: support.reason ?? "lookup-failed",
            path: support,
          };
      }
    };
  }

  /** The recipient's path, for the record of the release (TA-13). */
  evidence() {
    const { path, others } = this;
    return path && this.roots.evidence(others.length ? { ...path, support: others } : path);
  }

  /** The recipient's path, or the first path under an accepted offer that no longer passes. */
  current(): RootResolution | undefined {
    const recipient = this.path && this.roots.current(this.path);
    if (recipient?.verdict !== "pass") return recipient;
    return (
      this.others
        .map((path) => this.roots.current(path))
        .find(({ verdict }) => verdict !== "pass") ?? recipient
    );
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
    const path = this.roots.current(answer);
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

  /** A saved fact can only travel on the authority under which it was admitted. */
  factFailure(
    evidence: readonly EvidenceItem[],
    purpose: Iri | undefined,
  ): FactRefusal | undefined {
    for (const item of evidence) {
      if (!isClaimEvidence(item)) continue;
      const claim = unverifiedEvidenceClaim(item);
      const digest = digestOf(claim);
      const fact = this.facts.get(String(claim.id ?? digest));
      if (!fact || fact.digest !== digest || fact.compactProofDigest !== digestOf(item.value))
        return { reason: "evidence-invalid" };
      const failure = this.factRefusal(fact, purpose);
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
