// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
import { z } from "zod";
import { digestOf, isIri } from "../core/canonical.js";
import { iso as instant, instantAtOrBefore, instantBefore, isIsoInstant } from "../core/schema.js";
import type { FixedJointSession, JointProtocol } from "../derive/verifiers.js";
import type { GateContext, RelianceProfile } from "../gates/common.js";

const iri = z.string().refine(isIri);
const name = z.string().min(1);
const digest = z.string().regex(/^sha-256:[0-9a-f]{64}$/);
const terms = z.record(z.string(), z.json());
const observationSchema = z.object({
  subject: z.unknown(),
  asOf: z.unknown(),
  validUntil: z.unknown().optional(),
});
const inputMetadataSchema = z.object({
  id: name,
  method: name,
  asOf: instant,
  validUntil: instant.nullish(),
  currency: name.nullish(),
  terms: terms.nullish(),
});

export const jointQuestionSchema = z.strictObject({
  rule: iri,
  receiver: iri,
  purpose: iri,
  subject: iri,
  item: name,
  notBefore: instant.optional(),
});
export type JointQuestion = z.infer<typeof jointQuestionSchema>;
export const JOINT_INPUT_ATTESTATION = "joint.input-attestation";
/** The completeness statement's kind, method, time and expiry, checked like any input (DER-14c). */
const completenessMetadataSchema = z.object({
  claimType: name,
  method: name,
  asOf: instant,
  validUntil: instant.nullish(),
});
const completenessSchema = z.strictObject({
  ...completenessMetadataSchema.shape,
  validUntil: instant.optional(),
  digest,
});
const attestationBodySchema = z.strictObject({
  issuer: iri,
  subject: iri,
  claimType: z.literal(JOINT_INPUT_ATTESTATION),
  method: name,
  asOf: instant,
  /** The earliest expiry among the attested inputs, when any input has one. */
  validUntil: instant.optional(),
  value: z.strictObject({
    sessionId: name,
    question: digest,
    party: iri,
    item: name,
    commitment: digest,
    currency: name.nullable(),
    completeness: completenessSchema.nullable(),
    terms,
  }),
});
const attestationSchema = attestationBodySchema.extend({ id: name });
type Attestation = z.infer<typeof attestationSchema>;
export type UnsignedJointAttestation = z.infer<typeof attestationBodySchema>;
export type JointContributions = Parameters<JointProtocol["verifyOutcome"]>[0]["contributions"];

export type JointPolicy = NonNullable<GateContext["acceptedJoint"]>[number];

export function jointPolicy(gate: Pick<GateContext, "acceptedJoint">, fixed: FixedJointSession) {
  const question = fixed.question;
  if (!question) return undefined;
  return gate.acceptedJoint?.find(
    (entry) =>
      entry.rule === fixed.rule &&
      entry.method === fixed.method &&
      entry.purposes.includes(fixed.purpose) &&
      entry.item === question.item,
  );
}

/** The statement kinds a holder's policy maps to the item of a joint question (DA-8). */
export function jointInputKinds(entry: Pick<JointPolicy, "inputKinds"> | undefined) {
  return entry?.inputKinds ?? { count: "joint.count", sum: "joint.sum" };
}

export function jointMethodOrder(profile: RelianceProfile | undefined, item: string) {
  return (
    profile?.rules.find(({ claimType }) =>
      claimType.endsWith(".*") ? item.startsWith(claimType.slice(0, -1)) : claimType === item,
    )?.methods ?? []
  );
}

/**
 * Profiles list accepted methods strongest first. Unlisted methods rank below accepted ones.
 * With `strict`, two different methods tied at the weakest rank (both unlisted) give no
 * answer: the suite has no normative default order to break the tie, and a name order would
 * let a self-reported input hide behind a stronger method (60-28c L2).
 */
function weakest(methods: readonly string[], order: readonly string[], strict = false) {
  const rank = (method: string) => {
    const index = order.indexOf(method);
    return index === -1 ? order.length : index;
  };
  const sorted = [...new Set(methods)].sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  if (strict && sorted.length > 1 && rank(sorted[0]!) === rank(sorted[1]!)) return undefined;
  return sorted[0];
}

function earliest(times: readonly (string | null | undefined)[]) {
  return times
    .filter((time): time is string => typeof time === "string")
    .sort((a, b) => {
      if (instantBefore(a, b)) return -1;
      if (instantBefore(b, a)) return 1;
      return a.localeCompare(b);
    })[0];
}

function inheritedTerms(
  inputs: readonly { target: string; terms: z.infer<typeof terms> | null }[],
) {
  return {
    policy: { id: `urn:derived-terms:${digestOf(inputs).slice(8)}` },
    inherited: [...inputs],
  };
}

/**
 * A holder's own check of a fact against the fixed question: the subject, the `notBefore`
 * floor and, given the current time, the fact's expiry. An expiry that is not an offset
 * instant always fails.
 */
export function jointInputFailure(facts: readonly unknown[], question: JointQuestion, at?: string) {
  const observations = facts.map((fact) => observationSchema.safeParse(fact).data);
  if (observations.some((fact) => fact?.subject !== question.subject)) return "subject";
  if (
    observations.some(
      (fact) =>
        !isIsoInstant(fact?.asOf) ||
        (question.notBefore !== undefined && !instantAtOrBefore(question.notBefore, fact?.asOf)),
    )
  )
    return "notBefore";
  if (
    observations.some(
      (fact) =>
        fact?.validUntil !== undefined &&
        fact.validUntil !== null &&
        (!isIsoInstant(fact.validUntil) ||
          (at !== undefined && instantAtOrBefore(fact.validUntil, at))),
    )
  )
    return "validUntil";
  return undefined;
}

export function buildAttestation(
  facts: readonly unknown[],
  fixed: FixedJointSession,
  contribution: JointContributions[number],
  completeness: unknown,
  methodOrder: readonly string[],
): UnsignedJointAttestation | undefined {
  const inputs = z.array(inputMetadataSchema).safeParse(facts).data;
  if (!inputs) return undefined;
  const asOf = earliest(inputs.map((fact) => fact.asOf));
  const method = weakest(
    inputs.map((fact) => fact.method),
    methodOrder,
    true,
  );
  const validUntil = earliest(inputs.map((fact) => fact.validUntil));
  const currencies = new Set(inputs.map((fact) => fact.currency ?? null));
  if (!asOf || !method || currencies.size !== 1) return undefined;
  const reference = completenessMetadataSchema.safeParse(completeness).data;
  const commitment = digestOf(contribution);
  const party = contribution.party;
  return attestationBodySchema.safeParse({
    issuer: party,
    subject: fixed.question.subject,
    claimType: JOINT_INPUT_ATTESTATION,
    method,
    asOf,
    ...(validUntil ? { validUntil } : {}),
    value: {
      sessionId: fixed.session.sessionId,
      question: digestOf(fixed.question),
      party,
      item: fixed.question.item,
      commitment,
      currency: currencies.values().next().value,
      completeness: reference
        ? {
            claimType: reference.claimType,
            method: reference.method,
            asOf: reference.asOf,
            ...(reference.validUntil ? { validUntil: reference.validUntil } : {}),
            digest: digestOf(completeness),
          }
        : null,
      terms: inheritedTerms(inputs.map((fact) => ({ target: fact.id, terms: fact.terms ?? null }))),
    },
  }).data;
}

export function attestationMatches(
  claim: unknown,
  fixed: FixedJointSession,
  contribution: JointContributions[number],
  party: string,
): Attestation | undefined {
  const parsed = attestationSchema.safeParse(claim);
  if (!parsed.success) return undefined;
  const statement = parsed.data;
  const value = statement.value;
  return statement.issuer === party &&
    statement.subject === fixed.question.subject &&
    !jointInputFailure([statement], fixed.question) &&
    value.party === party &&
    value.sessionId === fixed.session.sessionId &&
    value.question === digestOf(fixed.question) &&
    value.item === fixed.question.item &&
    value.commitment === digestOf(contribution)
    ? statement
    : undefined;
}

export type AttestationCheck =
  | { ok: true; attestations: Attestation[] }
  | { ok: false; partyAtFault?: string; detail: string };
export type VerifyAttestations = (
  fixed: FixedJointSession,
  contributions: JointContributions,
  attestations: unknown,
) => Promise<AttestationCheck>;

export function attestedQuality(
  attestations: readonly Attestation[],
  methodOrder: readonly string[],
) {
  const asOf = earliest(attestations.map((a) => a.asOf));
  const basis = weakest(
    attestations.map((a) => a.method),
    methodOrder,
  );
  const currencies = new Set(attestations.map((a) => a.value.currency));
  if (!asOf || !basis || currencies.size !== 1) return undefined;
  const currency = attestations[0]!.value.currency;
  const inputs = attestations.map(({ issuer, method, asOf, validUntil, value }) => ({
    id: value.commitment,
    digest: value.commitment,
    issuer,
    claimType: value.item,
    method,
    asOf,
    period: null,
    currency: value.currency,
    validUntil: validUntil ?? null,
  }));
  const completeness = attestations.flatMap(({ issuer, value }) =>
    value.completeness ? [{ issuer, ...value.completeness }] : [],
  );
  // Like an ordinary derivation, the result expires with its first input or completeness reference.
  const validUntil = earliest([
    ...attestations.map((a) => a.validUntil),
    ...completeness.map((reference) => reference.validUntil),
  ]);
  const terms = inheritedTerms(
    attestations.map(({ value }) => ({ target: value.commitment, terms: value.terms })),
  );
  return {
    inputs,
    asOf,
    basis: [basis],
    currency,
    completeness,
    terms,
    ...(validUntil ? { validUntil } : {}),
  };
}
