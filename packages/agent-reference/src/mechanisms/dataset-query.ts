// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29m)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29i)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f)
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
  currentRuleInput,
  type DerivationRule,
  evaluateRule,
  ruleInputRecords,
  ruleInputRows,
  ruleInputs,
  ruleInputValue,
  ruleSchema,
  validateRules,
} from "../derive/rules.js";
import { type ContextItem, GateMemory, type ItemTerms } from "../gates/common.js";
import { acceptsOfferedTerms, evaluateItemTerms, unsupportedTerms } from "../gates/quality.js";
import { type NativePolicy, policyDataset, policyFromStore } from "../model/store/policy.js";
import { randomUUID } from "../platform/index.js";
import type { RuntimeState, StateStore } from "../store/state.js";
import { profileVersion } from "../suites/registry.js";
import type { TraceEventInput } from "../trace/types.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { peekHeader, type SigningKey } from "./jws.js";
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { nextServiceRun, type ServiceContext, ServiceGate } from "./service-gate.js";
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
  datatype: z.string().optional(),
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
export const datasetInputSourcesSchema = z.record(z.string().min(1), id);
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
interface InputAtom {
  person: string;
  kind: string;
  values: Record<string, number>;
  ordinal: number;
}
interface RuleRelease {
  aggregate: "sum" | "count" | "min" | "max" | "value" | "other";
  records: InputAtom[];
}
interface SubjectRelease extends RuleRelease {
  person: string;
  field?: string;
}
interface RecordInput {
  kind: string;
  field: string | null;
  expandMonthly: boolean;
}
interface PopulationRuleRelease extends RuleRelease {
  input: RecordInput;
  output?: boolean;
}
interface PopulationRelease {
  minimumPeople: number;
  rules: PopulationRuleRelease[];
}
type ReleaseCandidate = { known: SubjectRelease[] } | PopulationRelease;
type AggregableFields = ReadonlyMap<string, readonly string[]>;
interface ReaderReleases {
  known: SubjectRelease[];
  populations: PopulationRelease[];
  aggregableFields?: Record<string, string>;
  coConsented?: ReleaseCoverage[];
  excludedPeople?: string[];
  legacySubjects?: string[];
  legacyPopulations?: LegacyPopulationRelease[];
  legacyKnown?: LegacyKnown[];
  legacyCoConsented?: (ProjectedRelease | ContributionRelease)[];
}
interface HolderRegistry {
  version: 7;
  grants: Record<string, string>;
  withdrawn: string[];
  readers: Record<string, ReaderReleases>;
  legacySubjects?: string[];
  unknownLegacyPopulations?: boolean;
  unknownLegacyWithdrawals?: boolean;
}
interface LegacyContribution {
  person: string;
  rule: string;
  records: string;
}
interface LegacyInputRecord {
  person: string;
  kind: string;
  digest: string;
}
interface ProjectedRelease {
  records: {
    person: string;
    kind: string;
    ordinal: number;
    projection: string[];
    fields: Record<string, string>;
  }[];
}
interface ContributionRelease {
  records: { person: string; kind: string; contribution: number | string; ordinal: number }[];
}
type LegacyKnown =
  | LegacyContribution
  | LegacyInputRecord
  | ((ProjectedRelease | ContributionRelease) & { person: string });
type LegacyPopulationRelease =
  | { minimumPeople: number; contributors: string[][] }
  | { minimumPeople: number; rules: { contributions: LegacyContribution[]; sumFamily?: string }[] }
  | {
      minimumPeople: number;
      rules: ({ records: LegacyInputRecord[] } | ProjectedRelease | ContributionRelease)[];
    };
type LegacyRegistry = Partial<Omit<HolderRegistry, "version" | "readers">> & {
  version?: 2;
  readers?: Record<string, { subjects: string[]; populations: LegacyPopulationRelease[] }>;
};
type EarlierRegistry = Omit<HolderRegistry, "version" | "readers"> & {
  version: 3 | 4 | 5 | 6;
  readers: Record<
    string,
    {
      known: LegacyKnown[];
      coConsented?: (ProjectedRelease | ContributionRelease)[];
      populations: LegacyPopulationRelease[];
      excludedPeople?: string[];
      legacySubjects?: string[];
      legacyPopulations?: LegacyPopulationRelease[];
      legacyKnown?: LegacyKnown[];
      legacyCoConsented?: (ProjectedRelease | ContributionRelease)[];
    }
  >;
};
interface VerifiedConsent {
  consent: SubjectQueryConsent;
  digest: string;
}

/** One instance per holder party, backed by the holder's durable state store. */
export class DatasetHolderState {
  private static readonly byParty = new Map<string, DatasetHolderState>();
  private readonly key: string;
  private readonly inputSourcesKey: string;
  private closed = false;
  // FileStateStore locks across processes. The synchronous reservation spans every
  // dataset service using this holder object, until its answer is saved or refused.
  private readonly reservations = new Map<string, Map<string, QueryReservation>>();

  constructor(
    readonly party: string,
    readonly store: StateStore,
  ) {
    this.key = `dataset-holder:${party}`;
    this.inputSourcesKey = `dataset-input-sources:${party}`;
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
    const current = state.domain[this.key] as unknown as
      | HolderRegistry
      | EarlierRegistry
      | LegacyRegistry
      | undefined;
    if (current?.version === 7) return current;
    if (
      current?.version === 3 ||
      current?.version === 4 ||
      current?.version === 5 ||
      current?.version === 6
    ) {
      const readers = Object.fromEntries(
        Object.entries(current.readers).map(([reader, { coConsented, ...releases }]) => [
          reader,
          {
            ...releases,
            known: [],
            populations: [],
            legacySubjects: [
              ...new Set([
                ...(releases.legacySubjects ?? []),
                ...releases.known.map(({ person }) => person),
                ...(coConsented ?? []).flatMap(({ records }) =>
                  records.map(({ person }) => person),
                ),
              ]),
            ],
            legacyPopulations: [...(releases.legacyPopulations ?? []), ...releases.populations],
            legacyKnown: [...(releases.legacyKnown ?? []), ...releases.known],
            ...(coConsented
              ? { legacyCoConsented: [...(releases.legacyCoConsented ?? []), ...coConsented] }
              : {}),
          },
        ]),
      );
      return { ...current, version: 7, readers };
    }
    const grants = { ...current?.grants };
    const legacySubjects = new Set(current?.legacySubjects);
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
    const readers = Object.fromEntries(
      Object.entries(current?.readers ?? {}).map(([reader, { subjects, populations }]) => [
        reader,
        {
          known: [],
          populations: [],
          legacySubjects: subjects,
          legacyPopulations: populations,
        },
      ]),
    );
    const queryAttempts = Object.entries(state.domain).filter(([key]) => key.startsWith("query:"));
    const missingHistory =
      current?.version !== 2 &&
      (state.domain[legacyGrantsKey] !== undefined ||
        (!current?.readers && queryAttempts.length > 0));
    return {
      version: 7,
      grants,
      withdrawn: current?.version === 2 ? (current.withdrawn ?? []) : [],
      readers,
      ...(missingHistory || current?.legacySubjects ? { legacySubjects: [...legacySubjects] } : {}),
      ...(current?.unknownLegacyPopulations ||
      (missingHistory &&
        queryAttempts.some(
          ([, attempt]) => !legacyGrantDigests.has((attempt as unknown as QueryState).grantDigest),
        ))
        ? { unknownLegacyPopulations: true }
        : {}),
      // Old compact digests cannot identify all encodings of a withdrawn consent.
      ...(current?.unknownLegacyWithdrawals ||
      (current?.version !== 2 && current?.withdrawn?.length)
        ? { unknownLegacyWithdrawals: true }
        : {}),
    };
  }

  save(state: RuntimeState, registry: HolderRegistry) {
    this.assertOpen();
    state.domain[this.key] = registry as unknown as Json;
    this.store.save(state);
  }

  registerInputSources(inputSources: Readonly<Record<string, string>>) {
    this.assertOpen();
    const state = this.store.load();
    const previous = state.domain[this.inputSourcesKey] as
      | Record<string, string>
      | null
      | undefined;
    const kindsBySource = new Map(Object.entries(previous ?? {}));
    const previousSize = kindsBySource.size;
    for (const [kind, source] of Object.entries(inputSources)) {
      const existing = kindsBySource.get(source);
      if (existing !== undefined && existing !== kind) throw new Error("rule-not-accepted");
      kindsBySource.set(source, kind);
    }
    if (previous && kindsBySource.size === previousSize) return;
    if (!previous) {
      // A new catalogue cannot establish which sources past releases used.
      const registry = this.load(state);
      if (
        registry.unknownLegacyPopulations ||
        Object.values(registry.readers).some(
          (releases) =>
            releases.populations.length ||
            releases.known.length ||
            releases.coConsented?.length ||
            releases.legacyPopulations?.length ||
            releases.legacyKnown?.length ||
            releases.legacyCoConsented?.length ||
            releases.legacySubjects?.length,
        )
      )
        return;
    }
    state.domain[this.inputSourcesKey] = Object.fromEntries(kindsBySource);
    this.store.save(state);
  }

  hasSourceBindings(state: RuntimeState): boolean {
    return state.domain[this.inputSourcesKey] != null;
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
    ? required(registry.readers[reader])
    : { known: [], populations: [] };
}

function historyUnavailable(registry: HolderRegistry, releases: ReaderReleases): boolean {
  return Boolean(registry.unknownLegacyPopulations || releases.legacyPopulations?.length);
}

function excludedPeople(registry: HolderRegistry, releases: ReaderReleases): ReadonlySet<string> {
  return new Set([
    ...(registry.legacySubjects ?? []),
    ...(releases.legacySubjects ?? []),
    ...(releases.excludedPeople ?? []),
  ]);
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

function queryRuleInputs(rule: DerivationRule): string[] {
  const { params } = rule;
  return "conditions" in params && params.conditions
    ? params.conditions.map(({ input }) => input)
    : ruleInputs(rule);
}

function releaseInputKinds(rule: DerivationRule): string[] {
  const { params } = rule;
  return [...new Set(queryRuleInputs(rule))].filter(
    (kind) => !("completeness" in params && kind === params.completeness),
  );
}

function atomKey({ person, kind, values, ordinal }: InputAtom): string {
  return JSON.stringify([person, kind, values, ordinal]);
}

type PopulationEvaluation = PopulationRuleRelease & { minimum: number };
type ReleaseCoverage = Pick<RuleRelease, "records">;

function releaseGroups(
  populations: PopulationRelease[],
  subjectReleases: ReleaseCoverage[],
): PopulationEvaluation[] {
  if (!populations.length) return [];
  const evaluations = populations.flatMap(({ minimumPeople, rules }) =>
    rules.map((rule) => ({ ...rule, minimum: minimumPeople })),
  );
  const membership = new Map<string, number[]>();
  for (const [index, { records }] of [...evaluations, ...subjectReleases].entries()) {
    for (const key of new Set(records.map(atomKey))) {
      const members = membership.get(key);
      if (members) members.push(index);
      else membership.set(key, [index]);
    }
  }
  const minimums = new Map<string, number>();
  const groupOf = new Map<string, string>();
  for (const [key, members] of membership) {
    const signature = members.join(",");
    if (!minimums.has(signature))
      minimums.set(
        signature,
        members.reduce((minimum, index) => Math.max(minimum, evaluations[index]?.minimum ?? 0), 0),
      );
    groupOf.set(key, signature);
  }
  return evaluations.flatMap((evaluation) => {
    const grouped = new Map<string, InputAtom[]>();
    for (const record of evaluation.records) {
      const signature = required(groupOf.get(atomKey(record)));
      const records = grouped.get(signature);
      if (records) records.push(record);
      else grouped.set(signature, [record]);
    }
    return [...grouped].map(([signature, records]) => ({
      ...evaluation,
      records,
      minimum: required(minimums.get(signature)),
    }));
  });
}

function distinctPeople(records: InputAtom[]): Set<string> {
  return new Set(records.map(({ person }) => person));
}

function mergeReleases<T extends ReleaseCoverage>(releases: T[], additions: T[]): T[] {
  return [
    ...new Map([...releases, ...additions].map((release) => [digestOf(release), release])).values(),
  ];
}

function groupKnown(group: PopulationEvaluation, releases: SubjectRelease[]): boolean {
  const { person } = required(group.records[0]);
  if (group.aggregate === "other" || group.records.some((record) => record.person !== person))
    return false;
  const groupKeys = new Set(group.records.map(atomKey));
  return releases.some((release) => {
    if (release.person !== person || release.aggregate !== group.aggregate) return false;
    const field = group.input.field;
    const knownField = release.field;
    if (
      field !== null &&
      knownField !== field &&
      (knownField === undefined ||
        !group.records.every(
          ({ values }) => Object.hasOwn(values, field) && values[field] === values[knownField],
        ))
    )
      return false;
    const knownKeys = new Set(release.records.map(atomKey));
    return knownKeys.size === groupKeys.size && [...groupKeys].every((key) => knownKeys.has(key));
  });
}

/** Check the groups formed by recording this candidate alongside all earlier releases. */
export function releaseAllowed(releases: ReaderReleases, candidate: ReleaseCandidate): boolean {
  return releaseBasis(releases, candidate) !== undefined;
}

function releaseBasis(
  releases: ReaderReleases,
  candidate: ReleaseCandidate,
  excluded: ReadonlySet<string> = new Set([
    ...(releases.legacySubjects ?? []),
    ...(releases.excludedPeople ?? []),
  ]),
  offered: (input: RecordInput) => InputAtom[] = () => [],
) {
  const known = "known" in candidate ? [...releases.known, ...candidate.known] : releases.known;
  const subjectReleases = [...known, ...(releases.coConsented ?? [])];
  const populations =
    "known" in candidate ? releases.populations : [...releases.populations, candidate];
  const groups = releaseGroups(populations, subjectReleases);

  const reliedOn = new Set<string>();
  const newlyKnown: SubjectRelease[] = [];
  const newlyConsented: ReleaseCoverage[] = [];
  const newlyExcluded = new Set<string>();
  const meetsMinimum = (group: PopulationEvaluation, people = distinctPeople(group.records)) =>
    [...people].filter((person) => !excluded.has(person) && !newlyExcluded.has(person)).length >=
    group.minimum;
  let pending = groups.filter((group) => !groupKnown(group, known));
  const offeredKeys = new Map<string, Set<string>>();

  // Excluding joint co-consenters can lower the count in other groups.
  let changed: boolean;
  do {
    changed = false;
    const remaining = [];
    for (const group of pending) {
      const { records } = group;
      const people = distinctPeople(records);
      if (meetsMinimum(group, people)) {
        remaining.push(group);
        continue;
      }
      const input = JSON.stringify(group.input);
      let keys = offeredKeys.get(input);
      if (!keys) {
        keys = new Set(offered(group.input).map(atomKey));
        offeredKeys.set(input, keys);
      }
      if (!records.every((record) => keys.has(atomKey(record)))) return undefined;

      for (const person of people) reliedOn.add(person);
      const person = required(records[0]).person;
      // A direct additive answer can establish the residual aggregate. A bound
      // from an extremum or a compound output does not establish that value.
      const additiveOutput =
        group.output && (group.aggregate === "sum" || group.aggregate === "count");
      if (people.size === 1 && !excluded.has(person) && additiveOutput) {
        const { field } = group.input;
        newlyKnown.push({
          person,
          aggregate: group.aggregate,
          records,
          ...(field !== null && { field }),
        });
      } else {
        newlyConsented.push({ records });
        for (const person of people) {
          if (excluded.has(person) || newlyExcluded.has(person)) continue;
          newlyExcluded.add(person);
          changed = true;
        }
      }
    }
    pending = remaining;
  } while (changed);
  for (const release of newlyKnown) {
    if (newlyExcluded.has(release.person)) newlyConsented.push({ records: release.records });
  }
  const knownCoConsents = newlyKnown.filter(({ person }) => !newlyExcluded.has(person));
  if (reliedOn.size) {
    const coConsentReleases = [...knownCoConsents, ...newlyConsented];
    const covered = new Set(coConsentReleases.flatMap(({ records }) => records.map(atomKey)));
    const finalKnown = [...known, ...knownCoConsents];
    // Check the history as it will be saved using only the co-consents already relied on.
    const finalGroups = releaseGroups(populations, [...subjectReleases, ...coConsentReleases]);
    if (
      finalGroups.some(
        (group) =>
          !groupKnown(group, finalKnown) &&
          !meetsMinimum(group) &&
          group.records.some((record) => !covered.has(atomKey(record))),
      )
    )
      return undefined;
  }
  return {
    reliedOn,
    newlyKnown: knownCoConsents,
    newlyConsented,
    newlyExcluded,
  };
}

function calculation(rule: DerivationRule, kind: string): PopulationRuleRelease {
  const { params, template } = rule;
  if (
    template === "sum" ||
    template === "count" ||
    template === "min" ||
    template === "max" ||
    template === "annualise-consecutive-months"
  ) {
    const aggregate = template === "annualise-consecutive-months" ? "sum" : template;
    return {
      aggregate,
      input: { kind, field: aggregate === "count" ? null : params.field, expandMonthly: true },
      records: [],
    };
  }
  // Population predicates can reveal information about their operands. Their
  // Boolean subject answers do not make those operands known.
  const aggregate =
    "operator" in params && kind === params.input ? (params.aggregate ?? "value") : "value";
  return {
    aggregate,
    input: { kind, field: aggregate === "count" ? null : "value", expandMonthly: false },
    records: [],
  };
}

function catalogueFields(catalogue: readonly (readonly DerivationRule[])[]): AggregableFields {
  const fields = new Map<string, Set<string>>();
  for (const rules of catalogue) {
    const derived = new Set(rules.flatMap(({ id, output }) => [id, output]));
    for (const rule of rules) {
      for (const kind of releaseInputKinds(rule)) {
        if (derived.has(kind)) continue;
        const { aggregate, input } = calculation(rule, kind);
        if (aggregate === "value" || input.field === null) continue;
        const names = fields.get(kind) ?? new Set<string>();
        names.add(input.field);
        fields.set(kind, names);
      }
    }
  }
  return new Map([...fields].map(([kind, names]) => [kind, [...names].sort()]));
}

function collectInputAtoms(
  rows: readonly DatasetRow[],
  { kind, expandMonthly }: RecordInput,
  fields: readonly string[],
  at: string,
  rule?: DerivationRule,
): InputAtom[] {
  const records: InputAtom[] = [];
  const ordinals = new Map<string, number>();
  for (const { person, claims } of rows) {
    for (const claim of claims) {
      if (claim.claimType !== kind || !currentRuleInput(claim, at)) continue;
      const asOf = typeof claim.asOf === "string" ? claim.asOf : at;
      const statement = { ...claim, asOf };
      const inputs = rule
        ? ruleInputRecords(statement, rule)
        : expandMonthly
          ? ruleInputRows(statement)
          : [statement];
      for (const input of inputs) {
        const values = Object.fromEntries(
          fields.flatMap((field) => {
            const value = ruleInputValue(input, field);
            return typeof value === "number" ? [[field, value]] : [];
          }),
        );
        // Equal vectors fill the same numbered slots in any input order.
        const key = JSON.stringify([person, values]);
        const ordinal = (ordinals.get(key) ?? 0) + 1;
        ordinals.set(key, ordinal);
        records.push({ person, kind, values, ordinal });
      }
    }
  }
  return records;
}

function collectRuleRecords(
  rules: DerivationRule[],
  dependencyFor: (kind: string) => DerivationRule | undefined,
  rows: readonly DatasetRow[],
  at: string,
  holder: string,
  fields: AggregableFields,
) {
  const leaves: PopulationRuleRelease[] = [];
  const evaluated = new Map<DerivationRule, Omit<SubjectRelease, "person">>();
  const collect = (rule: DerivationRule) => {
    const cached = evaluated.get(rule);
    if (cached) return cached;
    // An invalid dependency cycle cannot supply records or pass evaluation.
    const result: Omit<SubjectRelease, "person"> = { aggregate: "other", records: [] };
    evaluated.set(rule, result);
    const kinds = releaseInputKinds(rule);
    for (const kind of kinds) {
      const dependency = dependencyFor(kind);
      if (dependency) {
        result.records.push(...collect(dependency).records);
        continue;
      }
      const leaf = calculation(rule, kind);
      if (rule.inputsFrom.includes(holder))
        leaf.records = collectInputAtoms(rows, leaf.input, fields.get(kind) ?? [], at, rule);
      const directAggregate = kinds.length === 1 && "field" in rule.params;
      leaves.push({ ...leaf, output: directAggregate && rule === rules[0] });
      if (directAggregate) {
        result.aggregate = leaf.aggregate;
        if (leaf.input.field !== null) result.field = leaf.input.field;
      }
      result.records.push(...leaf.records);
    }
    result.records = [
      ...new Map(result.records.map((record) => [atomKey(record), record])).values(),
    ];
    return result;
  };
  return { rules: rules.map(collect), leaves };
}

export class LocalDatasetHolder {
  readonly gate: ServiceGate;
  private readonly rows: DatasetRow[];
  private readonly rowsByPerson = new Map<string, DatasetRow[]>();
  private readonly aggregableFields: AggregableFields;

  constructor(
    readonly options: ServiceContext & {
      key: SigningKey;
      holderState: DatasetHolderState;
      dataset: string;
      rows: DatasetRow[];
      /** Stable source IRI for each raw input kind exposed by this dataset. */
      inputSources: Readonly<z.infer<typeof datasetInputSourcesSchema>>;
      /** All installed rule sets across the holder's datasets, independent of any one grant. */
      ruleCatalogue: readonly (readonly DerivationRule[])[];
      nonce?: string;
    },
  ) {
    if (options.holderState.party !== options.identity)
      throw new Error("Dataset holder state belongs to a different party");
    this.gate = new ServiceGate({ ...options, sink: (event) => this.emitTrace(event) });
    this.aggregableFields = catalogueFields(options.ruleCatalogue);
    this.rows = z.array(datasetRowSchema).parse(structuredClone(options.rows));
    const inputSources = datasetInputSourcesSchema.parse(options.inputSources);
    for (const row of this.rows) {
      if (
        row.claims.some(
          ({ claimType }) =>
            typeof claimType !== "string" || !Object.hasOwn(inputSources, claimType),
        )
      )
        throw new Error("rule-not-accepted");
      const rows = this.rowsByPerson.get(row.person) ?? [];
      rows.push(row);
      this.rowsByPerson.set(row.person, rows);
    }
    const holderState = DatasetHolderState.shared(options.holderState);
    holderState.registerInputSources(inputSources);
    this.options = { ...options, holderState, inputSources };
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
    const { consent } = await this.checkConsent(grant);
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

  private consentFailure(
    consent: SubjectQueryConsent,
    grant: SubjectQueryGrant,
    aggregateCount?: number,
  ): ReasonCode | undefined {
    const configuration = this.options.configuration;
    const current = profileVersion(configuration, "usage-control") === "0.2";
    if (current) {
      const at = this.options.now();
      const count =
        spentConsent(
          this.options.holderState.store.load(),
          consent,
          consentKey(digestOf(consent)),
        ) + 1;
      const aggregate = grant.protocol.some(({ rules }) =>
        rules.some((rule) =>
          releaseInputKinds(rule).some((kind) => calculation(rule, kind).aggregate !== "value"),
        ),
      );
      const actions = aggregate ? (["derive", "aggregate"] as const) : (["derive"] as const);
      for (const action of actions) {
        const verdict = evaluateItemTerms(
          consent.terms as ItemTerms,
          {
            agent: grant.reader.actor,
            party: consent.reader.party,
            target: consent.subject,
            action,
            count,
            aggregateCount,
            purpose: consent.purpose,
            admittedAt: at,
            at,
          },
          undefined,
          configuration,
        );
        // The input count is only available once the holder has selected the rows.
        if (
          action === "aggregate" &&
          aggregateCount === undefined &&
          verdict.reason === "missing-context"
        )
          continue;
        if (verdict.verdict !== "pass")
          return (verdict.reason ?? "terms-not-acceptable") as ReasonCode;
      }
    }
    return acceptsConsentTerms(consent, current, grant.reader.actor)
      ? undefined
      : "terms-not-acceptable";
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
      const reason = this.consentFailure(consent, grant);
      if (reason) return { reason };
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
    else reason = this.consentFailure(consent, grant) ?? this.unavailable(grant, consent);
    if (consent)
      this.gate.record("subject-query-consent", {
        grant: digestOf(grant),
        consent: digestOf(consent),
        ...(reason ? { reason } : {}),
        ...(reason &&
          profileVersion(this.options.configuration, "usage-control") === "0.2" && {
            publicReason: subjectRefusal.reason,
          }),
      });
    return {
      consent: reason ? undefined : consent,
      reason:
        profileVersion(this.options.configuration, "usage-control") === "0.2" ? reason : undefined,
    };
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
      ) &&
      [...catalogueFields([protocol.rules])].every(([kind, fields]) =>
        fields.every((field) => this.aggregableFields.get(kind)?.includes(field)),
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
    this.gate.record("query-release-check", { ...event, gateRun });
    emit({ ...event, gateRun });
    if (reason) {
      const decision = {
        part: "outbound-gate" as const,
        kind: "decision" as const,
        outcome: "stop" as const,
        reason,
        caption: `The holder stops: ${reason}.`,
      };
      this.gate.record("query-release-decision", { ...decision, gateRun });
      emit({ ...decision, gateRun });
      return { ok: false as const, reason };
    }
    return undefined;
  }
  private emitTrace(event: TraceEventInput) {
    try {
      this.options.sink?.(event);
    } catch {
      try {
        this.gate.record("query-trace-sink-failed", { part: event.part, kind: event.kind });
      } catch {
        // Best effort: a committed answer still needs to reach the reader.
      }
    }
  }

  async query(jws: string) {
    const gateRun = nextServiceRun(this.options.ledger);
    const events: TraceEventInput[] = [];
    const emit = (event: TraceEventInput) => events.push(event);
    const requestGate = new ServiceGate({ ...this.options, sink: emit }, gateRun);
    const refuse = (reason?: ReasonCode) => {
      if (reason && profileVersion(this.options.configuration, "usage-control") === "0.2")
        this.gate.record("query-refusal", { gateRun, reason, publicReason: subjectRefusal.reason });
      this.emitTrace({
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
    if (!checked.ok) return refuse(checked.reason);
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
        return refuse("prohibited");
      }
      if (!result.ok) return refuse(result.reason);
      for (const event of events) this.emitTrace(event);
      return result;
    }

    if (r.subject !== undefined || r.coConsents !== undefined) {
      return refuse(requestGate.fail("not-authorised").reason);
    }
    this.options.holderState.prune(this.options.now());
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
    ) {
      return refuse(requestGate.fail("not-authorised").reason);
    }

    // Population queries keep their detailed release checks after request admission.
    for (const event of events) this.emitTrace(event);
    const direct = (event: TraceEventInput) => this.emitTrace(event);
    const gate = new ServiceGate({ ...this.options, sink: direct }, gateRun);
    return this.answer(gateRun, r, grant, gate, direct);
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
    const { consent, reason } = await this.checkConsent(grant);
    if (!consent)
      return requestGate.fail(reason ?? "not-authorised", reason ? "terms" : "authority");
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
    if (!instantBefore(this.options.now(), g.validUntil))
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
    const holderState = this.options.holderState;
    const state = holderState.store.load();
    const registry = holderState.load(state);
    const releases = releasesFor(registry, g.reader.party);
    const key = `query:${g.id}`;
    const prior = state.domain[key] as unknown as QueryState | undefined;
    const grantDigest = digestOf(g);
    const requestDigest = digestOf(r);
    const capKey = consent && consentKey(digestOf(consent));
    const findRule = (id: string) =>
      protocol.rules.find((rule) => rule.id === id || rule.output === id);
    const dependencyFor = (kind: string) => {
      const dependency = findRule(kind);
      return dependency && findRule(dependency.id);
    };
    const reachable: typeof protocol.rules = [];
    const visit = (rule: DerivationRule | undefined) => {
      if (!rule || reachable.includes(rule)) return;
      reachable.push(rule);
      for (const kind of queryRuleInputs(rule)) visit(dependencyFor(kind));
    };
    visit(findRule(protocol.rule));
    const leaves = reachable.flatMap((rule) =>
      releaseInputKinds(rule)
        .filter((kind) => !findRule(kind))
        .map((kind) => ({ kind, rule })),
    );
    const offeredKinds = new Set(leaves.map(({ kind }) => kind));
    const fieldDigests = Object.fromEntries(
      [...offeredKinds].map((kind) => [kind, digestOf(this.aggregableFields.get(kind) ?? [])]),
    );
    const checkHistory = (
      state: RuntimeState,
      registry: HolderRegistry,
      releases: ReaderReleases,
    ) => {
      const priorFields = releases.aggregableFields ?? {};
      if (
        !holderState.hasSourceBindings(state) ||
        historyUnavailable(registry, releases) ||
        Object.entries(fieldDigests).some(
          ([kind, digest]) => Object.hasOwn(priorFields, kind) && priorFields[kind] !== digest,
        ) ||
        (g.type === "SubjectQueryGrant" && registry.legacySubjects && !releases.populations.length)
      )
        return release("disclosure", "rule-not-accepted");
    };
    const checkCoConsents = (state: RuntimeState, registry: HolderRegistry) => {
      if (!coConsents.length) return;
      const reason = coConsentUnavailable(coConsents, state, registry, this.options.now());
      if (reason)
        return release(reason === "limit-exceeded" ? "limits-approval" : "data-terms", reason);
    };
    const missingHistory = checkHistory(state, registry, releases);
    if (missingHistory) return missingHistory;
    if (g.type === "SubjectQueryGrant" && consent && capKey) {
      const unavailable = this.unavailable(g, consent, registry);
      if (unavailable) return required(release("data-terms", unavailable));
      if (
        spentConsent(state, consent, capKey) + holderState.pending(capKey).size >=
        consent.maxAnswers
      )
        return required(release("limits-approval", "limit-exceeded"));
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
      const at = this.options.now();
      const inputTime = (asOf: unknown) => (typeof asOf === "string" ? asOf : at);
      const coverage = collectRuleRecords(
        reachable,
        dependencyFor,
        selected,
        at,
        this.options.identity,
        this.aggregableFields,
      );
      if (
        !coverage.leaves.length ||
        (g.type === "SubjectQueryGrant" &&
          (selected.some((row) => row.person !== subject) ||
            coverage.leaves.some(
              ({ records }) => !records.length || records.some(({ person }) => person !== subject),
            )))
      )
        return required(release("disclosure", "prohibited"));
      const candidate: ReleaseCandidate =
        g.type === "SubjectQueryGrant"
          ? { known: [{ person: subject, ...required(coverage.rules[0]) }] }
          : { minimumPeople: g.minimumPeople, rules: coverage.leaves };
      const offered = (input: RecordInput) =>
        offeredKinds.has(input.kind)
          ? coConsents.flatMap(({ consent }) =>
              collectInputAtoms(
                this.subjectRows(consent.subject),
                input,
                this.aggregableFields.get(input.kind) ?? [],
                at,
              ),
            )
          : [];
      const checkBasis = (registry: HolderRegistry, releases: ReaderReleases) => {
        const basis = releaseBasis(
          releases,
          candidate,
          excludedPeople(registry, releases),
          offered,
        );
        if (!basis) return { refusal: required(release("disclosure", "rule-not-accepted")) };
        const charged = coConsents.filter(({ consent }) => basis.reliedOn.has(consent.subject));
        if (charged.some((entry) => digestOf(entry.consent.terms) !== digestOf(consent?.terms)))
          return { refusal: required(release("data-terms", "terms-not-acceptable")) };
        return { ...basis, charged };
      };
      const checkDisclosure = () => {
        const checked = checkBasis(registry, releases);
        if (checked.refusal) return checked.refusal;
        if (
          g.type === "QueryGrant" &&
          coverage.leaves.some(({ records }) => distinctPeople(records).size < g.minimumPeople)
        )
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
          ...(profileVersion(this.options.configuration, "usage-control") === "0.2" && {
            admittedAt: at,
          }),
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
        configuration: this.options.configuration,
        rules: protocol.rules,
        rule: protocol.rule,
        memory,
        task,
        subject,
        deriver: this.options.identity,
        at,
        purpose: g.purpose,
        assurance: "by-source",
        sumContributionsExactly: true,
      });
      if (!evaluated.ok) return required(release("evidence", evaluated.reason));
      // One source-private snapshot commitment, never per-person rows or identifiers.
      const statement = evaluated.statement,
        derivation = statement.derivation as JsonObject;
      if (coConsents.length) {
        const rules = reachable.map(digestOf);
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
        period: g.type === "SubjectQueryGrant" ? (statement.period ?? null) : null,
        currency: g.type === "SubjectQueryGrant" ? (statement.currency ?? null) : null,
        validUntil: null,
      }));
      derivation.chain = [];
      derivation.basis = (derivation.inputs as JsonObject[]).map(() => "recorded-by-authority");
      derivation.queryGrant = digestOf(g);
      derivation.query = count;
      if (g.type === "SubjectQueryGrant") derivation.subjectConsent = digestBytes(g.consent);
      statement.terms = (consent &&
      profileVersion(this.options.configuration, "usage-control") === "0.2"
        ? answerTerms(consent)
        : (consent?.terms ?? inputTerms)) as unknown as JsonObject;
      release("evidence");
      const answer = await signStatement(this.options.key, TYP.statement, statement);
      // Signing yields to other queries. Recheck and record against one snapshot before replying.
      const latest = holderState.store.load();
      const latestRegistry = holderState.load(latest);
      const latestReleases = releasesFor(latestRegistry, g.reader.party);
      const unavailable =
        g.type === "SubjectQueryGrant" && consent
          ? this.unavailable(g, consent, latestRegistry)
          : instantBefore(this.options.now(), g.validUntil)
            ? undefined
            : "expired";
      if (unavailable) return required(release("data-terms", unavailable));
      const historyRefusal = checkHistory(latest, latestRegistry, latestReleases);
      if (historyRefusal) return historyRefusal;
      const checked = checkBasis(latestRegistry, latestReleases);
      if (checked.refusal) return checked.refusal;
      if ("known" in candidate && consent && capKey) {
        const committed = (latest.domain[key] as unknown as QueryState | undefined) ?? stored;
        const spent = spentConsent(latest, consent, capKey);
        // Distinct in-flight requests might bind a previously unused identifier differently.
        if (committed.grantDigest !== grantDigest)
          return required(release("data-terms", "purpose-not-permitted"));
        if (spent >= consent.maxAnswers || committed.count >= g.relatedQueryCap)
          return required(release("limits-approval", "limit-exceeded"));
        const refused = checkCoConsents(latest, latestRegistry);
        if (refused) return refused;
        if (
          g.type === "SubjectQueryGrant" &&
          profileVersion(this.options.configuration, "usage-control") === "0.2"
        ) {
          for (const c of [consent, ...checked.charged.map((entry) => entry.consent)]) {
            const inputs = new Set(
              coverage.leaves.flatMap(({ records }) =>
                records.filter((record) => record.person === c.subject).map(atomKey),
              ),
            ).size;
            const failure = this.consentFailure(c, g, inputs);
            if (failure) return required(release("data-terms", failure));
          }
        }
        committed.count++;
        committed.sequence = Math.max(count, committed.sequence ?? 0);
        committed.requests[r.id] = requestDigest;
        latest.domain[key] = committed as unknown as Json;
        latest.domain[capKey] = { count: spent + 1 };
        latestReleases.known = mergeReleases(latestReleases.known, [
          ...candidate.known,
          ...checked.newlyKnown,
        ]);
        if (checked.newlyConsented.length)
          latestReleases.coConsented = mergeReleases(
            latestReleases.coConsented ?? [],
            checked.newlyConsented,
          );
        if (checked.newlyExcluded.size)
          latestReleases.excludedPeople = [
            ...new Set([...(latestReleases.excludedPeople ?? []), ...checked.newlyExcluded]),
          ];
        for (const { consent, digest } of checked.charged) {
          const coCapKey = consentKey(digest);
          latest.domain[coCapKey] = { count: spentConsent(latest, consent, coCapKey) + 1 };
        }
        this.gate.record("query-counted", {
          grant: g.id,
          count: committed.count,
          request: requestDigest,
        });
      } else if ("rules" in candidate) {
        if (latestReleases.populations.length >= maxPopulationReleases)
          return required(release("limits-approval", "limit-exceeded"));
        latestReleases.populations.push(candidate);
      }
      latestReleases.aggregableFields = { ...latestReleases.aggregableFields, ...fieldDigests };
      latestRegistry.readers[g.reader.party] = latestReleases;
      this.gate.record("query-answer", { gateRun, grant: g.id, answerDigest: digestOf(statement) });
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

/** Consent counts constrain the holder's releases, never the reader's use. */
function answerTerms({ terms, reader, purpose, validUntil, subject }: SubjectQueryConsent) {
  const { policy } = terms;
  const answerRule = <T extends { target?: string; constraints?: { leftOperand: string }[] }>(
    rule: T,
  ) => {
    const { target, ...rest } = rule;
    return {
      ...rest,
      ...(target !== subject && target !== undefined && { target }),
      ...(rule.constraints?.some((c) => c.leftOperand === "count") && {
        constraints: rule.constraints.filter((c) => c.leftOperand !== "count"),
      }),
    };
  };
  const permissions = policy.permissions ?? [];
  const output = {
    ...policy,
    ...(policy.prohibitions && { prohibitions: policy.prohibitions.map(answerRule) }),
    ...(policy.obligations && { obligations: policy.obligations.map(answerRule) }),
  };
  if (permissions.some((rule) => rule.action === "use"))
    return { policy: { ...output, permissions: permissions.map(answerRule) } };
  const grant: NativePolicy = {
    id: policy.id,
    assignee: reader.party,
    assigner: subject,
    permissions: [
      {
        type: "permission",
        action: "use",
        constraints: [
          { leftOperand: "purpose", operator: "eq", rightOperand: purpose },
          { leftOperand: "dateTime", operator: "lteq", rightOperand: validUntil },
        ],
      },
    ],
  };
  return { policy: { ...output, ...policyFromStore(policyDataset(grant), grant.id) } };
}

function acceptsConsentTerms(
  consent: SubjectQueryConsent,
  validated: boolean,
  actor: string,
): boolean {
  const { terms, purpose, reader } = consent;
  const assignee = terms.policy.assignee;
  if (
    !validated &&
    [terms.policy.permissions, terms.policy.prohibitions, terms.policy.obligations].some((rules) =>
      rules?.some((rule) => rule.constraints?.some((c) => c.datatype !== undefined)),
    )
  )
    return false;
  return (
    (!assignee || assignee === reader.party || (validated && assignee === actor)) &&
    (validated || !unsupportedTerms(terms as ItemTerms)) &&
    acceptsOfferedTerms(terms as ItemTerms, [purpose]) &&
    (terms.policy.permissions ?? []).every(
      (rule) =>
        (!rule.assignee ||
          rule.assignee === reader.party ||
          (validated && rule.assignee === actor)) &&
        (rule.action === "use" ||
          (validated &&
            ["derive", "aggregate", "http://www.w3.org/ns/odrl/2/derive"].includes(rule.action)) ||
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
