// AUTHORED-BY Claude Opus 5.6
/**
 * Whether some new statement of a kind could still pass (Decision Semantics 5.2, "Curability
 * comes first"). It reads the rules in force and never the reason code: a reliance rule covers
 * the kind and accepts a method, and enough different sources are accepted now for the subject.
 * Where nothing could pass, the gate refuses and never asks for more.
 */
import type { Iri } from "../core/types.js";
import { type DerivationRule, ruleInputs } from "../derive/rules.js";
import type { TrustStore } from "../mechanisms/trust.js";
import type { GateContext } from "./common.js";

/** The deepest chain of rules that the receiver recomputes (`evaluateRule`). */
const MAX_RULE_DEPTH = 3;

export function couldPass(
  gate: GateContext,
  trust: TrustStore,
  evaluator: Iri,
  at: string,
  claimType: string,
  subject?: string,
): boolean {
  const { claimSources, resolver, federation, reputation } = gate;
  // The sender can bring what makes one of these accept a source: a register answer, a
  // federation chain or a rating. Only the principal's block is final then.
  const evidenced = !!(resolver?.readsAnswers || federation || reputation);

  const accepts = (source: Iri, kind: string): boolean => {
    const listed = claimSources?.[kind];
    if (listed && !listed.includes(source)) return false;
    const lookup = { evaluator, source, claimType: kind, ...(subject ? { subject } : {}), at };
    const { outcome } = resolver?.resolveSource(lookup) ?? trust.assessSource(lookup);
    return (
      outcome === "accepted" ||
      (outcome !== "blocked" && evidenced) ||
      // A missing route means "cannot establish", not "no": the use cases `degree-recognition` and
      // `visa-application` ask for more there. With an own list alone, the principal can add one.
      outcome === "no-route" ||
      // A rule for named subjects cannot answer until the subject is known.
      (outcome === "unresolved" && !subject)
    );
  };

  /** The issuers a derivation rule reads from, by the names the trust rules use. */
  const issuersOf = (rule: DerivationRule) =>
    rule.inputsFrom.map((source) => gate.sourceAliases?.[source] ?? source);

  const readable = (rule: DerivationRule, kind: string) =>
    issuersOf(rule).some((issuer) => accepts(issuer, kind));

  /** Whether the receiver could recompute the rule from inputs that it could admit. */
  const recomputable = (
    rule: DerivationRule,
    path: readonly string[],
    used: Set<string>,
    depth = 1,
  ): boolean => {
    if (depth > MAX_RULE_DEPTH || used.has(rule.id) || !rule.assurances.includes("recomputed"))
      return false;
    used.add(rule.id);
    return ruleInputs(rule).every((kind) => {
      const step = gate.rules?.find(({ id, output }) => id === kind || output === kind);
      return step
        ? recomputable(step, path, used, depth + 1)
        : readable(rule, kind) && passes(kind, path);
    });
  };

  /** Whether the answer itself carries what the receiver checks, whoever sends it. */
  const selfProving = (rule: DerivationRule, path: readonly string[]): boolean =>
    recomputable(rule, path, new Set()) ||
    !!gate.acceptedProofs?.some(
      (entry) =>
        entry.rule === rule.id &&
        rule.assurances.includes(entry.assurance) &&
        ruleInputs(rule).every((kind) => readable(rule, kind)),
    ) ||
    (rule.assurances.includes("joint") &&
      !!gate.acceptedJoint?.some((entry) => entry.rule === rule.id));

  /** The parties whose word for an answer by this rule could be accepted. */
  const derivers = (rule: DerivationRule): Iri[] => [
    ...(rule.assurances.includes("by-source") ? issuersOf(rule) : []),
    ...(rule.assurances.includes("attested")
      ? (gate.attestedDerivers ?? []).flatMap((e) => (e.rule === rule.id ? [e.deriver] : []))
      : []),
  ];

  const passes = (kind: string, path: readonly string[]): boolean => {
    if (path.includes(kind)) return false;
    const rule = gate.reliance?.rules.find((r) =>
      r.claimType.endsWith(".*") ? kind.startsWith(r.claimType.slice(0, -1)) : r.claimType === kind,
    );
    if (!rule?.methods.length) return false;
    const next = [...path, kind];
    if (rule.completeness && !passes(rule.completeness, next)) return false;
    // A derived statement needs a rule of its own. A source's word does not replace the rule.
    const stated = rule.methods.some((method) => method !== "derived");
    const derived = rule.methods.includes("derived")
      ? (gate.rules ?? []).filter(({ output }) => output === kind)
      : [];
    if (derived.some((r) => selfProving(r, next))) return true;
    const named = claimSources?.[kind];
    if (stated && !named && evidenced) return true;
    const sources = stated
      ? (named ?? resolver?.sourcesNamedFor(kind, at) ?? trust.sourcesNamedFor(kind))
      : [];
    // Two statements from one issuer are one source, however often a list names it.
    const issuers = [...new Set([...sources, ...derived.flatMap(derivers)])].filter((issuer) =>
      accepts(issuer, kind),
    );
    const { corroboration } = rule;
    if (!corroboration?.independent) return issuers.length >= (corroboration?.sources ?? 1);
    const controllers = new Set(
      issuers.map((issuer) => trust.data.controllers?.[issuer]).filter(Boolean),
    );
    return Math.min(issuers.length, controllers.size) >= corroboration.sources;
  };

  return passes(claimType, []);
}
