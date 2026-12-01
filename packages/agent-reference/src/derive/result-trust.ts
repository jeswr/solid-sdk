// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 4)
/** Research-grade, unaudited; sparq commitment-signed credentials (not standard VCs);
 * test-only issuer keys. Authenticate public inputs from admitted statements. */
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import type { GateContext, GateMemory, RelianceProfile } from "../gates/common.js";
import { evaluateItemTerms, fitnessOf } from "../gates/quality.js";
import { StatementQualityNode } from "../model/quality.js";
import {
  resultPolicy,
  resultPublicKey,
  resultSnapshot,
  resultVerificationMethod,
  SPARQ_ZK_RESULT,
} from "./adapters/sparq-zk-result.js";

const keyStatement = z.strictObject({
  method: z.literal(SPARQ_ZK_RESULT.method),
  publicKey: z.string(),
  verificationMethod: z.string().optional(),
  statusLists: z.array(z.string()),
});
const snapshotStatement = resultSnapshot.extend({ method: z.literal(SPARQ_ZK_RESULT.method) });
const snapshotsByIssuer = z.array(z.strictObject({ issuer: z.string(), snapshot: resultSnapshot }));

export function resultRequestPolicy(
  gate: GateContext,
  sources: readonly string[],
  accepts: (issuer: string, claimTypes: readonly string[]) => boolean,
) {
  const members = (gate.proofIssuerKeys ?? []).flatMap(({ issuer, key, claimTypes }) => {
    const parsed = resultPublicKey.safeParse(key);
    return parsed.success && sources.includes(issuer) && accepts(issuer, claimTypes)
      ? [{ issuer, verificationMethod: resultVerificationMethod(issuer), ...parsed.data }]
      : [];
  });
  const snapshots = snapshotsByIssuer
    .parse(gate.proofStatusPolicy?.resultSnapshots ?? [])
    .filter(({ issuer }) => members.some((member) => member.issuer === issuer))
    .map(({ snapshot }) => snapshot);
  if (!members.length || !snapshots.length)
    throw new Error("No trusted result issuer or status snapshot");
  return {
    trustedIssuers: [...new Set(members.map((member) => member.publicKey))],
    trustMembers: members,
    snapshots,
    minVersion: Math.min(...snapshots.map((snapshot) => snapshot.version)),
    maxVersion: Math.max(...snapshots.map((snapshot) => snapshot.version)),
  };
}

/** Slots select issued keys for prechecks. The native verifier authenticates the slots. */
export function issuedResultIssuerKeys(
  trustedIssuers: readonly string[],
  presentation: unknown,
): ReadonlySet<string> {
  const slots =
    presentation && typeof presentation === "object"
      ? (presentation as { readonly issuer_slots?: unknown }).issuer_slots
      : undefined;
  if (!Array.isArray(slots)) return new Set();
  const presented = new Set(slots);
  return new Set(trustedIssuers.filter((key) => presented.has(key)));
}

/** Only previously admitted source statements authenticate these inputs. A key or
 * snapshot asserted inside a presentation never becomes receiver policy. */
export function admittedResultPolicy(
  memory: GateMemory,
  candidate: unknown,
  presentation: unknown,
  keys: readonly { issuer: string; key: unknown }[],
  use: { agent: string; purpose?: string; at: string; reliance?: RelianceProfile },
) {
  const parsed = resultPolicy.safeParse(candidate);
  if (!parsed.success)
    return {
      ok: false as const,
      reason: "source-not-accepted",
      detail: "Receiver policy is not an authenticated result-proof policy.",
    };
  const policy = parsed.data;
  const usedKeys = issuedResultIssuerKeys(policy.trustedIssuers, presentation);
  const facts = [...memory.facts.values()].filter(
    (fact) =>
      fact.statement &&
      fact.admittedPurpose === use.purpose &&
      fitnessOf(
        StatementQualityNode.from({ ...fact.statement, claimType: fact.claimType }),
        use.reliance,
        use.at,
      ).verdict === "pass" &&
      evaluateItemTerms(fact.terms, {
        agent: use.agent,
        action: "use",
        target: fact.id,
        purpose: use.purpose,
        at: use.at,
      }).verdict === "pass",
  );
  const bindings = new Map(
    [...new Set(policy.trustedIssuers)].flatMap((publicKey) => {
      const pinned = keys.find(
        (k) => resultPublicKey.safeParse(k.key).data?.publicKey === publicKey,
      );
      if (!pinned) return [];
      const binding = facts.flatMap((f) => {
        const value = keyStatement.safeParse(f.statement?.value);
        return f.claimType === "proof.issuer-key" &&
          f.source === pinned.issuer &&
          f.subject === pinned.issuer &&
          f.method === "recorded-by-authority" &&
          value.success &&
          f.digest === digestOf(f.statement) &&
          value.data.publicKey === publicKey
          ? [{ issuer: pinned.issuer, value: value.data }]
          : [];
      })[0];
      return binding ? [[publicKey, binding] as const] : [];
    }),
  );
  const missingKey = {
    ok: false as const,
    reason: "source-not-accepted",
    detail: "A trusted result issuer key has no admitted identity-signed key statement.",
  };
  if (!usedKeys.size || [...usedKeys].some((key) => !bindings.has(key))) return missingKey;
  const missingStatus = {
    ok: false as const,
    reason: "source-not-accepted",
    detail: "A result status snapshot has no admitted statement from its bound issuer.",
  };
  const requiredKeys = new Set(usedKeys);
  const statusPublishers = new Set<string>();
  // The native verifier selects by list ID and version. A credential can use a
  // snapshot published by an issuer whose key is absent from the issuer slots.
  for (const snapshot of policy.snapshots) {
    const bound = [...bindings.values()].filter((b) =>
      b.value.statusLists.includes(snapshot.status_list),
    );
    const [binding] = bound;
    if (
      !binding ||
      bound.length !== 1 ||
      !facts.some((f) => {
        const value = snapshotStatement.safeParse(f.statement?.value);
        return (
          f.claimType === "proof.status" &&
          f.source === binding.issuer &&
          f.subject === binding.issuer &&
          f.method === "recorded-by-authority" &&
          value.success &&
          f.digest === digestOf(f.statement) &&
          digestOf(
            resultSnapshot.parse({
              status_list: value.data.status_list,
              version: value.data.version,
              bits: value.data.bits,
            }),
          ) === digestOf(snapshot)
        );
      })
    )
      return missingStatus;
    requiredKeys.add(binding.value.publicKey);
    statusPublishers.add(binding.issuer);
  }
  if (!statusPublishers.size) return missingStatus;
  if (
    policy.trustMembers?.some((member) => {
      if (!requiredKeys.has(member.publicKey)) return false;
      const binding = bindings.get(member.publicKey);
      return (
        binding?.issuer !== member.issuer ||
        binding.value.verificationMethod !== member.verificationMethod
      );
    })
  )
    return missingKey;
  return { ok: true as const, policy, statusPublishers };
}
