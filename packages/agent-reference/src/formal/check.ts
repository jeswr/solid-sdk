// AUTHORED-BY Codex GPT-6.3 Astra
import type { OutlineEntry } from "../trace/types.js";
import type { Conditions, DecisionRule, Direction, Gate, ProseClause, Semantics } from "./load.js";

interface Observation {
  check?: string;
  verdict?: string;
}
type Entry = OutlineEntry & { readonly outcome?: string };
export type Outline = readonly Entry[] | { readonly entries: readonly Entry[] };

function matchingRules(
  model: Semantics,
  direction: Direction,
  checks: readonly Observation[],
  facts: Conditions,
) {
  return model.rules.filter((rule) => {
    if (
      rule.gate !== direction ||
      (rule.curable !== undefined && facts.curable !== rule.curable) ||
      (rule.canApprove !== undefined && facts.canApprove !== rule.canApprove)
    )
      return false;
    const inputs = rule.atCheck ? checks.filter((item) => item.check === rule.atCheck) : checks;
    const accepts = ({ verdict }: Observation) =>
      verdict !== undefined && rule.verdicts.includes(verdict);
    if (rule.quantifier === "any") return inputs.some(accepts);
    // A successful prefix alone cannot justify admit/go (CORE-C-2).
    const complete =
      rule.atCheck ||
      model.gates[direction].order.every((id) => checks.some((item) => item.check === id));
    return Boolean(complete) && inputs.length > 0 && inputs.every(accepts);
  });
}

function highest(matches: DecisionRule[]) {
  return Math.max(...matches.map((r) => r.precedence));
}

/** CF-7 gives neither the sender's capabilities nor the mandate's exception policy.
 * Rank rows separately for each possible completion of the unknown facts. */
function possibleRules(
  model: Semantics,
  direction: Direction,
  checks: readonly Observation[],
  facts: Conditions = {},
): DecisionRule[] {
  const rules = new Set<DecisionRule>();
  for (const curable of facts.curable === undefined ? [false, true] : [facts.curable])
    for (const canApprove of facts.canApprove === undefined ? [false, true] : [facts.canApprove]) {
      const matches = matchingRules(model, direction, checks, { curable, canApprove });
      const priority = highest(matches);
      for (const rule of matches) if (rule.precedence === priority) rules.add(rule);
    }
  return [...rules];
}

export function possibleOutcomes(
  model: Semantics,
  direction: Direction,
  checks: readonly Observation[],
  facts: Conditions = {},
): string[] {
  return [...new Set(possibleRules(model, direction, checks, facts).map((rule) => rule.outcome))];
}

export interface Violation {
  kind: string;
  index: number;
  agent: string;
  part: string;
  detail: string;
  order?: { start: number; check: string; preceding: string[] };
}
interface Run {
  checks: Entry[];
  ordered: string[];
  start: number;
  blocked: boolean;
}

/** A decision closes the pending checks of one agent at one gate. Neither message
 * events nor another agent's work supply a new subject key in this projection. */
export function checkOutline(outline: Outline, model: Semantics): Violation[] {
  const entries: readonly Entry[] = "length" in outline ? outline : outline.entries;
  const violations: Violation[] = [];
  const pending = new Map<string, Run>();
  for (const [index, event] of entries.entries()) {
    const { agent, part, kind, check, verdict, reason } = event;
    const report = (kind: string, detail: string, order?: Violation["order"]) =>
      violations.push({ kind, index, agent, part, detail, order });
    if (reason) {
      const code = model.reasons.get(reason);
      if (!code) report("unknown-reason", reason);
      else if (code.context !== reason)
        report("context-reason", `${kind} ${reason} -> ${code.context}`);
      else if (kind === "check") {
        const required = model.verdicts.find((v) => v.id === verdict)?.requiresGroup;
        const reserved = model.verdicts.some(
          (v) => v.requiresGroup && code.groups.includes(v.requiresGroup),
        );
        if (required ? !code.groups.includes(required) : reserved)
          report("reason-group", `${check} ${verdict} / ${reason}`);
      }
    } else if (kind === "check" && model.requiresReason) report("missing-reason", String(check));
    if (kind !== "check" && kind !== "decision") continue;
    const direction =
      part === "inbound-gate" ? "inbound" : part === "outbound-gate" ? "outbound" : undefined;
    if (!direction) continue;
    const gate = model.gates[direction];
    const key = `${part}/${agent}`;
    const run: Run = pending.get(key) ?? { checks: [], ordered: [], start: index, blocked: false };
    if (kind === "check") {
      pending.set(key, run);
      run.checks.push(event);
      if (!verdict || !gate.verdicts.includes(verdict))
        report("verdict-direction", `${check} ${verdict}`);
      if (run.blocked) report("after-integrity", String(check));
      if (gate.requiresPass && check === gate.requiresPass && verdict !== "pass")
        run.blocked = true;
      // Settlement has its own check family. Its reasons and verdicts still count.
      if (model.checks.some((item) => item.id === check && item.settlement)) continue;
      if (!check || !gate.order.includes(check)) {
        report("wrong-check", String(check));
        continue;
      }
      const prior = run.ordered.at(-1);
      const backwards = prior && gate.order.indexOf(prior) > gate.order.indexOf(check);
      if (backwards || run.ordered.includes(check))
        report(
          backwards ? "check-order" : "repeated-check",
          backwards ? `${check} after ${prior}` : check,
          { start: run.start, check, preceding: [...run.ordered] },
        );
      run.ordered.push(check);
      continue;
    }

    pending.delete(key);
    const projected = model.outcomes.filter((o) => o.verdict === verdict);
    const inferred =
      projected.find((o) => gate.outcomes.includes(o.id)) ??
      (projected.length === 1 ? projected[0] : undefined);
    const outcome = event.outcome ?? inferred?.id;
    // A negative result may short-circuit a suffix. Missing intermediate checks
    // and omissions on a successful path are observable even without a subject ID.
    const success = model.outcomes.some((o) => o.id === outcome && o.verdict === "pass");
    const last = success
      ? gate.order.length
      : Math.max(-1, ...run.ordered.map((item) => gate.order.indexOf(item))) + 1;
    const missing = gate.order.slice(0, last).filter((item) => !run.ordered.includes(item));
    if (missing.length) report("missing-check", missing.join(", "));
    if (!run.checks.length) report("no-checks", "decision without checks");
    if (!outcome) {
      report("unprojected-outcome", verdict ?? "no decision verdict");
      continue;
    }
    if (!gate.outcomes.includes(outcome)) {
      report("outcome-direction", outcome);
      continue;
    }
    if (event.outcome && verdict && inferred?.id !== outcome)
      report("decision-verdict", `${verdict} / ${outcome}`);
    if (!run.checks.length) continue;
    const matches = possibleRules(model, direction, run.checks);
    if (matches.some((rule) => rule.outcome === outcome)) continue;
    if (matches.some((rule) => !rule.necessaryOnly)) {
      const expected = [...new Set(matches.map((rule) => rule.outcome))];
      report("outcome-conflict", `${outcome}, rules give ${expected.join(" or ")}`);
    } else if (!success) {
      // CORE-C-2 says "only when", so absence of a blocking verdict does
      // not by itself mandate success. Interaction failures can intervene.
      report("unexplained-outcome", `${outcome} / ${reason ?? "no reason"}`);
    }
  }
  for (const run of pending.values()) {
    const first = run.checks[0];
    if (first)
      violations.push({
        kind: "no-decision",
        index: run.start,
        agent: first.agent,
        part: first.part,
        detail: `${run.checks.length} pending checks`,
      });
  }
  return violations;
}

export interface Finding {
  kind: string;
  detail: string;
}

/** Exhaust the finite product of the gate's verdicts and the two boolean
 * conditions. An integrity barrier ends the vector before any later check.
 * A rule is reachable iff it wins (possibly tied) on at least one legal input. */
function enumerate(gate: Gate, visit: (checks: Observation[], conditions: Conditions) => void) {
  const checks: Observation[] = [];
  function step() {
    const check = gate.order[checks.length];
    const last = checks.at(-1);
    if (!check || (last && gate.requiresPass === last.check && last.verdict !== "pass")) {
      for (const curable of [false, true])
        for (const canApprove of [false, true]) visit(checks, { curable, canApprove });
      return;
    }
    for (const verdict of gate.verdicts) {
      checks.push({ check, verdict });
      step();
      checks.pop();
    }
  }
  step();
}

export function checkConsistency(model: Semantics, prose: ProseClause[]): Finding[] {
  const findings: Finding[] = [];
  const report = (kind: string, detail: string) => findings.push({ kind, detail });
  const { clauses, rules } = model;
  const key = (c: ProseClause) => `${c.document} ${c.id}`;
  const ids = new Set<string>();
  for (const clause of clauses) {
    if (ids.has(clause.id)) report("duplicate-clause", clause.id);
    ids.add(clause.id);
    if (!prose.some((c) => key(c) === key(clause))) report("extra-clause", key(clause));
    for (const target of clause.formalisedBy)
      if (!model.definitions.has(target)) report("undefined-concept", `${clause.id} -> ${target}`);
    for (const target of clause.carriedBy)
      if (!clauses.some((c) => c.iri === target))
        report("undefined-clause", `${clause.id} -> ${target}`);
  }
  for (const c of prose) {
    const row = clauses.find((clause) => key(clause) === key(c));
    if (!row) report("missing-clause", key(c));
    else if (row.text !== c.text || row.section !== c.section) report("clause-drift", c.id);
  }
  for (const reference of model.undefinedReferences) report("undefined-concept", reference);
  const reached = new Set<DecisionRule>();
  const conflicts = new Set<string>();
  for (const direction of ["inbound", "outbound"] as const) {
    const gate = model.gates[direction];
    enumerate(gate, (checks, facts) => {
      const matches = matchingRules(model, direction, checks, facts);
      const priority = highest(matches);
      for (const [index, rule] of matches.entries()) {
        if (rule.precedence === priority) reached.add(rule);
        for (const other of matches.slice(index + 1)) {
          if (other.precedence !== rule.precedence || other.outcome === rule.outcome) continue;
          const pair = [rule.iri, other.iri].sort().join(" / ");
          if (conflicts.has(pair)) continue;
          conflicts.add(pair);
          const witness = checks.map((c) => `${c.check}=${c.verdict}`).join(" ");
          report(
            "overlap",
            `${pair} at ${rule.precedence} (${witness}, curable=${facts.curable}, canApprove=${facts.canApprove})`,
          );
        }
      }
    });
  }
  for (const rule of rules) {
    if (!reached.has(rule)) report("unreachable", rule.iri);
    if (!clauses.some((c) => c.iri === rule.clause)) report("undefined-clause", rule.clause);
    if (
      (rule.gate !== "inbound" && rule.gate !== "outbound") ||
      !model.gates[rule.gate].outcomes.includes(rule.outcome)
    )
      report("rule-direction", rule.iri);
  }
  return findings;
}
