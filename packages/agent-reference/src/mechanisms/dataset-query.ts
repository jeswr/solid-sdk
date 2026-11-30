// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
/** A source answers an approved closed rule. The reader never receives dataset rows. */

import { z } from "zod";
import { digestBytes, digestOf } from "../core/canonical.js";
import { id, instantAtOrBefore, instantBefore, iso } from "../core/schema.js";
import { type Json, type JsonObject, REASON_CODES, type ReasonCode } from "../core/types.js";
import {
  contributesRuleInput,
  currentRuleInput,
  evaluateRule,
  ruleInputs,
  ruleSchema,
  validateRules,
} from "../derive/rules.js";
import { type ContextItem, GateMemory, type ItemTerms } from "../gates/common.js";
import { acceptsOfferedTerms, unsupportedTerms } from "../gates/quality.js";
import { randomUUID } from "../platform/index.js";
import type { RuntimeState, StateStore } from "../store/state.js";
import type { TraceEventInput } from "../trace/types.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { peekHeader, type SigningKey } from "./jws.js";
import { type ServiceContext, ServiceGate } from "./service-gate.js";
import { signStatement, TYP } from "./statements.js";

export const subjectQueryProtocolSchema = z.strictObject({
  rules: z.array(ruleSchema).min(1),
  rule: id,
});
export const protocolSchema = subjectQueryProtocolSchema.extend({
  cohort: z.strictObject({
    field: z.string(),
    equals: z.union([z.string(), z.number(), z.boolean()]),
  }),
});
export const queryGrantSchema = z.strictObject({
  type: z.literal("QueryGrant"),
  id,
  issuer: id,
  dataset: id,
  reader: z.strictObject({ actor: id, party: id }),
  purpose: id,
  protocol: z.array(protocolSchema).min(1),
  minimumPeople: z.number().int().min(2),
  relatedQueryCap: z.number().int().positive(),
  validUntil: iso,
});
const constraint = z.strictObject({
  leftOperand: z.string(),
  operator: z.string(),
  rightOperand: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]),
});
const policyRule = z.strictObject({
  id: id.optional(),
  action: z.string(),
  target: id.optional(),
  constraints: z.array(constraint).optional(),
});
const permission = policyRule.extend({
  type: z.literal("permission").optional(),
  assigner: id.optional(),
  assignee: id.optional(),
});
const consentTermsSchema = z.strictObject({
  policy: z.strictObject({
    id,
    type: z.enum(["Set", "Agreement", "Offer"]).optional(),
    assigner: id.optional(),
    assignee: id.optional(),
    conflict: z.literal("prohibit").optional(),
    permissions: z.array(permission).optional(),
    prohibitions: z
      .array(permission.extend({ type: z.literal("prohibition").optional() }))
      .optional(),
    obligations: z.array(policyRule.extend({ type: z.literal("duty").optional() })).optional(),
  }),
});
export const subjectQueryConsentSchema = z.strictObject({
  type: z.literal("SubjectQueryConsent"),
  id,
  subject: id,
  holder: id,
  reader: z.strictObject({ party: id }),
  purpose: id,
  rules: z.array(z.string().regex(/^sha-256:[a-f0-9]{64}$/)).min(1),
  terms: consentTermsSchema,
  maxAnswers: z.number().int().positive(),
  validUntil: iso,
});
export const subjectQueryGrantSchema = queryGrantSchema.omit({ minimumPeople: true }).extend({
  type: z.literal("SubjectQueryGrant"),
  subject: id,
  consent: z.string(),
  protocol: z.array(subjectQueryProtocolSchema).min(1),
});
type QueryGrant = z.infer<typeof queryGrantSchema>;
export type SubjectQueryGrant = z.infer<typeof subjectQueryGrantSchema>;
export type SubjectQueryConsent = z.infer<typeof subjectQueryConsentSchema>;
type Protocol = z.infer<typeof subjectQueryProtocolSchema>;
const subjectRefusal = { ok: false, reason: "rule-not-accepted" } as const;
const legacyGrantsKey = "subject-query-grants";
const maxPopulationReleases = 256;
export const MAX_QUERY_CO_CONSENTS = 16;
export const DATASET_QUERY_OPERATION = "urn:op:dataset-query";
export const DATASET_QUERY_TYP = "awp-dataset-query+jws";
const consentKey = (digest: string) => `query-consent-payload:${digest}`;

export const datasetRequestSchema = z.strictObject({
  type: z.literal("DatasetQuery"),
  id,
  actor: id,
  party: id,
  representation: z.string(),
  at: iso,
  grant: z.string(),
  purpose: id,
  subject: id.optional(),
  coConsents: z.array(z.string()).max(MAX_QUERY_CO_CONSENTS).optional(),
  protocol: z.json(),
});
export const datasetRowSchema = z.strictObject({
  person: id,
  labels: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  claims: z.array(z.record(z.string(), z.json())).min(1),
});
type DatasetRequest = z.infer<typeof datasetRequestSchema>;
export type DatasetRow = z.infer<typeof datasetRowSchema>;
interface QueryState {
  grantDigest: string;
  count: number;
  sequence?: number;
  requests: Record<string, string>;
  nonce: string;
}
interface QueryReservation {
  nonce: string;
  sequence: number;
}
interface PopulationRelease {
  minimumPeople: number;
  contributors: string[][];
}
type ReleaseCandidate = { subject: string } | PopulationRelease;
interface ReaderReleases {
  subjects: string[];
  populations: PopulationRelease[];
}
interface HolderRegistry {
  version: 2;
  grants: Record<string, string>;
  withdrawn: string[];
  readers: Record<string, ReaderReleases>;
  legacySubjects?: string[];
  unknownLegacyPopulations?: boolean;
  unknownLegacyWithdrawals?: boolean;
}
interface VerifiedConsent {
  consent: SubjectQueryConsent;
  digest: string;
}
interface EvaluatedDerivation {
  ruleDigest: string;
  chain: { derivation: EvaluatedDerivation }[];
}

/** One instance per holder party, backed by the holder's durable state store. */
export class DatasetHolderState {
  private static readonly byParty = new Map<string, DatasetHolderState>();
  private readonly key: string;
  private closed = false;
  // FileStateStore locks across processes. The synchronous reservation spans every
  // dataset service using this holder object, until its answer is saved or refused.
  private readonly reservations = new Map<string, Map<string, QueryReservation>>();

  constructor(
    readonly party: string,
    readonly store: StateStore,
  ) {
    this.key = `dataset-holder:${party}`;
  }

  static shared(candidate: DatasetHolderState): DatasetHolderState {
    candidate.assertOpen();
    const current = DatasetHolderState.byParty.get(candidate.party);
    if (current) return current;
    DatasetHolderState.byParty.set(candidate.party, candidate);
    return candidate;
  }

  /** Retire this holder's services before reopening its durable store. */
  close() {
    this.closed = true;
    if (DatasetHolderState.byParty.get(this.party) === this)
      DatasetHolderState.byParty.delete(this.party);
  }

  private assertOpen() {
    if (this.closed) throw new Error("Dataset holder state is closed");
  }

  load(state = this.store.load()): HolderRegistry {
    this.assertOpen();
    const current = state.domain[this.key] as unknown as HolderRegistry | undefined;
    if (current?.version === 2) return current;
    const grants = { ...current?.grants };
    const legacySubjects = new Set<string>();
    const legacyGrantDigests = new Set<string>();
    for (const [digest, jws] of Object.entries(
      (state.domain[legacyGrantsKey] ?? {}) as JsonObject,
    )) {
      if (typeof jws !== "string") continue;
      const parsed = subjectQueryGrantSchema.safeParse(decodeCompactPayload(jws));
      if (parsed.success && parsed.data.issuer === this.party) {
        grants[digest] = parsed.data.validUntil;
        legacySubjects.add(parsed.data.subject);
        legacyGrantDigests.add(digest);
      }
    }
    const readers = current?.readers ?? {};
    const queryAttempts = Object.entries(state.domain).filter(([key]) => key.startsWith("query:"));
    const missingHistory =
      state.domain[legacyGrantsKey] !== undefined ||
      (!current?.readers && queryAttempts.length > 0);
    return {
      version: 2,
      grants,
      withdrawn: [],
      readers,
      ...(missingHistory ? { legacySubjects: [...legacySubjects] } : {}),
      ...(missingHistory &&
      queryAttempts.some(
        ([, attempt]) => !legacyGrantDigests.has((attempt as unknown as QueryState).grantDigest),
      )
        ? { unknownLegacyPopulations: true }
        : {}),
      // Old compact digests cannot identify all encodings of a withdrawn consent.
      ...(current?.withdrawn?.length ? { unknownLegacyWithdrawals: true } : {}),
    };
  }

  save(state: RuntimeState, registry: HolderRegistry) {
    this.assertOpen();
    state.domain[this.key] = registry as unknown as Json;
    this.store.save(state);
  }

  prune(now: string) {
    const state = this.store.load();
    const registry = this.load(state);
    const live = Object.entries(registry.grants).filter(([, expiry]) => instantBefore(now, expiry));
    if (live.length === Object.keys(registry.grants).length) return;
    registry.grants = Object.fromEntries(live);
    this.save(state, registry);
  }

  withdraw(consentDigest: string) {
    const state = this.store.load();
    const registry = this.load(state);
    if (registry.withdrawn.includes(consentDigest)) return;
    registry.withdrawn.push(consentDigest);
    this.save(state, registry);
  }

  pending(key: string): ReadonlyMap<string, QueryReservation> {
    return this.reservations.get(key) ?? new Map();
  }

  reserve(entries: [string, string][], reservation: QueryReservation): () => void {
    for (const [key, request] of entries) {
      const pending = this.reservations.get(key) ?? new Map();
      pending.set(request, reservation);
      this.reservations.set(key, pending);
    }
    return () => {
      for (const [key, request] of entries) {
        const pending = this.reservations.get(key);
        pending?.delete(request);
        if (!pending?.size) this.reservations.delete(key);
      }
    };
  }
}

function releasesFor(registry: HolderRegistry, reader: string): ReaderReleases {
  return Object.hasOwn(registry.readers, reader)
    ? registry.readers[reader]!
    : { subjects: [], populations: [] };
}

function spentConsent(state: RuntimeState, consent: SubjectQueryConsent, key: string): number {
  const current = state.domain[key] as { count: number } | undefined;
  if (current) return current.count;
  const legacy = state.domain[`query-consent:${consent.id}`] as
    | { digest: string; count: number }
    | undefined;
  return legacy?.digest === digestOf(consent) ? legacy.count : 0;
}

function unavailableConsent(
  { consent, digest }: VerifiedConsent,
  registry: HolderRegistry,
  now: string,
): ReasonCode | undefined {
  if (registry.unknownLegacyWithdrawals || registry.withdrawn.includes(digest))
    return "status-withdrawn";
  if (!instantBefore(now, consent.validUntil)) return "expired";
}

function coConsentUnavailable(
  consents: readonly VerifiedConsent[],
  state: RuntimeState,
  registry: HolderRegistry,
  now: string,
): ReasonCode | undefined {
  for (const entry of consents) {
    const unavailable = unavailableConsent(entry, registry, now);
    if (unavailable) return unavailable;
    if (spentConsent(state, entry.consent, consentKey(entry.digest)) >= entry.consent.maxAnswers)
      return "limit-exceeded";
  }
}

function evaluatedRuleDigests({ ruleDigest, chain }: EvaluatedDerivation): string[] {
  return [ruleDigest, ...chain.flatMap(({ derivation }) => evaluatedRuleDigests(derivation))];
}

function queryRuleInputs(rule: z.infer<typeof ruleSchema>): string[] {
  const { params } = rule;
  return "conditions" in params && params.conditions
    ? params.conditions.map(({ input }) => input)
    : ruleInputs(rule);
}

/** Check the groups formed by recording this candidate alongside all earlier releases. */
export function releaseAllowed(
  releases: ReaderReleases & { legacySubjects?: readonly string[] | undefined },
  candidate: ReleaseCandidate,
  coConsentingPeople?: ReadonlySet<string>,
): boolean {
  return releaseBasis(releases, candidate, coConsentingPeople) !== undefined;
}

function releaseBasis(
  releases: ReaderReleases & { legacySubjects?: readonly string[] | undefined },
  candidate: ReleaseCandidate,
  coConsentingPeople?: ReadonlySet<string>,
): "candidate" | "co-consents" | undefined {
  if (releaseGroupsAllowed(releases, candidate)) return "candidate";
  if (
    "subject" in candidate &&
    coConsentingPeople?.size &&
    releaseGroupsAllowed(releases, candidate, coConsentingPeople)
  )
    return "co-consents";
}

function releaseGroupsAllowed(
  releases: ReaderReleases & { legacySubjects?: readonly string[] | undefined },
  candidate: ReleaseCandidate,
  coConsentingPeople?: ReadonlySet<string>,
): boolean {
  const known = new Set([
    ...releases.subjects,
    ...(releases.legacySubjects ?? []),
    ...(coConsentingPeople ?? []),
  ]);
  const populations = releases.populations.slice();
  if ("subject" in candidate) known.add(candidate.subject);
  else populations.push(candidate);

  const membership = new Map<string, { sets: number[]; minimum: number }>();
  let setIndex = 0;
  for (const { minimumPeople, contributors } of populations) {
    for (const people of contributors) {
      for (const person of people) {
        if (known.has(person)) continue;
        const entry = membership.get(person);
        if (entry) {
          entry.sets.push(setIndex);
          entry.minimum = Math.max(entry.minimum, minimumPeople);
        } else {
          membership.set(person, { sets: [setIndex], minimum: minimumPeople });
        }
      }
      setIndex++;
    }
  }

  const groups = new Map<string, { count: number; minimum: number }>();
  // Every member of a group belongs to the same sets and has the same minimum.
  // A group with no countable members needs no entry.
  for (const { sets, minimum } of membership.values()) {
    const signature = sets.join(",");
    const group = groups.get(signature);
    if (group) group.count++;
    else groups.set(signature, { count: 1, minimum });
  }
  for (const { count, minimum } of groups.values()) {
    if (count < minimum) return false;
  }
  return true;
}

export class LocalDatasetHolder {
  private gateRun = 0;
  readonly gate: ServiceGate;
  private readonly rows: DatasetRow[];
  private readonly rowsByPerson = new Map<string, DatasetRow[]>();

  constructor(
    readonly options: ServiceContext & {
      key: SigningKey;
      holderState: DatasetHolderState;
      dataset: string;
      rows: DatasetRow[];
      nonce?: string;
    },
  ) {
    if (options.holderState.party !== options.identity)
      throw new Error("Dataset holder state belongs to a different party");
    this.gate = new ServiceGate(options);
    this.rows = z.array(datasetRowSchema).parse(structuredClone(options.rows));
    for (const row of this.rows) {
      const rows = this.rowsByPerson.get(row.person) ?? [];
      rows.push(row);
      this.rowsByPerson.set(row.person, rows);
    }
    const holderState = DatasetHolderState.shared(options.holderState);
    this.options = { ...options, holderState };
    holderState.prune(options.now());
  }

  private subjectRows(subject: string): readonly DatasetRow[] {
    return this.rowsByPerson.get(subject) ?? [];
  }

  count(id: string) {
    const { domain } = this.options.holderState.store.load();
    return Number(
      ((domain[consentKey(id)] ?? domain[`query:${id}`]) as JsonObject | undefined)?.count ?? 0,
    );
  }

  /** Holder-internal operation after an authenticated withdrawal. */
  async withdrawConsent(jws: string) {
    const { payload: consent, signer } = await this.verifyConsent(jws);
    if (!consent || signer?.subject !== consent.subject || consent.holder !== this.options.identity)
      throw new Error("Subject query consent is not accepted");
    this.options.holderState.withdraw(digestOf(consent));
  }

  /** Validate the consent and register this grant before its bytes leave the holder. */
  async issueSubjectGrant(value: unknown): Promise<string> {
    const grant = subjectQueryGrantSchema.parse(value);
    if (grant.issuer !== this.options.identity || grant.dataset !== this.options.dataset)
      throw new Error("Subject query grant does not belong to this holder and dataset");
    const consent = await this.checkConsent(grant);
    if (!consent) throw new Error("Subject query consent is not accepted");
    const jws = await signStatement(this.options.key, TYP.subjectQueryGrant, grant);
    if (this.unavailable(grant, consent))
      throw new Error("Subject query consent is no longer live");
    const holderState = this.options.holderState;
    holderState.prune(this.options.now());
    const state = holderState.store.load();
    const registry = holderState.load(state);
    registry.grants[digestOf(grant)] = grant.validUntil;
    holderState.save(state, registry);
    return jws;
  }

  private unavailable(
    grant: SubjectQueryGrant,
    consent: SubjectQueryConsent,
    registry = this.options.holderState.load(),
  ): ReasonCode | undefined {
    const now = this.options.now();
    return (
      unavailableConsent({ consent, digest: digestOf(consent) }, registry, now) ??
      (instantBefore(now, grant.validUntil) ? undefined : "expired")
    );
  }

  private verifyConsent(jws: string) {
    return this.gate.verify(jws, TYP.subjectQueryConsent, subjectQueryConsentSchema, "party");
  }

  private async verifyCoConsents(
    tokens: readonly string[],
    grant: SubjectQueryGrant,
  ): Promise<{ verified: VerifiedConsent[] } | { reason: ReasonCode }> {
    const subjects = new Set<string>();
    const verified: VerifiedConsent[] = [];
    for (const token of tokens) {
      const { payload: consent, signer, error } = await this.verifyConsent(token);
      if (!consent)
        return { reason: REASON_CODES.find((reason) => reason === error) ?? "malformed" };
      if (
        signer?.subject !== consent.subject ||
        consent.subject === grant.subject ||
        consent.holder !== grant.issuer ||
        consent.reader.party !== grant.reader.party
      )
        return { reason: "not-authorised" };
      if (subjects.has(consent.subject)) return { reason: "malformed" };
      if (consent.purpose !== grant.purpose) return { reason: "purpose-not-permitted" };
      if (!acceptsConsentTerms(consent)) return { reason: "terms-not-acceptable" };
      subjects.add(consent.subject);
      verified.push({ consent, digest: digestOf(consent) });
    }
    return { verified };
  }

  private async checkConsent(grant: SubjectQueryGrant) {
    const { payload: consent, signer } = await this.verifyConsent(grant.consent);
    const ruleDigests = [...new Set(grant.protocol.flatMap((p) => p.rules.map(digestOf)))].sort();
    let reason: ReasonCode | undefined;
    if (
      !consent ||
      signer?.subject !== grant.subject ||
      consent.subject !== grant.subject ||
      consent.holder !== grant.issuer ||
      consent.reader.party !== grant.reader.party
    )
      reason = "not-authorised";
    else if (
      consent.purpose !== grant.purpose ||
      digestOf([...consent.rules].sort()) !== digestOf(ruleDigests) ||
      !grant.protocol.every((p) => this.acceptsProtocol(p))
    )
      reason = "purpose-not-permitted";
    else if (!instantAtOrBefore(grant.validUntil, consent.validUntil)) reason = "expired";
    else if (grant.relatedQueryCap > consent.maxAnswers) reason = "limit-exceeded";
    else if (!acceptsConsentTerms(consent)) reason = "terms-not-acceptable";
    else reason = this.unavailable(grant, consent);
    if (consent)
      this.gate.record("subject-query-consent", {
        grant: digestOf(grant),
        consent: digestOf(consent),
        ...(reason ? { reason } : {}),
      });
    return reason ? undefined : consent;
  }

  private acceptsProtocol(protocol: Protocol): boolean {
    try {
      validateRules(protocol.rules);
    } catch {
      return false;
    }
    return (
      protocol.rules.some((rule) => rule.id === protocol.rule) &&
      protocol.rules.every(
        (rule) =>
          rule.inputsFrom.every((source) => source === this.options.identity) &&
          rule.assurances.includes("by-source"),
      )
    );
  }

  private release(
    emit: (event: TraceEventInput) => void,
    gateRun: number,
    check: "data-terms" | "limits-approval" | "disclosure" | "evidence",
    reason?: ReasonCode,
  ) {
    const event = {
      part: "outbound-gate" as const,
      kind: "check" as const,
      check,
      verdict: reason ? ("fail" as const) : ("pass" as const),
      reason:
        reason ??
        (
          {
            "data-terms": "terms-allow",
            "limits-approval": "within-limits",
            disclosure: "minimal-disclosure",
            evidence: "evidence-complete",
          } as const
        )[check],
      caption: reason
        ? `The holder withholds the answer: ${reason}.`
        : "The holder checks the approved answer before release.",
    };
    this.gate.record("query-release-check", event);
    emit({ ...event, gateRun });
    if (reason) {
      const decision = {
        part: "outbound-gate" as const,
        kind: "decision" as const,
        outcome: "stop" as const,
        reason,
        caption: `The holder stops: ${reason}.`,
      };
      this.gate.record("query-release-decision", decision);
      emit({ ...decision, gateRun });
      return { ok: false as const, reason };
    }
    return undefined;
  }
  async query(jws: string) {
    const gateRun = ++this.gateRun;
    const events: TraceEventInput[] = [];
    const emit = (event: TraceEventInput) => events.push(event);
    const requestGate = new ServiceGate({ ...this.options, sink: emit });
    const refuse = () => {
      this.options.sink?.({
        part: "inbound-gate",
        kind: "decision",
        check: "authority",
        verdict: "fail",
        outcome: "refuse",
        reason: subjectRefusal.reason,
        caption: "The holder refuses the query.",
        gateRun,
      });
      return subjectRefusal;
    };
    const checked = await requestGate.request(
      jws,
      DATASET_QUERY_TYP,
      datasetRequestSchema,
      DATASET_QUERY_OPERATION,
    );
    if (!checked.ok) return refuse();

    const r = checked.request;
    const subjectQuery = peekHeader(r.grant).typ === TYP.subjectQueryGrant;
    if (subjectQuery) {
      let result: Awaited<ReturnType<LocalDatasetHolder["answer"]>>;
      try {
        this.options.holderState.prune(this.options.now());
        result = await this.querySubject(gateRun, r, requestGate, emit);
      } catch {
        try {
          this.release(emit, gateRun, "evidence", "prohibited");
        } catch {
          // The ledger may still be unavailable after the failed answer append.
        }
        return refuse();
      }
      if (!result.ok) return refuse();
      for (const event of events) this.options.sink?.(event);
      return result;
    }

    if (r.subject !== undefined || r.coConsents !== undefined) {
      requestGate.fail("not-authorised");
      return refuse();
    }
    this.options.holderState.prune(this.options.now());
    // Population queries keep their existing detailed checks after request admission.
    for (const event of events) this.options.sink?.(event);
    const verified = await this.gate.verify(
      r.grant,
      "awp-query-grant+jws",
      queryGrantSchema,
      "issuer",
    );
    const grant = verified.payload;
    if (
      !grant ||
      verified.signer?.subject !== this.options.identity ||
      !this.matchesRequest(grant, r)
    )
      return this.gate.fail("not-authorised");

    const sink = (event: TraceEventInput) => this.options.sink?.(event);
    return this.answer(gateRun, r, grant, this.gate, sink);
  }

  private matchesRequest(grant: QueryGrant | SubjectQueryGrant, request: DatasetRequest): boolean {
    return (
      grant.issuer === this.options.identity &&
      grant.dataset === this.options.dataset &&
      grant.reader.actor === request.actor &&
      grant.reader.party === request.party
    );
  }

  private async querySubject(
    gateRun: number,
    request: DatasetRequest,
    requestGate: ServiceGate,
    emit: (event: TraceEventInput) => void,
  ) {
    const checked = await this.gate.verify(
      request.grant,
      TYP.subjectQueryGrant,
      subjectQueryGrantSchema,
      "issuer",
    );
    const grant = checked.payload;
    if (
      !grant ||
      checked.signer?.subject !== this.options.identity ||
      !this.matchesRequest(grant, request) ||
      request.subject !== grant.subject
    )
      return requestGate.fail("not-authorised");
    const consent = await this.checkConsent(grant);
    if (!consent) return requestGate.fail("not-authorised");
    if (!Object.hasOwn(this.options.holderState.load().grants, digestOf(grant)))
      return requestGate.fail("not-authorised");
    return this.answer(gateRun, request, grant, requestGate, emit, consent);
  }

  private async answer(
    gateRun: number,
    r: DatasetRequest,
    g: QueryGrant | SubjectQueryGrant,
    gate: ServiceGate,
    emit: (event: TraceEventInput) => void,
    consent?: SubjectQueryConsent,
  ) {
    const release = (check: Parameters<LocalDatasetHolder["release"]>[2], reason?: ReasonCode) =>
      this.release(emit, gateRun, check, reason);
    const subject = g.type === "SubjectQueryGrant" ? g.subject : this.options.dataset;
    gate.check("authority");
    gate.check("terms");
    gate.check("fitness");
    gate.decision();
    if (Date.parse(g.validUntil) <= Date.parse(this.options.now()))
      return required(release("data-terms", "expired"));
    const protocol = g.protocol.find((p) => digestOf(p) === digestOf(r.protocol));
    if (r.purpose !== g.purpose || !protocol)
      return required(release("data-terms", "purpose-not-permitted"));
    release("data-terms");
    if (g.type === "QueryGrant" && !this.acceptsProtocol(protocol))
      return required(release("data-terms", "purpose-not-permitted"));
    let coConsents: VerifiedConsent[] = [];
    if (g.type === "SubjectQueryGrant" && r.coConsents?.length) {
      const checked = await this.verifyCoConsents(r.coConsents, g);
      if ("reason" in checked) return required(release("data-terms", checked.reason));
      coConsents = checked.verified;
    }
    const coConsentingPeople = new Set(coConsents.map(({ consent }) => consent.subject));
    const holderState = this.options.holderState;
    const state = holderState.store.load();
    const registry = holderState.load(state);
    const releases = releasesFor(registry, g.reader.party);
    const key = `query:${g.id}`;
    const prior = state.domain[key] as unknown as QueryState | undefined;
    const grantDigest = digestOf(g);
    const requestDigest = digestOf(r);
    const capKey = consent && consentKey(digestOf(consent));
    const checkCoConsents = (state: RuntimeState, registry: HolderRegistry) => {
      if (!coConsents.length) return;
      const reason = coConsentUnavailable(coConsents, state, registry, this.options.now());
      if (reason)
        return release(reason === "limit-exceeded" ? "limits-approval" : "data-terms", reason);
    };
    if (g.type === "SubjectQueryGrant" && consent && capKey) {
      const unavailable = this.unavailable(g, consent, registry);
      if (unavailable) return required(release("data-terms", unavailable));
      if (
        spentConsent(state, consent, capKey) + holderState.pending(capKey).size >=
        consent.maxAnswers
      )
        return required(release("limits-approval", "limit-exceeded"));
      if (
        registry.unknownLegacyPopulations ||
        (registry.legacySubjects && !releases.populations.length)
      )
        return required(release("disclosure", "prohibited"));
      const refused = checkCoConsents(state, registry);
      if (refused) return refused;
    } else if (releases.populations.length >= maxPopulationReleases) {
      return required(release("limits-approval", "limit-exceeded"));
    }
    if (prior && prior.grantDigest !== grantDigest)
      return required(release("data-terms", "purpose-not-permitted"));
    const pending = holderState.pending(key);
    const stored: QueryState = structuredClone(
      prior ?? {
        grantDigest,
        count: 0,
        requests: {},
        nonce: pending.values().next().value?.nonce ?? this.options.nonce ?? randomUUID(),
      },
    );
    if (stored.count + pending.size >= g.relatedQueryCap)
      return required(release("limits-approval", "limit-exceeded"));
    if (Object.hasOwn(stored.requests, r.id) || pending.has(r.id))
      return required(release("limits-approval", "limit-exceeded"));
    let sequence = stored.sequence ?? stored.count;
    for (const reservation of pending.values()) sequence = Math.max(sequence, reservation.sequence);
    const count = sequence + 1;
    let unreserve: (() => void) | undefined;
    if (capKey) {
      unreserve = holderState.reserve(
        [
          [key, r.id],
          [capKey, requestDigest],
        ],
        { nonce: stored.nonce, sequence: count },
      );
    } else {
      // Population limits count attempts. Save before selecting the cohort.
      stored.count++;
      stored.requests[r.id] = requestDigest;
      state.domain[key] = stored as unknown as Json;
      holderState.save(state, registry);
      this.gate.record("query-counted", { grant: g.id, count, request: requestDigest });
    }

    try {
      release("limits-approval");
      const cohort =
        g.type === "QueryGrant" ? (protocol as z.infer<typeof protocolSchema>).cohort : undefined;
      const selected = cohort
        ? this.rows.filter((row) => row.labels[cohort.field] === cohort.equals)
        : this.subjectRows(subject);
      const reachable: typeof protocol.rules = [];
      const visit = (id: string) => {
        const rule = protocol.rules.find((r) => r.id === id || r.output === id);
        if (!rule || reachable.includes(rule)) return;
        reachable.push(rule);
        queryRuleInputs(rule).forEach(visit);
      };
      visit(protocol.rule);
      const leaves = reachable.flatMap((rule) =>
        queryRuleInputs(rule)
          .filter(
            (kind) =>
              !("completeness" in rule.params && kind === rule.params.completeness) &&
              !protocol.rules.some((r) => r.output === kind || r.id === kind),
          )
          .map((kind) => ({ kind, rule })),
      );
      const at = this.options.now();
      const inputTime = (asOf: unknown) => (typeof asOf === "string" ? asOf : at);
      const covering = leaves.map(
        ({ kind, rule }) =>
          new Set(
            selected
              .filter(
                (row) =>
                  rule.inputsFrom.includes(this.options.identity) &&
                  row.claims.some(
                    (claim) =>
                      claim.claimType === kind &&
                      currentRuleInput(claim, at) &&
                      contributesRuleInput({ ...claim, asOf: inputTime(claim.asOf) }, rule),
                  ),
              )
              .map((row) => row.person),
          ),
      );
      if (
        !covering.length ||
        (g.type === "SubjectQueryGrant" &&
          (selected.some((row) => row.person !== subject) ||
            covering.some((people) => people.size !== 1 || !people.has(subject))))
      )
        return required(release("disclosure", "prohibited"));
      const candidate: ReleaseCandidate =
        g.type === "SubjectQueryGrant"
          ? { subject }
          : { minimumPeople: g.minimumPeople, contributors: covering.map((people) => [...people]) };
      const checkDisclosure = () => {
        if (
          !releaseAllowed(
            { ...releases, legacySubjects: registry.legacySubjects },
            candidate,
            coConsentingPeople,
          )
        )
          return release("disclosure", "rule-not-accepted");
        if (g.type === "QueryGrant" && covering.some((people) => people.size < g.minimumPeople))
          return release("disclosure", "prohibited");
        release("disclosure");
      };
      if (!coConsents.length) {
        const refused = checkDisclosure();
        if (refused) return refused;
      }
      const memory = new GateMemory(),
        task = `urn:query:${requestDigest.slice(8)}`;
      const permissions = [
        {
          type: "permission",
          action: "use",
          constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: g.purpose }],
        },
        {
          type: "permission",
          action: "distribute",
          constraints: [
            { leftOperand: "purpose", operator: "eq", rightOperand: g.purpose },
            { leftOperand: "recipient", operator: "eq", rightOperand: g.reader.party },
          ],
        },
      ];
      const inputTerms = { policy: { id: `urn:query-terms:${digestOf(g).slice(8)}`, permissions } };
      const enter = (statement: JsonObject) => {
        const item: ContextItem = {
          id: String(statement.id),
          digest: digestOf(statement),
          kind: "statement",
          source: this.options.identity,
          subject,
          claimType: String(statement.claimType),
          label: String(statement.claimType),
          method: "recorded-by-authority",
          asOf: String(statement.asOf),
          terms: inputTerms as unknown as ContextItem["terms"],
          admittedPurpose: g.purpose,
          accepted: true,
          statement,
        };
        memory.enter(task, item);
        memory.facts.set(item.id, item);
      };
      const outputKinds = new Set(protocol.rules.map((rule) => rule.output));
      const kinds = new Set(
        protocol.rules
          .flatMap(queryRuleInputs)
          .filter(
            (kind) => !outputKinds.has(kind) && !protocol.rules.some((rule) => rule.id === kind),
          ),
      );
      let n = 0;
      for (const row of selected)
        for (const claim of row.claims)
          if (typeof claim.claimType === "string" && kinds.has(claim.claimType))
            enter({
              ...claim,
              id: `urn:private-input:${++n}`,
              issuer: this.options.identity,
              subject,
              method: "recorded-by-authority",
              asOf: inputTime(claim.asOf),
              terms: inputTerms as unknown as JsonObject,
            });
      for (const rule of protocol.rules)
        if ("completeness" in rule.params)
          enter({
            id: `urn:private-completeness:${++n}`,
            issuer: this.options.identity,
            subject,
            claimType: rule.params.completeness,
            complete: true,
            forClaim: rule.params.input,
            period: rule.params.period,
            method: "recorded-by-authority",
            asOf: at,
            terms: inputTerms as unknown as JsonObject,
          });
      const evaluated = evaluateRule({
        rules: protocol.rules,
        rule: protocol.rule,
        memory,
        task,
        subject,
        deriver: this.options.identity,
        at,
        purpose: g.purpose,
        assurance: "by-source",
      });
      if (!evaluated.ok) return required(release("evidence", evaluated.reason));
      // One source-private snapshot commitment, never per-person rows or identifiers.
      const statement = evaluated.statement,
        derivation = statement.derivation as JsonObject & EvaluatedDerivation;
      if (coConsents.length) {
        const rules = evaluatedRuleDigests(derivation);
        if (coConsents.some(({ consent }) => !rules.every((rule) => consent.rules.includes(rule))))
          return required(release("data-terms", "purpose-not-permitted"));
        const refused = checkDisclosure();
        if (refused) return refused;
      }
      statement.id = `urn:query-answer:${digestOf({
        grant: stored.grantDigest,
        request: requestDigest,
        nonce: stored.nonce,
        query: count,
      }).slice(8)}`;
      derivation.inputs = [...new Set(leaves.map((l) => l.kind))].map((kind) => ({
        id: `urn:dataset-snapshot:${digestOf({ dataset: g.dataset, kind, nonce: stored.nonce }).slice(8)}`,
        digest: digestOf({ rows: selected, kind, nonce: stored.nonce }),
        issuer: this.options.identity,
        claimType: kind,
        method: "recorded-by-authority",
        asOf: g.type === "SubjectQueryGrant" ? (statement.asOf ?? at) : at,
        period: null,
        currency: null,
        validUntil: null,
      }));
      derivation.chain = [];
      derivation.basis = (derivation.inputs as JsonObject[]).map(() => "recorded-by-authority");
      derivation.queryGrant = digestOf(g);
      derivation.query = count;
      if (g.type === "SubjectQueryGrant") derivation.subjectConsent = digestBytes(g.consent);
      statement.terms = (consent?.terms ?? inputTerms) as unknown as JsonObject;
      release("evidence");
      const answer = await signStatement(this.options.key, TYP.statement, statement);
      // Signing yields to other queries. Recheck and record against one snapshot before replying.
      const latest = holderState.store.load();
      const latestRegistry = holderState.load(latest);
      const latestReleases = releasesFor(latestRegistry, g.reader.party);
      const basis = releaseBasis(
        { ...latestReleases, legacySubjects: latestRegistry.legacySubjects },
        candidate,
        coConsentingPeople,
      );
      if (!basis) return required(release("disclosure", "rule-not-accepted"));
      if (g.type === "SubjectQueryGrant" && consent && capKey) {
        const unavailable = this.unavailable(g, consent, latestRegistry);
        if (unavailable) return required(release("data-terms", unavailable));
        const committed = (latest.domain[key] as unknown as QueryState | undefined) ?? stored;
        const spent = spentConsent(latest, consent, capKey);
        // Distinct in-flight requests might bind a previously unused identifier differently.
        if (committed.grantDigest !== grantDigest)
          return required(release("data-terms", "purpose-not-permitted"));
        if (spent >= consent.maxAnswers || committed.count >= g.relatedQueryCap)
          return required(release("limits-approval", "limit-exceeded"));
        const refused = checkCoConsents(latest, latestRegistry);
        if (refused) return refused;
        committed.count++;
        committed.sequence = Math.max(count, committed.sequence ?? 0);
        committed.requests[r.id] = requestDigest;
        latest.domain[key] = committed as unknown as Json;
        latest.domain[capKey] = { count: spent + 1 };
        if (!latestReleases.subjects.includes(subject)) latestReleases.subjects.push(subject);
        if (basis === "co-consents") {
          for (const { consent, digest } of coConsents) {
            if (!latestReleases.subjects.includes(consent.subject))
              latestReleases.subjects.push(consent.subject);
            const capKey = consentKey(digest);
            latest.domain[capKey] = { count: spentConsent(latest, consent, capKey) + 1 };
          }
        }
        this.gate.record("query-counted", {
          grant: g.id,
          count: committed.count,
          request: requestDigest,
        });
      } else if ("contributors" in candidate) {
        if (latestReleases.populations.length >= maxPopulationReleases)
          return required(release("limits-approval", "limit-exceeded"));
        latestReleases.populations.push(candidate);
      }
      latestRegistry.readers[g.reader.party] = latestReleases;
      this.gate.record("query-answer", { grant: g.id, answerDigest: digestOf(statement) });
      holderState.save(latest, latestRegistry);
      const decision = {
        part: "outbound-gate" as const,
        kind: "decision" as const,
        outcome: "go" as const,
        reason: "evidence-complete" as const,
        caption: "The holder releases only the signed derived answer after saving its counter.",
      };
      emit({ ...decision, gateRun });
      return { ok: true as const, jws: answer };
    } finally {
      unreserve?.();
    }
  }
}

/** Binding extracted from the exact request bytes the reader dispatches. */
export function presentedSubjectGrant(request: DatasetRequest) {
  if (peekHeader(request.grant).typ !== TYP.subjectQueryGrant) return;
  let payload: unknown;
  try {
    payload = decodeCompactPayload(request.grant);
  } catch {
    return;
  }
  const checked = subjectQueryGrantSchema.safeParse(payload);
  if (!checked.success) return;
  const grant = checked.data;
  if (
    grant.subject !== request.subject ||
    grant.reader.actor !== request.actor ||
    grant.reader.party !== request.party ||
    grant.purpose !== request.purpose
  )
    return;
  return {
    issuer: grant.issuer,
    subject: grant.subject,
    grant: digestOf(grant),
    consent: digestBytes(grant.consent),
  };
}

function acceptsConsentTerms(consent: SubjectQueryConsent): boolean {
  const { terms, purpose, reader } = consent;
  const assignee = terms.policy.assignee;
  return (
    (!assignee || assignee === reader.party) &&
    !unsupportedTerms(terms as ItemTerms) &&
    acceptsOfferedTerms(terms as ItemTerms, [purpose]) &&
    (terms.policy.permissions ?? []).every(
      (rule) =>
        (!rule.assignee || rule.assignee === reader.party) &&
        (rule.action === "use" ||
          rule.action === "read" ||
          (rule.action === "distribute" &&
            rule.constraints?.some((constraint) => {
              const values = Array.isArray(constraint.rightOperand)
                ? constraint.rightOperand
                : [constraint.rightOperand];
              return (
                constraint.leftOperand === "recipient" &&
                (constraint.operator === "eq"
                  ? constraint.rightOperand === reader.party
                  : constraint.operator === "isAnyOf" &&
                    values.length > 0 &&
                    values.every((value) => value === reader.party))
              );
            }))),
    )
  );
}

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("required capability value is missing");
  return value;
}
