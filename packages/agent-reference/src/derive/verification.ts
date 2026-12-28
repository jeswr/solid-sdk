// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 4)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 5)
/** Source-phase checks for opaque proofs and joint evidence. No prover-supplied policy. */
import { digestOf } from "../core/canonical.js";
import { instantAtOrBefore } from "../core/schema.js";
import type { JsonObject } from "../core/types.js";
import type { GateContext } from "../gates/common.js";
import { fitnessOf } from "../gates/quality.js";
import { jointOutcomePayloadSchema } from "../mechanisms/joint.js";
import {
  attestedQuality,
  jointMethodOrder,
  jointPolicy,
  type VerifyAttestations,
} from "../mechanisms/joint-attestation.js";
import { StatementQualityNode } from "../model/quality.js";
import { queryVerificationMethod } from "../model/sparq-query.js";
import { queryPolicyOptions, SPARQ_ZK_QUERY } from "./adapters/sparq-zk-query.js";
import {
  resultPolicy,
  resultPublicKey,
  resultSupportsSubject,
  SPARQ_ZK_RESULT,
  trustMember,
} from "./adapters/sparq-zk-result.js";
import {
  type admittedResultPolicy,
  issuedResultIssuerKeys,
  resultRequestPolicy,
  resultStatusPublisherPins,
} from "./result-trust.js";
import { type DerivationRule, isBooleanRule, queryFor, ruleInputs } from "./rules.js";
import type {
  FixedJointSession,
  JointOutcome,
  ProofBinds,
  ResultStatusPublisher,
  StoredDerivedRequest,
} from "./verifiers.js";

// Claims are held across every asynchronous verifier and source check.
const inFlight = new WeakSet<object>();

/** A non-compute-only slot may also commit zero. This count is an upper bound. */
export function contributorUpperBound(
  fixed: FixedJointSession,
  verified?: readonly string[],
): number {
  const parties = verified && new Set(verified);
  const roster = (fixed.session.roster ?? []) as JsonObject[];
  return new Set(
    roster.flatMap(({ party, computeOnly }) =>
      typeof party === "string" && computeOnly !== true && (!parties || parties.has(party))
        ? [party]
        : [],
    ),
  ).size;
}

/** Bare outcome messages (including refusals) also verify before handler/core admission. */
export async function verifyJointMessageOutcome(
  gate: GateContext,
  payload: unknown,
  verifyAttestations: VerifyAttestations,
  acceptsSource: (issuer: string, kind: string, subject: string) => boolean,
  purpose?: string,
  at?: string,
  event?: (step: DerivationStep) => void,
): Promise<{ ok: boolean; reason?: string; detail?: string; partyAtFault?: string }> {
  const value = jointOutcomePayloadSchema.safeParse(payload).data;
  if (!value) return { ok: false, reason: "derivation-not-verified" };
  const fixed = gate.fixedJointSessions?.[value.sessionId];
  const protocol = fixed && gate.jointProtocols?.get(fixed.method);
  if (!fixed?.question || !protocol) return { ok: false, reason: "source-not-accepted" };
  const accepted = jointPolicy(gate, fixed);
  if (!accepted || (purpose !== undefined && purpose !== fixed.purpose))
    return { ok: false, reason: "method-not-accepted" };
  if (fixed.outcomeConsumed || inFlight.has(fixed)) return { ok: false, reason: "replay-conflict" };
  inFlight.add(fixed);
  try {
    const checked = await protocol.verifyOutcome({
      session: fixed.session,
      outcome: value.outcome,
      contributions: value.contributions,
    });
    if (!checked.ok)
      return {
        ok: false,
        reason: "derivation-not-verified",
        detail: `${checked.reason}; check: ${checked.check ?? "unknown"}; roster index: ${checked.index ?? "unknown"}; party at fault: ${checked.partyAtFault ?? "unknown"}`,
      };
    const attestations = await verifyAttestations(fixed, value.contributions, value.attestations);
    if (!attestations.ok)
      return {
        ok: false,
        reason: "derivation-not-verified",
        detail: attestations.detail,
        partyAtFault: attestations.partyAtFault,
      };
    if (!["below-minimum-group", "too-few-contributors"].includes(value.outcome.type)) {
      if (contributorUpperBound(fixed, checked.contributors) < accepted.minimumContributors)
        return {
          ok: false,
          reason: "derivation-not-verified",
          detail:
            "The number of verified contributors with inputs is below the receiver's minimum.",
        };
      const quality = checkedJointQuality(
        gate,
        fixed,
        attestations.attestations,
        accepted.completeness,
        (issuer, kind) => acceptsSource(issuer, kind, fixed.question.subject),
        at,
        event,
      );
      if (!quality.ok) return quality;
    }
    fixed.outcomeConsumed = true;
    gate.saveDerivationState?.();
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "derivation-not-verified",
      detail: "Outcome verifier refused the message.",
    };
  } finally {
    inFlight.delete(fixed);
  }
}

export interface DerivationStep {
  clause: string;
  ok: boolean;
  reason: string;
  text: string;
  resolution?: import("../trust/resolver.js").Resolution;
}
function checkedJointQuality(
  gate: GateContext,
  fixed: FixedJointSession,
  attestations: Parameters<typeof attestedQuality>[0],
  completeness: string | undefined,
  acceptsSource: (issuer: string, kind: string) => boolean,
  at: string | undefined,
  event?: (step: DerivationStep) => void,
) {
  const step = (clause: string, ok: boolean, reason: string, text: string) => {
    event?.({ clause, ok, reason: ok ? "source-accepted" : reason, text });
    return ok;
  };
  const fail = (reason: string) => ({ ok: false as const, reason });
  let sourcesOk = true;
  for (const { issuer, value } of attestations) {
    if (
      !step(
        "DER-18",
        acceptsSource(issuer, value.item),
        "source-not-authoritative",
        `${issuer} must be an accepted source for ${value.item} about the question's subject.`,
      )
    )
      sourcesOk = false;
  }
  if (!sourcesOk) return fail("source-not-authoritative");
  const quality = attestedQuality(
    attestations,
    jointMethodOrder(gate.reliance, fixed.question.item),
  );
  if (!quality) {
    step(
      "DER-14c",
      false,
      "derivation-not-verified",
      "The input attestations must agree on currency or unit.",
    );
    return fail("derivation-not-verified");
  }
  if (
    completeness &&
    attestations.some(({ value }) => value.completeness?.claimType !== completeness)
  ) {
    step(
      "DER-25",
      false,
      "completeness-not-established",
      "A holder did not attest the required completeness claim.",
    );
    return fail("completeness-not-established");
  }
  if (completeness) {
    let completeSources = true;
    for (const { issuer } of attestations) {
      if (
        !step(
          "DER-25",
          acceptsSource(issuer, completeness),
          "completeness-not-established",
          `${issuer} must be accepted to attest ${completeness} about the question's subject.`,
        )
      )
        completeSources = false;
    }
    if (!completeSources) return fail("completeness-not-established");
    // The reference is checked like any input: the question's floor, then age, method and
    // expiry under the receiver's profile for its kind. No time to judge by fails closed.
    const floor = fixed.question.notBefore;
    for (const { issuer, value } of attestations) {
      const reference = value.completeness;
      const fitness =
        reference &&
        at !== undefined &&
        (floor === undefined || instantAtOrBefore(floor, reference.asOf))
          ? fitnessOf(
              StatementQualityNode.from({
                claimType: reference.claimType,
                method: reference.method,
                asOf: reference.asOf,
                ...(reference.validUntil ? { validUntil: reference.validUntil } : {}),
              }),
              gate.reliance,
              at,
            )
          : { verdict: "fail" as const, reason: at === undefined ? undefined : "stale-data" };
      if (fitness.verdict !== "pass") {
        const reason =
          fitness.verdict === "fail" && fitness.reason
            ? fitness.reason
            : "completeness-not-established";
        step(
          "DER-14c",
          false,
          reason,
          `${issuer}'s ${completeness} reference must be at or after the question's floor and fit under the profile for its kind.`,
        );
        return fail(reason);
      }
    }
  }
  return { ok: true as const, quality };
}

export function opaqueDerivation(statement: JsonObject): boolean {
  const d = statement.derivation as JsonObject | undefined;
  return !!d && (!!d.proof || d.assurance === "joint" || d.assurance === "proved");
}
export function proofRequestPolicy(
  gate: GateContext,
  rule: DerivationRule,
  subject: string,
  accepted: (issuer: string, kind: string) => boolean,
): Pick<StoredDerivedRequest, "policy" | "resultStatusPublishers"> {
  const kinds = ruleInputs(rule);
  const sources = rule.inputsFrom.map((source) => gate.sourceAliases?.[source] ?? source);
  if (
    gate.proofSystems?.get(SPARQ_ZK_QUERY.method)?.kind === "real" &&
    gate.acceptedProofs?.some(
      (entry) => entry.rule === rule.id && entry.method === SPARQ_ZK_QUERY.method,
    )
  ) {
    const dataset = gate.queryProofPolicies?.find(
      (d) => d.rule === rule.id && d.subject === subject,
    );
    if (!dataset) throw new Error("No verifier-pinned query dataset for the requested subject");
    const members = dataset.coverage.flatMap(({ issuer, key, claimTypes }) => {
      const parsed = resultPublicKey.safeParse(key);
      return parsed.success &&
        sources.includes(issuer) &&
        kinds.some((kind) => claimTypes.includes(kind) && accepted(issuer, kind))
        ? [{ issuer, verificationMethod: queryVerificationMethod(issuer), ...parsed.data }]
        : [];
    });
    if (!members.length) throw new Error("No trusted query issuer for the rule");
    return {
      policy: {
        ...queryPolicyOptions.parse(dataset.policy),
        trustedIssuers: [...new Set(members.map(({ publicKey }) => publicKey))],
        trustMembers: [...new Map(members.map((member) => [digestOf(member), member])).values()],
      },
    };
  }
  if (
    gate.proofSystems?.get(SPARQ_ZK_RESULT.method)?.kind === "real" &&
    gate.acceptedProofs?.some(
      (entry) => entry.rule === rule.id && entry.method === SPARQ_ZK_RESULT.method,
    )
  )
    return resultRequestPolicy(gate, sources, (issuer, claimTypes) =>
      kinds.every((kind) => claimTypes.includes(kind) && accepted(issuer, kind)),
    );
  return {
    policy: {
      issuerKeys: (gate.proofIssuerKeys ?? [])
        .filter((k) =>
          kinds.some((kind) => k.claimTypes.includes(kind) && accepted(k.issuer, kind)),
        )
        .map((k) => k.key),
      claims: Object.fromEntries(
        kinds.map((kind) => [
          kind,
          (gate.proofIssuerKeys ?? [])
            .filter((k) => k.claimTypes.includes(kind) && accepted(k.issuer, kind))
            .map((k) => k.key),
        ]),
      ),
      status: gate.proofStatusPolicy ?? {},
      ...(gate.proofDatasets?.find((d) => d.rule === rule.id)
        ? { dataset: gate.proofDatasets.find((d) => d.rule === rule.id) as unknown as JsonObject }
        : {}),
    },
  };
}

function issuedProofIssuers(
  gate: GateContext,
  method: string,
  issuedPolicy: unknown,
  presentation: unknown,
  sources: readonly string[],
): readonly string[] {
  const pins = gate.proofIssuerKeys ?? [];
  const policy = (
    issuedPolicy && typeof issuedPolicy === "object" && !Array.isArray(issuedPolicy)
      ? issuedPolicy
      : {}
  ) as JsonObject;
  if (method === SPARQ_ZK_RESULT.method) {
    // Result-proof slots are public inputs authenticated by the verifier. For this precheck
    // they only select which of the receiver's issued authorities to consult.
    const issued = resultPolicy.safeParse(policy).data;
    if (!issued) return [];
    const usedKeys = issuedResultIssuerKeys(issued.trustedIssuers, presentation);
    if (issued.trustMembers)
      return issued.trustMembers.filter((m) => usedKeys.has(m.publicKey)).map((m) => m.issuer);
    return pins
      .filter(({ key }) => {
        const parsed = resultPublicKey.safeParse(key).data;
        return parsed && usedKeys.has(parsed.publicKey);
      })
      .map(({ issuer }) => issuer);
  }
  if (Array.isArray(policy.trustMembers))
    return policy.trustMembers.flatMap((value) => {
      const member = trustMember.safeParse(value).data;
      return member ? [member.issuer] : [];
    });
  // An opaque method with alternative issuers must report which keys the proof used.
  const issuedKeys = Array.isArray(policy.issuerKeys)
    ? new Set(policy.issuerKeys.map(digestOf))
    : undefined;
  const candidates = new Set(
    issuedKeys
      ? pins
          .filter(({ issuer, key }) => sources.includes(issuer) && issuedKeys.has(digestOf(key)))
          .map(({ issuer }) => issuer)
      : sources,
  );
  return candidates.size === 1 ? [...candidates] : [];
}

export async function verifyOpaqueDerivation(input: {
  statement: JsonObject;
  /** Party bound to the authenticated actor key for this statement. */
  signerParty?: string;
  gate: GateContext;
  purpose: string;
  /** The receiver's current time, for the completeness reference's fitness (DER-14c). */
  at?: string;
  now?: () => string;
  evaluator?: string;
  receiver?: string;
  acceptsSource: (issuer: string, kind: string) => boolean;
  checkResultMetadata?: (
    policy: unknown,
    presentation: unknown,
    publisherPins: readonly ResultStatusPublisher[],
  ) => ReturnType<typeof admittedResultPolicy>;
  verifyAttestations?: VerifyAttestations;
  event: (step: DerivationStep) => void;
}): Promise<
  | {
      ok: true;
      statement: JsonObject;
      reportedBySubject?: boolean;
      verifiedCondition?: false;
      /** Makes the request usable again when a later check keeps the statement out of memory. */
      release: () => void;
    }
  | { ok: false; reason: string }
> {
  const { statement: s, gate, purpose, event } = input;
  const consume = (used: { consumed?: boolean }) => {
    used.consumed = true;
    gate.saveDerivationState?.();
    return () => {
      used.consumed = false;
      gate.saveDerivationState?.();
    };
  };
  const d = s.derivation as JsonObject;
  const step = (clause: string, ok: boolean, reason: string, text: string) => {
    event({ clause, ok, reason: ok ? "source-accepted" : reason, text });
    return ok;
  };
  const fail = (reason: string) => ({ ok: false as const, reason });
  const rule = gate.rules?.find(
    (r) => r.id === d.rule && digestOf(r) === d.ruleDigest && r.output === s.claimType,
  );
  if (
    !step(
      "DER-6",
      !!rule && rule.assurances.includes(String(d.assurance) as "proved"),
      "rule-not-accepted",
      "The receiver accepts this rule identifier, digest, output and assurance.",
    )
  )
    return fail("rule-not-accepted");
  if (!rule) return fail("rule-not-accepted");
  const proof = d.proof as JsonObject | undefined,
    joint = d.joint as JsonObject | undefined;
  const method = String(proof?.method ?? joint?.method ?? "");
  const holder = gate.attestedDerivers?.some(
    (a) => a.deriver === d.deriver && a.rule === rule.id && a.purposes.includes(purpose),
  );
  const proofEntry = gate.acceptedProofs?.find(
    (a) =>
      a.rule === rule.id &&
      a.method === method &&
      a.assurance === d.assurance &&
      a.purposes.includes(purpose),
  );
  const fixed =
    gate.fixedJointSessions?.[String((joint?.session as JsonObject | undefined)?.sessionId ?? "")];
  const jointEntry = fixed?.question && jointPolicy(gate, fixed);
  const verifier = gate.proofSystems?.get(method),
    protocol = gate.jointProtocols?.get(method);
  const realQuery = method === SPARQ_ZK_QUERY.method && verifier?.kind === "real";
  const realResult = method === SPARQ_ZK_RESULT.method && verifier?.kind === "real";
  const booleanQuery = realQuery && isBooleanRule(rule);
  const resultSubject = realResult && isBooleanRule(rule);
  const methodAccepted =
    d.assurance === "joint"
      ? !!protocol && !!jointEntry
      : !!verifier && (!!proofEntry || (!booleanQuery && d.assurance === "attested" && !!holder));
  if (
    !step(
      "DER-16",
      methodAccepted,
      "method-not-accepted",
      "The receiver has a verifier and accepts the named method for this rule and purpose.",
    )
  )
    return fail("method-not-accepted");
  const request = gate.derivedRequests?.[String(proof?.nonce ?? "")];
  const acceptedAssurances =
    d.assurance === "joint" ? fixed?.assurances : (request?.assurances ?? rule.assurances);
  if (
    !step(
      "DER-16",
      !!acceptedAssurances?.includes(String(d.assurance) as "proved"),
      "assurance-insufficient",
      "The stated assurance is one this receiver requested.",
    )
  )
    return fail("assurance-insufficient");
  if (d.deriver !== s.issuer || s.method !== "derived" || d.outputDigest !== digestOf(s.value)) {
    step(
      "DER-17",
      false,
      "derivation-not-verified",
      "The output and deriver must match the signed statement.",
    );
    return fail("derivation-not-verified");
  }
  const now = () => input.now?.() ?? input.at ?? String(d.at);
  // Only attested assurance relies on the deriver's signature for source authority.
  const attesterBlocked = () => {
    if (d.assurance !== "attested") return false;
    const resolution = gate.resolver?.resolveAuthorityBlock(
      [String(s.issuer), input.signerParty],
      now(),
      (party) =>
        `May the receiver rely on ${gate.name?.(party) ?? party} to attest this derived statement?`,
    );
    if (!resolution) return false;
    event({
      clause: "DER-18",
      ok: false,
      reason: "source-not-authoritative",
      text: "The receiver cannot rely on the blocked deriver's signature.",
      resolution,
    });
    return true;
  };
  if (attesterBlocked()) return fail("source-not-authoritative");
  if (d.assurance === "joint" && joint && fixed && protocol && jointEntry) {
    if (fixed.consumed || inFlight.has(fixed)) return fail("replay-conflict");
    inFlight.add(fixed);
    try {
      if (
        !step(
          "DER-14d",
          !!joint.question &&
            digestOf(joint.question) === digestOf(fixed.question) &&
            s.subject === fixed.question.subject &&
            (input.receiver === undefined || input.receiver === fixed.question.receiver),
          "derivation-not-verified",
          "The signed result preserves the session's fixed question and subject.",
        )
      )
        return fail("derivation-not-verified");
      const same =
        fixed.method === method &&
        fixed.rule === rule.id &&
        fixed.purpose === purpose &&
        digestOf(fixed.session) === digestOf(joint.session) &&
        fixed.ruleDigest === (joint.session as JsonObject).ruleDigest &&
        joint.assumption === protocol.assumption &&
        digestOf(joint.parties) ===
          digestOf(((fixed.session.roster ?? []) as JsonObject[]).map((p) => p.party));
      const contributions = Array.isArray(joint.contributions)
        ? (joint.contributions as JsonObject[])
        : [];
      let checked: Awaited<ReturnType<typeof protocol.verifyOutcome>>;
      try {
        checked = await protocol.verifyOutcome({
          session: fixed.session,
          outcome: joint.outcome as unknown as JointOutcome,
          contributions,
        });
      } catch {
        checked = { ok: false, reason: "verifier failed" };
      }
      const outcome = joint.outcome as unknown as JointOutcome;
      const released =
        outcome?.type === "threshold-verdict"
          ? outcome.verdict
          : outcome?.type === "release"
            ? fixed.session.statistic === "count"
              ? outcome.count
              : fixed.session.statistic === "sum"
                ? outcome.sum
                : { count: outcome.count, sum: outcome.sum }
            : undefined;
      const enough =
        checked.ok &&
        contributorUpperBound(fixed, checked.contributors) >= jointEntry.minimumContributors;
      const ok =
        same && enough && released !== undefined && digestOf(released) === digestOf(s.value);
      if (
        !step(
          "DER-14",
          ok,
          "derivation-not-verified",
          checked.ok
            ? !enough
              ? "The upper bound on contributors with inputs is below the receiver's minimum."
              : `Every roster contribution verifies; assumption: ${protocol.assumption}`
            : `Joint evidence failed: ${checked.reason}; check: ${checked.check ?? "unknown"}; roster index: ${checked.index ?? "unknown"}; party at fault: ${checked.partyAtFault ?? "unknown"}.`,
        )
      )
        return fail("derivation-not-verified");
      const attested = await input.verifyAttestations?.(fixed, contributions, joint.attestations);
      if (!attested?.ok) return fail("derivation-not-verified");
      const recomputed = checkedJointQuality(
        gate,
        fixed,
        attested.attestations,
        jointEntry.completeness,
        input.acceptsSource,
        input.at,
        event,
      );
      if (!recomputed.ok) return fail(recomputed.reason);
      const { quality } = recomputed;
      const matches =
        s.asOf === quality.asOf &&
        (s.validUntil ?? null) === (quality.validUntil ?? null) &&
        (s.currency ?? null) === quality.currency &&
        (s.partial === undefined || s.partial === false) &&
        d.inputs !== undefined &&
        digestOf(d.inputs) === digestOf(quality.inputs) &&
        d.basis !== undefined &&
        digestOf(d.basis) === digestOf(quality.basis) &&
        d.completeness !== undefined &&
        digestOf(d.completeness) === digestOf(quality.completeness) &&
        s.terms !== undefined &&
        digestOf(s.terms) === digestOf(quality.terms);
      if (
        !step(
          "DER-14c",
          matches,
          "derivation-not-verified",
          "The output's input references, age, basis, currency, completeness and terms agree with the verified attestations.",
        )
      )
        return fail("derivation-not-verified");
      return { ok: true, statement: s, release: consume(fixed) };
    } finally {
      inFlight.delete(fixed);
    }
  }
  if (!verifier || !proof) return fail("derivation-not-verified");
  if (
    !step(
      "DER-16",
      !!request &&
        !request.consumed &&
        !inFlight.has(request) &&
        request.rule === rule.id &&
        request.ruleDigest === digestOf(rule) &&
        request.subject === s.subject &&
        request.purpose === purpose,
      "replay-conflict",
      "The nonce was durably issued by this receiver for this request and has not been consumed.",
    )
  )
    return fail("replay-conflict");
  if (!request) return fail("replay-conflict");
  inFlight.add(request);
  try {
    if (request.query !== queryFor(rule)) {
      step(
        "DER-17",
        false,
        "derivation-not-verified",
        "The stored request query differs from the verifier's installed profile rule.",
      );
      return fail("derivation-not-verified");
    }
    const sources = rule.inputsFrom.map((source) => gate.sourceAliases?.[source] ?? source);
    const dataset =
      realQuery && request.policy.inputCommitment
        ? gate.queryProofPolicies?.find(
            (d) =>
              d.rule === rule.id &&
              d.subject === request.subject &&
              d.policy.inputCommitment === request.policy.inputCommitment,
          )
        : undefined;
    const kinds = ruleInputs(rule);
    const issuerBlocked = (issuers: Iterable<string>) => {
      const resolver = gate.resolver;
      if (!resolver) return false;
      const at = now();
      for (const issuer of new Set(issuers)) {
        const claimTypes = dataset?.coverage
          .filter((source) => source.issuer === issuer)
          .flatMap((source) => source.claimTypes);
        for (const claimType of claimTypes?.length ? new Set(claimTypes) : kinds) {
          const resolution = resolver.resolveSource({
            evaluator: input.evaluator ?? input.receiver ?? "",
            source: issuer,
            claimType,
            subject: request.subject,
            at,
          });
          if (resolution.outcome !== "blocked") continue;
          event({
            clause: "DER-18",
            ok: false,
            reason: "source-not-authoritative",
            text: "The receiver cannot rely on the blocked proof input authority.",
            resolution,
          });
          return true;
        }
      }
      return false;
    };
    const presentation = proof.presentation as JsonObject;
    const knownIssuers = new Set(
      issuedProofIssuers(gate, method, request.policy, presentation, sources),
    );
    for (const { issuer } of dataset?.coverage ?? []) knownIssuers.add(issuer);
    if (Array.isArray(d.inputs)) {
      for (const ref of d.inputs) {
        if (ref && typeof ref === "object" && !Array.isArray(ref) && typeof ref.issuer === "string")
          knownIssuers.add(ref.issuer);
      }
    }
    const publisherPins = realResult
      ? (resultStatusPublisherPins.safeParse(request.resultStatusPublishers).data ?? [])
      : [];
    const statusPublishers = publisherPins.map(({ issuer }) => issuer);
    const statusPublisherCheckFailed = () => {
      if (!realResult) return false;
      if (gate.resolver) return issuerBlocked(statusPublishers);
      step(
        "DER-18",
        false,
        "source-not-authoritative",
        "The receiver's own-list resolver is unavailable for the result status publishers.",
      );
      return true;
    };
    if (statusPublisherCheckFailed() || issuerBlocked(knownIssuers))
      return fail("source-not-authoritative");
    if (realResult) {
      const metadata = input.checkResultMetadata?.(request.policy, presentation, publisherPins);
      if (!metadata?.ok) {
        const reason = metadata?.reason ?? "source-not-accepted";
        event({
          clause: "DER-key-binding",
          ok: false,
          reason,
          text: metadata?.detail ?? "The receiver's result-proof metadata check is unavailable.",
        });
        return fail(reason);
      }
    }

    // Hold the native verifier's nonce claim in flight until the authority and output checks
    // pass. The verifier may call add() before reporting the keys or after a block arrives.
    let consumedByVerifier = false;
    let checked: Awaited<ReturnType<typeof verifier.verify>>;
    try {
      checked = await verifier.verify({
        expectedQuery: queryFor(rule),
        presentation,
        policy: request.policy,
        nonce: request.nonce,
        ...(booleanQuery ? { booleanResult: true } : {}),
        seenNonces: gate.saveDerivationState
          ? {
              has: () => request.consumed || consumedByVerifier,
              add: () => {
                consumedByVerifier = true;
              },
            }
          : undefined,
      });
    } catch {
      checked = { ok: false, reason: "verifier failed" };
    }
    if (statusPublisherCheckFailed()) return fail("source-not-authoritative");
    if (
      !step(
        "DER-17",
        checked.ok &&
          (resultSubject
            ? s.value === true && resultSupportsSubject(checked.released, request.subject)
            : (!booleanQuery || typeof checked.released === "boolean") &&
              digestOf(checked.released) === digestOf(s.value)),
        "derivation-not-verified",
        !checked.ok
          ? `The verifier refused: ${checked.reason}.`
          : resultSubject
            ? "The verifier checks the receiver's query, issuer/status policy and nonce. A verified row for the requested subject is required for the positive Boolean claim."
            : "The verifier checked the receiver's own query, issuer/status policy and nonce, and the released value equals the claim.",
      )
    )
      return fail("derivation-not-verified");
    if (!checked.ok) return fail("derivation-not-verified");
    const claimed = Array.isArray(d.proofBinds) ? (d.proofBinds as ProofBinds[]) : [];
    const bindsOk =
      Array.isArray(d.proofBinds) &&
      claimed.every((b) => checked.binds.includes(b)) &&
      checked.binds.every((b) => verifier.binds.includes(b)) &&
      (d.assurance !== "proved" ||
        ["rule", "issuers", "subject"].every(
          (b) => claimed.includes(b as ProofBinds) && checked.binds.includes(b as ProofBinds),
        ));
    if (
      !step(
        "DER-13",
        bindsOk,
        "derivation-not-verified",
        "The record does not overstate the method's confirmed bindings; proved also requires subject binding.",
      )
    )
      return fail("derivation-not-verified");
    let reportedBySubject = false;
    const profileBindingsMatch =
      !!proofEntry && proofEntry.binds.every((binding) => checked.binds.includes(binding));
    if ((booleanQuery || resultSubject) && proofEntry && !profileBindingsMatch) {
      step(
        "DER-13a",
        false,
        "assurance-insufficient",
        "The verifier did not confirm every binding required by the profile.",
      );
      return fail("assurance-insufficient");
    }
    if (d.assurance === "attested") {
      const accepted = profileBindingsMatch;
      if (!accepted && !holder) reportedBySubject = true;
      step(
        "DER-13a",
        true,
        "derivation-not-verified",
        `The proof establishes ${checked.binds.join(", ") || "no bindings"}. ${accepted ? "The profile accepts these limited bindings as attested." : holder ? "The accepted holder's signature attests the remaining claims." : "The remaining claims rest on the holder's signature and are treated as reported by subject; fitness decides."} No subject binding is inferred.`,
      );
    }
    const keys = checked.issuerKeys;
    const pinnedIssuers = keys.map((key) => {
      const keyDigest = digestOf(key);
      return gate.proofIssuerKeys?.find((pinned) => digestOf(pinned.key) === keyDigest);
    });
    if (
      booleanQuery &&
      !step(
        "DER-17",
        !!dataset && checked.binds.includes("complete"),
        "derivation-not-verified",
        "The proof opens the verifier-pinned credential dataset for the requested subject.",
      )
    )
      return fail("derivation-not-verified");
    const conditions = "conditions" in rule.params ? rule.params.conditions : undefined;
    const positiveKinds = kinds.filter(
      (kind) =>
        !conditions?.some((c) => c.input === kind && c.operator === "not-in") ||
        conditions.some((c) => c.input === kind && c.operator !== "not-in"),
    );
    const negativeOnlyKinds = kinds.filter((kind) => !positiveKinds.includes(kind));
    if (
      issuerBlocked([
        ...knownIssuers,
        ...pinnedIssuers.flatMap((pinned) => (pinned ? [pinned.issuer] : [])),
      ])
    )
      return fail("source-not-authoritative");
    // Completeness can establish absence without a row from an issuer whose authority is
    // limited to a negative-only input. Keep the coverage requirement for positive suppliers.
    const sourcesOk = dataset
      ? sources.every(
          (issuer) =>
            dataset.coverage.some((source) => source.issuer === issuer) ||
            (checked.binds.includes("complete") &&
              negativeOnlyKinds.some((kind) => input.acceptsSource(issuer, kind)) &&
              !positiveKinds.some((kind) => input.acceptsSource(issuer, kind))),
        ) &&
        positiveKinds.every((kind) =>
          dataset.coverage.some((source) => source.claimTypes.includes(kind)),
        ) &&
        dataset.coverage.every((source) => {
          const keyDigest = digestOf(source.key);
          return (
            sources.includes(source.issuer) &&
            keys.some((key) => digestOf(key) === keyDigest) &&
            gate.proofIssuerKeys?.some(
              (pinned) =>
                pinned.issuer === source.issuer &&
                digestOf(pinned.key) === keyDigest &&
                source.claimTypes.every((kind) => pinned.claimTypes.includes(kind)),
            ) &&
            source.claimTypes.length > 0 &&
            source.claimTypes.every(
              (kind) => kinds.includes(kind) && input.acceptsSource(source.issuer, kind),
            )
          );
        }) &&
        keys.every((key) =>
          dataset.coverage.some((source) => digestOf(key) === digestOf(source.key)),
        )
      : pinnedIssuers.length > 0 &&
        pinnedIssuers.every(
          (pinned) =>
            pinned &&
            kinds.every(
              (kind) =>
                pinned.claimTypes.includes(kind) &&
                input.acceptsSource(pinned.issuer, kind) &&
                sources.includes(pinned.issuer),
            ),
        );
    if (
      !step(
        "DER-18",
        sourcesOk,
        "source-not-authoritative",
        dataset
          ? "The pinned dataset covers every required source and positive input with independently accepted issuer keys. Absence is checked against the complete dataset."
          : "This method does not bind an issuer to each fact. Every reported issuer key must therefore be independently accepted for every kind of claim the rule reads.",
      )
    )
      return fail("source-not-authoritative");
    if (attesterBlocked()) return fail("source-not-authoritative");
    return {
      ok: true,
      statement: s,
      release: consume(request),
      reportedBySubject,
      ...(booleanQuery && s.value === false ? { verifiedCondition: false as const } : {}),
    };
  } finally {
    inFlight.delete(request);
  }
}
