// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 5)
/**
 * What both gates share: the verdict record every check returns, the context a runtime hands
 * its gates (trace sink, configuration, names, resolver, the principal's limits), and rule
 * text generated from the policy that produced a verdict.
 */
import type { Iri } from "../core/types.js";
import type { LoadedMandate, MandateRule } from "../mechanisms/mandate.js";
import { copyData } from "../model/copy.js";
import { vocabularyLabel } from "../model/labels.js";
import { alternativeWireId, configurationById } from "../profile/configurations.js";
import { type ContentVocabulary, identifiersIn } from "../profile/content.js";
import { localConfiguration } from "../profile/local-configurations.js";
import type { LedgerEntry } from "../store/ledger.js";
import {
  type Configuration,
  implementsVersion,
  type LayerId,
  profileVersion,
} from "../suites/registry.js";
import { trustLinks } from "../trace/linked.js";
import type { Namer } from "../trace/packet.js";
import type { TraceSink } from "../trace/recorder.js";
import type { Check, TraceEventInput, TraceRef, Verdict } from "../trace/types.js";
import type { Resolution, TrustResolver } from "../trust/resolver.js";
import type { AnswerInUse, Cutoff, SignedAnswer } from "../trust/signed-answers.js";
import { CANDIDATE_REASONS } from "./ruled-out.js";

/** The record each check returns. No check's verdict can make up for another's. */
export interface CheckVerdict {
  readonly type: "check-verdict";
  readonly gate: "inbound" | "outbound";
  readonly check: Check;
  readonly verdict: Verdict;
  readonly reason?: string;
  readonly rule?: { readonly id: string; readonly text: string };
  /** The message id or action digest the check was about. */
  readonly subject: string;
  readonly at: string;
}

/** Limits the principal set on top of the mandate. Exceeding one asks the principal. */
export interface PrincipalLimits {
  readonly id: Iri;
  /** Longest retention the principal accepts without being asked. */
  readonly maxRetentionDays?: number;
  readonly commitments?: Readonly<
    Record<Iri, { readonly maxAmount: number; readonly currency: string }>
  >;
}

/** The closed list of reasons a `not-applicable` verdict may carry (core section 9). */
export const NOT_APPLICABLE = {
  noAction: "no-action",
  noClaims: "no-claims",
  noPrincipal: "no-principal",
  noData: "no-data",
  noPersonalData: "no-personal-data",
} as const;

/** The code a passing check carries when it gives none of its own (registry Pass group). */
export const PASS_CODE: Readonly<Record<Check, string>> = {
  P1: "terms-acceptable",
  P2: "terms-acceptable",
  P3: "recipient-established",
  P4: "source-accepted",
  P5: "within-mandate",
  P6: "within-limits",
  P7: "evidence-complete",
  P8: "within-limits",
  receipt: "evidence-complete",
  integrity: "intact",
  conversation: "fits-conversation",
  source: "source-accepted",
  authority: "authority-valid",
  terms: "terms-acceptable",
  fitness: "fit-for-use",
  mandate: "within-mandate",
  recipient: "recipient-established",
  disclosure: "minimal-disclosure",
  "data-terms": "terms-allow",
  "limits-approval": "within-limits",
  evidence: "evidence-complete",
};

/** Precedence and freshness rules for one kind of claim (reliance suite). */
export interface RelianceRule {
  readonly id: string;
  /** Claim type, or a prefix ending in `.*`. */
  readonly claimType: string;
  readonly methods: readonly string[];
  readonly maxAgeDays: number;
  readonly precedence?: {
    readonly sources: readonly string[];
    readonly freshness: "source-first" | "newer-first";
  };
  /** Plain words for the rule, shown with the verdict. */
  readonly text: string;
  readonly corroboration?: { readonly sources: number; readonly independent: boolean };
  /** An independently admitted, same-subject/period completeness claim required in this batch. */
  readonly completeness?: string;
}

export interface RelianceProfile {
  readonly id: string;
  readonly rules: readonly RelianceRule[];
}

/** Terms an issuer attaches to a statement: ODRL (pilot subset) plus a deletion duty. */
export interface ItemTerms {
  readonly minimumGroup?: number;
  readonly inherited?: readonly { readonly target: string; readonly terms: ItemTerms | null }[];
  readonly policy: import("@jeswr/solid-odrl").OdrlPolicy;
  /**
   * Superseded by an ODRL obligation in `policy` (`delete` with an `elapsedTime` constraint);
   * read only when the policy carries no such duty.
   */
  readonly deleteWithinDays?: number;
  /** Recipients must be registered for this kind of business (checked through the resolver). */
  readonly recipientMustBe?: { readonly task: string; readonly label: string };
}

/**
 * One real admission of a content statement: the task it was admitted for, the subject its
 * source was checked against when the statement names none, and, for the principal's own
 * admission or the agent's own fetch, the purpose. The purpose a peer states with a delivery is
 * not recorded: it permits nothing, and the terms on the item decide whether it may be passed
 * on (UC-8, UC-10).
 */
export interface ContentAdmissionScope {
  readonly task: Iri;
  readonly purpose?: Iri;
  readonly sourceSubject?: Iri;
  /** Set when a peer's admitted message added the scope; absent for the principal's own. */
  readonly origin?: "peer";
  /** On a peer's delivery, the purpose of the agent's own request or agreement it came under. */
  readonly requestPurpose?: Iri;
}

/** The most deliveries nobody asked for that are kept for one content statement. */
export const MAX_PEER_CONTENT_SCOPES = 64;

/**
 * Older saved state kept one purpose beside a peer's delivery and did not say who set it, the
 * agent's own request or the peer. It is read only as a limit, which permits nothing.
 */
function asDeliveryLimit(scope: ContentAdmissionScope): ContentAdmissionScope {
  if (scope.origin !== "peer" || !scope.purpose) return scope;
  const { purpose: requestPurpose, ...delivery } = scope;
  return { requestPurpose, ...delivery };
}

/**
 * Add one admission scope. The oldest delivery nobody asked for gives way at the limit; a scope
 * with a purpose limit is never dropped.
 */
export function addContentScope(
  scopes: readonly ContentAdmissionScope[],
  added: ContentAdmissionScope,
): ContentAdmissionScope[] {
  const scope = asDeliveryLimit(added);
  const equal = (prior: ContentAdmissionScope) =>
    prior.task === scope.task &&
    prior.purpose === scope.purpose &&
    prior.sourceSubject === scope.sourceSubject &&
    prior.origin === scope.origin &&
    prior.requestPurpose === scope.requestPurpose;
  if (scopes.some(equal)) return [...scopes];
  const next = [...scopes, scope];
  const peers = next.filter((prior) => prior.origin === "peer" && !prior.requestPurpose);
  return peers.length > MAX_PEER_CONTENT_SCOPES ? next.filter((prior) => prior !== peers[0]) : next;
}

/**
 * Scopes saved before each one said who added it. The one for the admitting delivery's task was
 * that peer's: its purpose stays a limit, and the item's own terms decide (UNS-1).
 */
function withDeliveryOrigin({
  admittingDelivery,
  admittedPurpose,
  contentAdmission,
}: AdmittedFact): readonly ContentAdmissionScope[] {
  const scopes = contentAdmission?.scopes ?? [];
  if (contentAdmission?.origins || !admittingDelivery) return scopes;
  const ofTask = scopes.filter(({ task }) => task === admittingDelivery.task);
  if (ofTask.some(({ origin }) => origin)) return scopes;
  const delivered =
    ofTask.length === 1 ? ofTask[0] : ofTask.find(({ purpose }) => purpose === admittedPurpose);
  return scopes.map((scope) => {
    if (scope !== delivered) return scope;
    const { purpose, ...rest } = scope;
    return { ...rest, origin: "peer", ...(purpose ? { requestPurpose: purpose } : {}) };
  });
}

/**
 * Every admission scope recorded for a content statement. The earlier single-scope shape
 * reads as one scope with the fact's admitted purpose; facts saved before content admission
 * was recorded fall back to the delivery that admitted them. A recorded `*` task is never a
 * scope.
 */
export function contentScopesOf(fact: AdmittedFact): readonly ContentAdmissionScope[] {
  const admission = fact.contentAdmission;
  if (admission?.scopes) return withDeliveryOrigin(fact).reduce(addContentScope, []);
  const { admittedPurpose, admittingDelivery } = fact;
  const purpose = {
    ...(admittingDelivery ? { origin: "peer" as const } : {}),
    ...(admittedPurpose
      ? { [admittingDelivery ? "requestPurpose" : "purpose"]: admittedPurpose }
      : {}),
  };
  if (admission?.task !== undefined)
    return admission.task === "*"
      ? []
      : [
          {
            task: admission.task,
            ...purpose,
            ...(admission.sourceSubject ? { sourceSubject: admission.sourceSubject } : {}),
          },
        ];
  return fact.admittingDelivery ? [{ task: fact.admittingDelivery.task, ...purpose }] : [];
}

/**
 * Does each scope allow a release for this purpose? A purpose set by the principal, the mandate
 * or the agent's own request limits every release in its task, so a delivery without one adds
 * nothing there. Otherwise a delivery sets no limit, and the item's own terms decide (UNS-1).
 */
export function scopesForPurpose(
  scopes: readonly ContentAdmissionScope[],
  purpose: Iri | undefined,
): readonly ContentAdmissionScope[] {
  const limitOf = (scope: ContentAdmissionScope) => scope.purpose ?? scope.requestPurpose;
  const limited = new Set(scopes.filter(limitOf).map(({ task }) => task));
  return scopes.filter((scope) => {
    const limit = limitOf(scope);
    return limit ? limit === purpose : scope.origin === "peer" && !limited.has(scope.task);
  });
}

/** A fact the inbound gate admitted, with its labels (shared with the outbound gate). */
export interface AdmittedFact {
  /** Local correlation with a host's final receipt, when supplied by the incoming binding. */
  readonly admittingDelivery?: { readonly receipt: string; readonly task: string };
  /** The unmodified source statement and its proof, beside a locally mapped fact. */
  readonly original?: {
    readonly id: string;
    readonly digest: string;
    readonly statement: import("../core/types.js").JsonObject;
    readonly evidence: import("../core/types.js").EvidenceItem;
  };
  readonly supersededBy?: string;
  /** Gate-local revision and delivery selected by the precedence check. */
  readonly supersedingRevision?: { readonly digest: string; readonly receipt?: string };
  readonly disputedWith?: readonly string[];
  readonly id: string;
  readonly label: string;
  readonly claimType: string;
  readonly source: string;
  /** Version of the admission provenance (source and supporting authorities). */
  readonly provenanceVersion?: number;
  readonly authorities?: readonly Iri[];
  readonly digest?: string;
  /** Exact compact statement admitted by the gate, when this fact was admitted directly. */
  readonly compactProofDigest?: string;
  /** The issuer question and path that verified this exact revision under trust roots. */
  readonly issuerAnswer?: import("../trust/roots/inbound.js").IssuerAnswer;
  /** Later evidence ended the path. Keep the original answer for inspection. */
  readonly issuerPathEnded?: true;
  readonly issuerPathEnd?: "method-changed" | "route-changed";
  /** The admitted statement survives removal of its enclosing message. */
  readonly compactProof?: string;
  readonly subject?: string;
  readonly method?: string;
  readonly asOf?: string;
  readonly terms?: ItemTerms;
  readonly identifiers?: readonly string[];
  readonly admittedPurpose?: string;
  /** First admission of these bytes, the origin of elapsed limits. */
  readonly admittedAt?: string;
  /**
   * Admission scopes needed to recheck a relayed content statement (UNS-1). `task` and
   * `sourceSubject` without `scopes` is the single-scope shape saved before scopes were kept;
   * read it with `contentScopesOf`.
   */
  readonly contentAdmission?: {
    readonly scopes?: readonly ContentAdmissionScope[];
    /** Each scope a peer's delivery added says so. Absent in state saved before that was kept. */
    readonly origins?: true;
    readonly task?: Iri;
    readonly sourceSubject?: Iri;
  };
  readonly dataUseGrant?: import("@jeswr/solid-odrl").OdrlPolicy;
  readonly statement?: import("../core/types.js").JsonObject;
}

export interface AuthorityRefusal {
  readonly detail: string;
  readonly block?: Resolution;
}

export const MISSING_FACT_PROVENANCE = "Retained evidence authority provenance is missing.";

export function recheckRetainedAuthorities(
  resolver: TrustResolver | undefined,
  authorities: readonly Iri[] | undefined,
  at: string,
): AuthorityRefusal | undefined {
  if (authorities === undefined) return { detail: MISSING_FACT_PROVENANCE };
  if (!resolver)
    return { detail: "The current own-list policy is unavailable for the retained authorities." };
  const block = resolver.resolveAuthorityBlock(
    authorities,
    at,
    (party) => `May the agent still rely on ${party} for this retained evidence?`,
  );
  if (block) return { detail: block.path[0]?.says ?? block.answer, block };
}

const FACT_PROVENANCE_VERSION = 1;

export function factProvenance(
  source: Iri,
  authorities: Iterable<Iri>,
): Required<Pick<AdmittedFact, "source" | "authorities" | "provenanceVersion">> {
  return {
    source,
    authorities: [...new Set(authorities)].filter((party) => party !== source),
    provenanceVersion: FACT_PROVENANCE_VERSION,
  };
}

export function factAuthorities(
  fact: Pick<AdmittedFact, "source" | "authorities" | "provenanceVersion">,
): Iri[] | undefined {
  if (fact.provenanceVersion !== FACT_PROVENANCE_VERSION || !Array.isArray(fact.authorities))
    return undefined;
  return [fact.source, ...fact.authorities];
}

/** A request for replacement evidence, built only from the receiver's profile. */
export function claimRequest(
  ctx: GateContext,
  claimType: string,
  sources = ctx.claimSources?.[claimType],
  display: "identifier" | "label" = "identifier",
): string {
  const rule = ctx.reliance?.rules.find((r) =>
    r.claimType.endsWith(".*")
      ? claimType.startsWith(r.claimType.slice(0, -1))
      : r.claimType === claimType,
  );
  const label = display === "label" ? words(claimType, ctx.name).replace(/\./g, " ") : claimType;
  return `Required claim: ${label}. Accepted sources: ${(sources ?? []).join(", ") || "a source accepted by the trust profile"}. Accepted methods: ${rule?.methods.join(", ") || "a method accepted by the reliance profile"}.`;
}

export const CURABLE_CLAIM_FAILURES = CANDIDATE_REASONS;

/** Core context or gate-only precedence history, retained across restarts. */
export interface ContextItem extends AdmittedFact {
  readonly kind: "statement" | "memory" | "message" | "reading" | "content" | "precedence-hold";
  readonly accepted?: boolean;
  readonly digest: string;
  /**
   * On a message: the party its proof established as the sender, kept only when the message
   * carried no terms of its own. A prose answer may tell that party what it said (UNS-9).
   */
  readonly answerableTo?: string;
  /** A describe hook saw this held revision, so its terms apply to outbound context. */
  readonly exposedToCore?: boolean;
  /** Admission sequence, independent of where a revision first appears in the context. */
  readonly admissionOrder?: number;
}

/** Gate-held evidence for a person to inspect; never a fact or a core context item. */
export interface RelianceHold {
  readonly task: string;
  readonly statement: import("../core/types.js").JsonObject;
  readonly digest: string;
  readonly reason: string;
}

export class GateMemory {
  readonly facts = new Map<string, AdmittedFact>();
  receivingReceipt?: string;
  private admissionOrder = 0;
  constructor(
    readonly contexts: Record<string, ContextItem[]> = {},
    readonly identifiers: Record<string, string[]> = {},
    readonly refusals: Record<string, string> = {},
    readonly relianceHolds: Record<string, RelianceHold> = {},
    readonly relianceBindings: Record<string, string> = {},
    readonly precedenceHolds: Record<string, AdmittedFact> = {},
    readonly descriptionAddresses: ReadonlySet<string> = new Set(),
  ) {}
  /** A copy to evaluate against: what is written to it is never held for the agent. */
  copy(): GateMemory {
    const copied = new GateMemory(
      Object.fromEntries(Object.entries(this.contexts).map(([task, items]) => [task, [...items]])),
      { ...this.identifiers },
      { ...this.refusals },
      { ...this.relianceHolds },
      { ...this.relianceBindings },
      { ...this.precedenceHolds },
      this.descriptionAddresses,
    );
    for (const [id, fact] of this.facts) copied.facts.set(id, fact);
    copied.receivingReceipt = this.receivingReceipt;
    copied.admissionOrder = this.admissionOrder;
    return copied;
  }
  /** Publish a successful evaluation into the maps shared with the runtime snapshot. */
  commit(staged: GateMemory): void {
    for (const key of [
      "contexts",
      "identifiers",
      "refusals",
      "relianceHolds",
      "relianceBindings",
      "precedenceHolds",
    ] as const) {
      const target = this[key];
      for (const id of Object.keys(target)) if (!Object.hasOwn(staged[key], id)) delete target[id];
      Object.assign(target, staged[key]);
    }
    this.facts.clear();
    for (const [id, fact] of staged.facts) this.facts.set(id, fact);
    this.admissionOrder = staged.admissionOrder;
  }
  restoreFacts(): void {
    const revisions = new Map<string, ContextItem>();
    for (const item of Object.values(this.contexts).flat()) {
      const { id, kind, accepted, admissionOrder } = item;
      this.admissionOrder = Math.max(this.admissionOrder, admissionOrder ?? 0);
      const statement = kind === "statement" && accepted !== false;
      const held =
        (kind === "statement" || kind === "precedence-hold") &&
        admissionOrder !== undefined &&
        item.statement &&
        (item.supersededBy || item.disputedWith?.length);
      if (!statement && !held && !(kind === "reading" && accepted === true)) continue;
      // A revision saved before admissions were numbered is older than any numbered one.
      if ((revisions.get(id)?.admissionOrder ?? 0) > (admissionOrder ?? 0)) continue;
      // Preserve the first position of each ID for precedence ties, even across task contexts.
      revisions.set(id, item);
    }
    for (const { admissionOrder: _order, kind, accepted, ...fact } of revisions.values()) {
      if (accepted !== false && kind !== "precedence-hold") this.facts.set(fact.id, fact);
    }
  }
  holdForPrecedence(
    fact: AdmittedFact,
    decision: Pick<AdmittedFact, "supersededBy" | "supersedingRevision" | "disputedWith">,
    task: string,
  ): void {
    const { id, digest, admittingDelivery, admittedPurpose } = fact;
    this.facts.delete(id);
    const held = { ...fact, ...decision };
    this.precedenceHolds[id] = held;
    const holdTask = admittingDelivery?.task ?? task;
    let retained = false;
    // A receipt-free delivery can repeat an old digest before it gets a new context entry.
    const order = admittingDelivery ? undefined : ++this.admissionOrder;
    for (const [scope, items] of Object.entries(this.contexts)) {
      this.contexts[scope] = items.map((item) => {
        if (
          (item.kind !== "statement" &&
            item.kind !== "reading" &&
            item.kind !== "precedence-hold") ||
          !item.statement ||
          item.id !== id ||
          item.digest !== digest ||
          item.admittingDelivery?.receipt !== admittingDelivery?.receipt ||
          item.admittedPurpose !== admittedPurpose
        )
          return item;
        retained ||= admittingDelivery === undefined || scope === holdTask;
        return {
          ...item,
          ...decision,
          accepted: false,
          ...(order !== undefined && { admissionOrder: order }),
        };
      });
    }
    // A delivery can lose precedence before the core's ordinary context entry is made.
    if (!retained && digest !== undefined) {
      this.contexts[holdTask] ??= [];
      this.contexts[holdTask].push({
        ...held,
        digest,
        kind: "precedence-hold",
        accepted: false,
        admissionOrder: order ?? ++this.admissionOrder,
      });
    }
  }
  resumePrecedence(fact: AdmittedFact): void {
    const {
      supersededBy: _supersededBy,
      supersedingRevision: _supersedingRevision,
      disputedWith: _disputedWith,
      ...active
    } = fact;
    this.facts.set(fact.id, active);
    delete this.precedenceHolds[fact.id];
    delete this.refusals[`statement:${fact.id}`];
    for (const [scope, items] of Object.entries(this.contexts)) {
      this.contexts[scope] = items.map((item) => {
        if (
          item.accepted !== false ||
          (!item.supersededBy && !item.disputedWith?.length) ||
          item.id !== fact.id ||
          item.digest !== fact.digest ||
          item.admittingDelivery?.receipt !== fact.admittingDelivery?.receipt ||
          item.admittedPurpose !== fact.admittedPurpose
        )
          return item;
        const { supersededBy, supersedingRevision, disputedWith, ...rest } = item;
        return {
          ...rest,
          kind: item.kind === "precedence-hold" ? "statement" : item.kind,
          accepted: true,
        };
      });
    }
  }

  rememberIdentifiers(scope: string, value: unknown): void {
    this.identifiers[scope] = [
      ...new Set([...(this.identifiers[scope] ?? []), ...identifiersIn(value)]),
    ].filter((id) => !this.descriptionAddresses.has(id));
  }
  knownIdentifiers(task: string, conversation: string, profile: unknown): Set<string> {
    const known = new Set([
      ...(this.identifiers["*"] ?? []),
      ...(this.identifiers[task] ?? []),
      ...(this.identifiers[conversation] ?? []),
      ...identifiersIn(profile),
      ...this.context(task).flatMap(({ authorities: _authorities, ...item }) =>
        identifiersIn(item),
      ),
    ]);
    for (const address of this.descriptionAddresses) known.delete(address);
    return known;
  }
  context(task: string): readonly ContextItem[] {
    return this.history(task).filter(
      (item) =>
        item.kind !== "precedence-hold" || (item.exposedToCore === true && item.accepted !== true),
    );
  }
  history(task: string): readonly ContextItem[] {
    return [...(this.contexts["*"] ?? []), ...(this.contexts[task] ?? [])];
  }
  enter(task: string, item: ContextItem): void {
    this.contexts[task] ??= [];
    const items = this.contexts[task];
    const receipt = item.admittingDelivery?.receipt;
    // Identical statement bytes can arrive in deliveries with different final verdicts.
    const index = items.findIndex(
      (prior) =>
        prior.id === item.id &&
        prior.digest === item.digest &&
        (receipt === undefined || prior.admittingDelivery?.receipt === receipt),
    );
    if (item.accepted === true && (item.kind === "statement" || item.kind === "reading"))
      item = { ...item, admissionOrder: ++this.admissionOrder };
    if (index < 0) items.push(item);
    else if (item.accepted === true) items[index] = item;
  }
}

export interface GateContext {
  /** Local selection of the next inbound check list, pending versioned configuration support. */
  readonly conversationCheck?: boolean;

  /** Opt in to check-time trust roots for this gate. */
  readonly trustRoots?: import("../trust/roots/inbound.js").InboundRoots;
  /** Current verified mandate for a peer, supplied by its authority resolver. */
  readonly representationMandate?: (
    party: string,
    actor: string,
    mandate: string | undefined,
  ) =>
    | {
        readonly id: string;
        readonly version: number;
        readonly validFrom: string;
        readonly validUntil: string;
      }
    | undefined;

  readonly accessPod?: import("../standins/pod-access.js").EvidencePod;
  readonly referenceResource?: (resource: string) => string;
  readonly translateAccess?: (
    rule: import("../mechanisms/access-translation.js").TranslatedRule,
  ) => import("../mechanisms/access-translation.js").TranslatedRule;
  readonly originHosted?: import("../suites/authenticity-origin.js").OriginHostedVerifier;
  readonly selectiveAnnual?: boolean;
  readonly reputation?: import("../suites/trust-reputation.js").ReputationResolver;
  readonly supplementaryEvidence?: readonly import("../core/types.js").EvidenceItem[];
  readonly federation?: import("../suites/trust-federation.js").PresentedFederationResolver;
  readonly trustedIndex?: import("../suites/trust-index.js").IndexPolicy;
  readonly agreementCredential?: import("../wire/agreement-credential.js").AgreementCredentialProtocol;
  readonly usageModel?: import("../mechanisms/usage-model.js").UsageModel;
  readonly negotiatedMeaning?: {
    readonly operation: string;
    readonly term: string;
    readonly platform: Iri;
    readonly approved: (
      exchange: string,
      principal: string | undefined,
      peer: string | undefined,
      at: string,
    ) => boolean;
  };
  readonly qualityCertificate?: {
    readonly policy: import("../suites/reliance-certificate.js").QualityCertificatePolicy;
    readonly reference: string;
    readonly resolver: import("../mechanisms/organizations.js").DocumentResolver;
  };
  readonly statedConfidence?: import("../suites/reliance-confidence.js").StatedConfidenceSettings;
  readonly incomeCorroboration?: import("../suites/reliance-corroboration.js").CorroborationSettings;
  readonly registryMeaning?: {
    readonly settings: import("../suites/meaning-registry.js").RegistryMeaning;
    readonly resolver: import("../mechanisms/organizations.js").DocumentResolver;
  };
  readonly agentRegistry?: {
    readonly check: (
      actor: string,
      principal: string,
      kid: string,
      operation: string,
      recheck?: boolean,
    ) => Promise<
      | "representation-invalid"
      | "representation-out-of-scope"
      | "mandate-withdrawn"
      | "lookup-failed"
      | undefined
    >;
  };
  readonly authorizationGrant?: {
    readonly outbound?: () => string | undefined;
    readonly load?: (
      jws: string,
    ) => ReturnType<typeof import("../mechanisms/mandate.js").loadMandate>;
    readonly onGrantRecorded?: (loaded: LoadedMandate, entry: LedgerEntry) => void;
    readonly check: (
      jws: string | undefined,
      actor: string,
      party: string,
      kid: string,
      operation: string,
      recheck?: boolean,
    ) => Promise<import("../mechanisms/mandate-status.js").MandateStatusFailure | undefined>;
  };
  readonly mandateCredential?: {
    readonly outbound: () => string | undefined;
    readonly check: (
      mandate: string | undefined,
      actor: string,
      party: string,
      kid: string,
      recheck?: boolean,
    ) => Promise<import("../mechanisms/mandate-status.js").MandateStatusFailure | undefined>;
  };
  /**
   * `mandate-signed` 0.2: signed status answers, fetched from the place each mandate names
   * for every propose, accept, invoke and deliver message and every action the own gate
   * authorises. Absent, version 0.1 applies: no status is asked for, and a mandate that names a
   * place or a status key is refused as unknown. The resolver's own duties are on the type.
   */
  readonly mandateStatusAnswers?: import("../mechanisms/mandate-status-answer.js").MandateStatusOptions;
  readonly webId?: {
    readonly configuration?: string;
    readonly resolve: (jws: string) => Promise<
      | {
          readonly ok: true;
          readonly key: import("../mechanisms/trust.js").PinnedKey;
          /** The signed answers this key rests on. */
          readonly backing?: readonly AnswerInUse[];
          /** Every signed answer the directory verified for this. It may end earlier keys. */
          readonly answers?: readonly SignedAnswer[];
          /**
           * Up to where the directory may have forgotten signed answers. Replies to a key that
           * rests on one of those stop, as the directory no longer uses it from memory either.
           */
          readonly forgotten?: Cutoff;
        }
      | {
          readonly ok: false;
          readonly reason:
            | "sender-key-mismatch"
            | "lookup-failed"
            | "unknown-key"
            | "expired"
            | "source-not-authoritative"
            | "status-withdrawn"
            /** The answer it got does not verify (TA-9). */
            | "evidence-invalid";
          /**
           * The directory positively withdraws this key: a signed suspension, withdrawal or
           * revocation, or the principal's own block. Never set for a missing entry or a lookup
           * that failed. Replies already bound to the key then stop.
           */
          readonly revoked?: true;
          /**
           * Every signed answer the directory verified before it refused. Replies to a key that
           * rests on one that these end stop, whoever sent the message that caused the lookup:
           * the issuer's signature is the evidence.
           */
          readonly answers?: readonly SignedAnswer[];
          /** As for a key it gives: the memory may have changed since the last lookup. */
          readonly forgotten?: Cutoff;
        }
      | undefined
    >;
    /**
     * The same check on the document path: a declared configuration and kid, and what the
     * unverified document says about its sender. All of them are hints.
     */
    readonly resolveDeclared?: (
      configuration: string,
      kid: string,
      declared?: import("../wire/message-packet.js").DeclaredRouting,
    ) => ReturnType<NonNullable<GateContext["webId"]>["resolve"]>;
    readonly recipient: (
      actor: string | undefined,
      configuration: string,
    ) => Promise<string | undefined>;
  };
  /** Host-installed independent record store. Only the evidence gate decides release. */
  readonly recordMirror?: {
    readonly flush: (check?: () => void) => Promise<boolean>;
    /** Bring the store back, or wait for it. One more write is then tried. */
    readonly recover?: () => Promise<void>;
    /** How long an action may wait for that (CORE-OUT-9a). Without a bound there is no wait. */
    readonly maxWaitMs?: number;
  };
  readonly proofCache?: import("../derive/cache.js").ProofCache;
  readonly generateProofs?: boolean;
  readonly proofCredentials?: readonly {
    credential: import("../core/types.js").JsonObject;
    statement: string;
    digest: string;
  }[];
  readonly proofSystems?: ReadonlyMap<string, import("../derive/verifiers.js").ProofSystem>;
  readonly jointProtocols?: ReadonlyMap<string, import("../derive/verifiers.js").JointProtocol>;
  readonly acceptedProofs?: readonly {
    rule: string;
    method: string;
    assurance: "proved" | "attested";
    binds: readonly import("../derive/verifiers.js").ProofBinds[];
    purposes: readonly string[];
  }[];
  readonly jointOpeningFailure?: (sender: string, message: unknown) => string | undefined;
  readonly acceptedJoint?: readonly {
    rule: string;
    method: string;
    minimumContributors: number;
    item: string;
    /**
     * The kinds of the holder's own statements that give this item's count and sum (DA-8).
     * Without it the generic `joint.count` and `joint.sum` are read, which name no item.
     */
    inputKinds?: { readonly count: string; readonly sum: string };
    receivers?: readonly string[];
    completeness?: string;
    purposes: readonly string[];
  }[];
  readonly proofIssuerKeys?: readonly {
    issuer: string;
    key: import("../core/types.js").JsonObject;
    claimTypes: readonly string[];
  }[];
  readonly proofStatusPolicy?: import("../core/types.js").JsonObject;
  /** Verifier-owned pins and coverage of independently agreed credential datasets. */
  readonly queryProofPolicies?: readonly {
    rule: string;
    subject: string;
    policy: import("../core/types.js").JsonObject;
    coverage: NonNullable<GateContext["proofIssuerKeys"]>;
  }[];
  readonly proofDatasets?: readonly {
    format: "engine-credential-digests/1";
    rule: string;
    credentialDigests: readonly string[];
    commitment: string;
  }[];
  /** Runtime-owned durable requests, never populated from received evidence. */
  readonly derivedRequests?: Record<string, import("../derive/verifiers.js").StoredDerivedRequest>;
  readonly fixedJointSessions?: Record<string, import("../derive/verifiers.js").FixedJointSession>;
  readonly saveDerivationState?: () => void;
  readonly attestedDerivers?: readonly {
    readonly deriver: string;
    readonly rule: string;
    readonly purposes: readonly string[];
  }[];
  readonly codeMappings?: {
    readonly policy: import("../mechanisms/code-mapping.js").MappingPolicy;
    readonly resolver: import("../mechanisms/organizations.js").DocumentResolver;
  };
  readonly email?: {
    readonly pins: readonly string[];
    readonly from: string;
    readonly structuredReply: string;
    /** Brief 31 §2.5: the claim kind whose admission marks a mailbox structured only. */
    readonly structuredOnly?: string;
  };
  readonly sink?: TraceSink;
  readonly configuration?: Configuration;
  /** Hard cap on memory evictions in one replay window, strictly below maxSeenMessages. */
  readonly maxConfigurationEvictionsPerReplayWindow?: number;
  /** Number of evictions in one replay window that triggers a ledger alert. */
  readonly configurationEvictionAlertThreshold?: number;
  /**
   * Configurations for exchanges not under the main one, by pilot configuration id: lookups
   * against public services use the public read configuration (model configurationNote).
   */
  readonly configurations?: Readonly<Record<string, Configuration>>;
  /** Set by the runtime: the pilot configuration of the exchange being checked now. */
  readonly carriage?: () => string | undefined;
  readonly name?: Namer;
  /** Required to rely on a single-use register or a deliberation platform's approval. */
  readonly resolver?: TrustResolver;
  readonly principalLimits?: PrincipalLimits;
  /** Display label for an operation id ("a mortgage application"). */
  readonly taskLabel?: (operation: Iri) => string;
  /** Plain name for a statement ("Harbour Bank's balance at 31 October 2026"). */
  readonly claimLabel?: (statement: Readonly<Record<string, unknown>>) => string;
  readonly reliance?: RelianceProfile;
  readonly claimSources?: Readonly<Record<string, readonly Iri[]>>;
  /** Brief 32: claim kinds an outgoing statement may carry only with the record's support. */
  readonly recordBackedClaims?: readonly string[];
  /** Shared across conversations only when the hosting application declares one task. */
  readonly taskId?: Iri;
  readonly vocabulary?: ContentVocabulary;
  readonly identifiers?: readonly string[];
  /** The claims necessary for each declared purpose. Unknown purposes never pass. */
  readonly purposes?: Readonly<Record<Iri, readonly string[]>>;
  readonly freeTextApproval?: boolean;
  readonly sourceAliases?: Readonly<Record<string, string>>;
  readonly rules?: readonly import("../derive/rules.js").DerivationRule[];
  readonly personDecisions?: readonly {
    readonly action: string;
  }[];
  readonly requester?: string;
  readonly singleUse?: {
    readonly actions: readonly {
      action: string;
      register: string;
      item: string;
      operation: "redeem" | "release";
      maxAgeSeconds: number;
      parametersDigest?: string;
    }[];
    readonly registers: Readonly<
      Record<string, import("../mechanisms/single-use.js").SingleUseRegister>
    >;
    readonly evidence: readonly string[];
    readonly acceptances: readonly string[];
  };
  readonly agreementDeadlineSeconds?: number;
  readonly referenceAction?: string;
  readonly authorityChains?: {
    readonly policy: import("../mechanisms/authority-chain.js").ChainPolicy;
    readonly resolver: import("../mechanisms/organizations.js").DocumentResolver;
  };
  readonly organizations?: {
    readonly policy: import("../mechanisms/organizations.js").OrganizationPolicy;
    readonly resolver: import("../mechanisms/organizations.js").DocumentResolver;
  };
  readonly notificationRecipients?: Readonly<
    Record<string, { readonly actor: string; readonly party: string }>
  >;
  readonly readings?: readonly {
    readonly claimType: string;
    readonly type: "code" | "number" | "date" | "term";
    readonly values?: readonly (string | number | boolean)[];
  }[];
  readonly personMayRelyOn?: readonly string[];
  readonly termsAcceptance?: { readonly purposes: readonly string[] };
  /** Action names declare outbound requirements; operation IRIs declare inbound requirements. */
  readonly actionClaims?: readonly {
    readonly action: string;
    readonly claims: readonly string[];
  }[];
  readonly trust?: {
    readonly levels: readonly ("own-list" | "register")[];
    readonly onUnknown: "ask-principal";
  };
  readonly pins?: readonly {
    readonly kid: string;
    readonly party: string;
    readonly purpose: string;
    readonly expiresAt: string;
  }[];
  readonly assessments?: readonly {
    readonly id: string;
    readonly rule: string;
    readonly purpose: string;
    readonly keep: readonly "output"[];
    readonly discardInputsAfter: "evaluation";
  }[];
  /** What the agent tells its principal when a claim is admitted, if anything. */
  readonly tellPrincipal?: (statement: Readonly<Record<string, unknown>>) => string | undefined;
}

/** A configured suite is unavailable without the host adapter that actually enforces it. */
export function alternativeInstalled(ctx: GateContext, id: string): boolean {
  if (id === alternativeWireId("commitments-agreement-credential"))
    return !!ctx.agreementCredential;
  if (id === alternativeWireId("usage-control-odrl-model-tighten")) return !!ctx.usageModel;
  // Brief 31 §2.1: advertised only by an agent whose gate holds undecided own-statement uses.
  if (id === alternativeWireId("usage-control-human-approval"))
    return ctx.configuration?.layers["usage-control"] === "human-approval";
  // Brief 31 §2.2: only the configured agents, not every public-read client.
  if (id === alternativeWireId("identity-anonymous"))
    return ctx.configuration?.id === "identity-anonymous";
  if (id === alternativeWireId("accountability-regulator-claim"))
    return ctx.configuration?.id === "accountability-regulator-claim";
  if (id === alternativeWireId("identity-email-endpoint"))
    return ctx.configuration?.id === "identity-email-endpoint";
  if (id === alternativeWireId("accountability-vendor-fault"))
    return ctx.configuration?.id === "accountability-vendor-fault";
  // Brief 31 §2.5: advertised only by the agents of the plain-language-upgrade configuration.
  if (id === alternativeWireId("meaning-plain-language-upgrade"))
    return ctx.configuration?.id === "meaning-plain-language-upgrade";
  // Brief 31 §2.9: advertised only by the agents of the reputation-post configuration.
  if (id === alternativeWireId("accountability-reputation-post"))
    return ctx.configuration?.id === "accountability-reputation-post";
  if (
    id === alternativeWireId("data-access-by-reference-solid") ||
    id === alternativeWireId("usage-control-solid-access-control")
  )
    return ctx.configuration?.pilotConfiguration === id && !!ctx.accessPod;
  if (id === alternativeWireId("identity-did")) return ctx.webId?.configuration === id;
  if (id === alternativeWireId("authority-mandate-credential")) return !!ctx.mandateCredential;
  if (id === alternativeWireId("authority-authorization-server")) return !!ctx.authorizationGrant;
  if (id === alternativeWireId("authority-agent-registry")) return !!ctx.agentRegistry;
  // One that the host registered under an id of its own needs what each of its suites needs, in
  // the version that it names.
  const own = configurationById(id) ? undefined : localConfiguration(id, ctx);
  return Object.entries(own?.layers ?? {}).every(([layer, suite]) => {
    const version = profileVersion(own, layer as LayerId);
    const answers = layer === "authority" && suite === "mandate-signed" && version === "0.2";
    if (answers ? !ctx.mandateStatusAnswers : !implementsVersion(layer, suite, version))
      return false;
    const listed = alternativeWireId(`${layer}-${suite}`);
    return !configurationById(listed) || alternativeInstalled(ctx, listed);
  });
}

/** The shape of a specification clause identifier, such as CORE-IN-1 or CM-6. */
export const SPEC_CLAUSE = /^(?:[A-Z]+-)+\d+[a-z]?$/;

/** The core clause each check applies (01-core). */
export const CHECK_CLAUSE: Readonly<Record<Check, string>> = {
  P1: "CM-10",
  P2: "CM-11",
  P3: "CM-11",
  P4: "CM-11",
  P5: "CM-12",
  P6: "CM-12",
  P7: "CM-13",
  P8: "CM-14",
  receipt: "CM-15",
  integrity: "CORE-IN-1",
  conversation: "CORE-C-1c",
  source: "CORE-IN-4",
  authority: "CORE-IN-7",
  terms: "CORE-IN-10",
  fitness: "CORE-IN-13",
  mandate: "CORE-OUT-2",
  recipient: "CORE-OUT-3",
  disclosure: "CORE-OUT-4",
  "data-terms": "CORE-OUT-5",
  "limits-approval": "CORE-OUT-7",
  evidence: "CORE-OUT-9",
};

/** The layers each check reads, for trace references into the configuration. */
export const CHECK_LAYERS: Readonly<Record<Check, readonly LayerId[]>> = {
  P1: ["commitments"],
  P2: ["commitments", "settlement"],
  P3: ["commitments", "settlement"],
  P4: ["trust", "settlement"],
  P5: ["authority"],
  P6: ["authority", "commitments"],
  P7: ["commitments", "settlement"],
  P8: ["settlement"],
  receipt: ["settlement", "accountability"],
  integrity: ["authenticity", "identity"],
  conversation: ["commitments"],
  source: ["trust", "authenticity"],
  authority: ["authority"],
  terms: ["usage-control", "commitments"],
  fitness: ["reliance"],
  mandate: ["authority", "usage-control"],
  recipient: ["trust", "identity"],
  disclosure: ["data-access"],
  "data-terms": ["usage-control"],
  "limits-approval": ["authority"],
  evidence: ["authenticity", "accountability"],
};

export function activeConfiguration(
  ctx: GateContext | undefined,
  wireId = ctx?.carriage?.(),
): Configuration | undefined {
  return (wireId && ctx?.configurations?.[wireId]) || ctx?.configuration;
}

export function refsFor(
  ctx: GateContext,
  layers: readonly LayerId[],
  clause?: string,
): { refs?: readonly TraceRef[] } {
  const c = activeConfiguration(ctx);
  return c
    ? {
        refs: layers.map((layer) => ({
          layer,
          suite: c.layers[layer],
          ...(clause ? { clause } : {}),
        })),
      }
    : {};
}

/** Refs for a check event, preferring the deciding specification clause when it is known. */
export function checkRefs(
  ctx: GateContext,
  check: Check,
  ruleId?: string,
): { refs?: readonly TraceRef[] } {
  const clause = ruleId && SPEC_CLAUSE.test(ruleId) ? ruleId : CHECK_CLAUSE[check];
  return refsFor(ctx, CHECK_LAYERS[check], clause);
}

export function defaultName(iri: string | undefined): string {
  return iri === undefined ? "(none)" : (vocabularyLabel(iri) ?? "the unlabelled resource");
}

export function resolutionTrace(
  r: Resolution,
  gate: Pick<GateContext, "sink" | "resolver">,
  ruleId?: string,
): Pick<TraceEventInput, "resolution" | "linkedInputs"> {
  const basis = gate.sink?.linked ? gate.resolver?.traceBasis(r) : undefined;
  return {
    resolution: { question: r.question, path: r.path.map((p) => ({ ...p })), answer: r.answer },
    ...(basis
      ? {
          linkedInputs: trustLinks(
            basis.entry,
            basis.owner,
            ruleId === r.rule?.id && ruleId !== undefined,
          ),
        }
      : {}),
  };
}

const short = (iri: string) => iri.split(/[#/]/).filter(Boolean).pop() ?? iri;

function words(id: string, name?: Namer): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(id))
    return vocabularyLabel(id) ?? name?.(id) ?? "the unlabelled resource";
  return short(id)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .toLowerCase();
}

/** Plain-English text for one ODRL rule of a mandate. */
export function ruleText(
  rule: MandateRule,
  opts: { owner: string; name: Namer; withApproval: boolean },
): string {
  const purposes: string[] = [];
  const recipients: string[] = [];
  for (const c of rule.constraints ?? []) {
    const values = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
    if (c.leftOperand === "purpose")
      purposes.push(...values.map((v) => words(String(v), opts.name)));
    if (c.leftOperand === "recipient") recipients.push(...values.map((v) => opts.name(String(v))));
  }
  const verb = rule.type === "prohibition" ? "never lets the agent" : "lets the agent";
  const approvals = rule.approvals;
  const namedApproval = approvals?.people?.length
    ? `, after ${approvals.count} ${approvals.count === 1 ? "approval" : "approvals"} from ${[
        ...(approvals.roles ?? []),
        ...approvals.people.map(opts.name),
      ].join(", ")}`
    : undefined;
  return [
    `${opts.owner}'s mandate ${verb} ${rule.action} ${words(rule.target ?? "anything", opts.name)}`,
    purposes.length > 0 ? ` for ${purposes.join(" or ")}` : "",
    recipients.length > 0 ? ` with ${recipients.join(" or ")}` : "",
    rule.type === "prohibition"
      ? ""
      : (namedApproval ?? (opts.withApproval ? `, after ${opts.owner} approves` : ", on its own")),
    ".",
  ].join("");
}

export { words as idWords };
