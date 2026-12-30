// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { closesWaitingQuestion } from "../gates/ruled-out.ts";
import { recordWait } from "../trace/record-wait.ts";
import type { OutlineEntry } from "../trace/types.js";
import type {
  Conditions,
  DecisionRule,
  Direction,
  Gate,
  ProseClause,
  Semantics,
  VerdictCase,
} from "./load.js";

/** One verdict. Curability and approval belong to the verdict, not to the evaluation. */
interface Observation extends Conditions {
  check?: string;
  verdict?: string;
}
type Entry = OutlineEntry & {
  readonly outcome?: string;
  readonly gateRun?: number;
  /** A full trace also has these. */
  readonly messageId?: string;
  readonly packet?: {
    readonly id: string;
    readonly kind: string;
    readonly layers: {
      readonly header?: { readonly raw?: unknown };
      readonly content: { readonly raw?: unknown };
    };
  };
};
export type Outline = readonly Entry[] | { readonly entries: readonly Entry[] };
type Flag = keyof Conditions;
const flags: Flag[] = ["curable", "canApprove"];

function witnesses(rule: DecisionRule, item: Observation) {
  return (
    item.verdict !== undefined &&
    rule.verdicts.includes(item.verdict) &&
    (!rule.atCheck || item.check === rule.atCheck) &&
    flags.every((flag) => rule[flag] === undefined || item[flag] === rule[flag])
  );
}

function matchingRules(model: Semantics, direction: Direction, checks: readonly Observation[]) {
  return model.rules.filter((rule) => {
    if (rule.gate !== direction) return false;
    if (rule.quantifier === "any") return checks.some((item) => witnesses(rule, item));
    const inputs = rule.atCheck ? checks.filter((item) => item.check === rule.atCheck) : checks;
    // A successful prefix alone cannot justify admit/go (CORE-C-2).
    const complete =
      rule.atCheck ||
      model.gates[direction].order.every((id) => checks.some((item) => item.check === id));
    return (
      Boolean(complete) &&
      inputs.length > 0 &&
      inputs.every(({ verdict }) => verdict !== undefined && rule.verdicts.includes(verdict))
    );
  });
}

function highest(matches: DecisionRule[]) {
  return Math.max(...matches.map((r) => r.precedence));
}

/** The conditions some rule of this gate puts on this verdict. */
function conditionsFor(model: Semantics, direction: Direction, verdict?: string): Flag[] {
  return flags.filter((flag) =>
    model.rules.some(
      (rule) =>
        rule.gate === direction &&
        rule[flag] !== undefined &&
        verdict !== undefined &&
        rule.verdicts.includes(verdict),
    ),
  );
}

function product<T>(options: T[][]): T[][] {
  return options.reduce<T[][]>(
    (done, choices) => done.flatMap((prefix) => choices.map((choice) => [...prefix, choice])),
    [[]],
  );
}

/** CF-7 and traces give neither the sender's capabilities nor the mandate's exception
 * policy. Complete them for each verdict, and rank the rows separately for each
 * completion. Verdicts with the same check and verdict are a group: with two or more of
 * them the group may hold both values. Facts that are given fix every verdict. */
function possibleRules(
  model: Semantics,
  direction: Direction,
  checks: readonly Observation[],
  facts: Conditions = {},
): DecisionRule[] {
  const groups = new Map<string, Observation[]>();
  for (const item of checks) {
    const key = `${item.check} ${item.verdict}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const choices = [...groups.values()].map((members) => {
    const sample = members[0] as Observation;
    const open = conditionsFor(model, direction, sample.verdict).filter(
      (flag) => facts[flag] === undefined,
    );
    const sets = (): boolean[][] =>
      members.length > 1 ? [[true], [false], [true, false]] : [[true], [false]];
    return product(open.map(sets)).map((assignment) =>
      product(assignment).map((values) => {
        const item: Observation = { check: sample.check, verdict: sample.verdict, ...facts };
        open.forEach((flag, index) => {
          item[flag] = values[index];
        });
        return item;
      }),
    );
  });
  const rules = new Set<DecisionRule>();
  for (const completion of product(choices)) {
    const matches = matchingRules(model, direction, completion.flat());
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

/** The phase of a verdict at this check (CORE-C-1c): the latest phase that lists the
 * check and whose condition on earlier verdicts of the run holds. */
export function phaseOf(gate: Gate, check: string, earlier: readonly string[]) {
  let found: number | undefined;
  gate.phases.forEach((phase, index) => {
    if (
      phase.checks.includes(check) &&
      (!phase.requiresEarlier || earlier.includes(phase.requiresEarlier))
    )
      found = index;
  });
  return found;
}

/** Whether the limit on this check, if there is one, has the verdict. */
function canGive(gate: Gate, check: string, verdict: string) {
  return gate.limits.every((limit) => limit.check !== check || limit.verdicts.includes(verdict));
}

/** How many checks of the numbered order have their turn up to and including this one. A check
 * without a number, such as `conversation`, follows the checks of the earlier phases. */
function placeOf(gate: Gate, check: string) {
  const index = gate.order.indexOf(check);
  if (index >= 0) return index + 1;
  const phase = gate.phases.findIndex((item) => item.checks.includes(check));
  const earlier = gate.phases.slice(0, Math.max(phase, 0)).flatMap((item) => item.checks);
  return Math.max(0, ...earlier.map((item) => gate.order.indexOf(item) + 1));
}

/** Whether no check follows this verdict of a check that has a limit. */
const endsRun = (gate: Gate, check?: string, verdict?: string) =>
  gate.limits.some((limit) => limit.check === check && limit.ending.includes(String(verdict)));

const caseOf = (gate: Gate, check?: string, verdict?: string) =>
  gate.cases.find((item) => item.check === check && item.verdict === verdict);

/** Whether the trace shows that the agent has decided on this message for good. */
function decidedOn(own: readonly Entry[], id: string | undefined, provisional: string) {
  return own.some((event) => {
    if (event.kind === "message-out" && event.packet) {
      const header = event.packet.layers.header?.raw as { inReplyTo?: unknown } | undefined;
      // The provisional answer to a repeat is an `indeterminate`.
      return ["receipt", "refuse"].includes(event.packet.kind) && header?.inReplyTo === id;
    }
    if (event.kind !== "decision" || event.part !== "inbound-gate" || event.messageId !== id)
      return false;
    return (
      event.reason !== provisional &&
      ["refuse", "ask-more", "fail"].includes(String(event.outcome ?? event.verdict))
    );
  });
}

/** What the trace shows against the case: the kind of the message, or that nothing was waiting.
 * Where it leaves out the message or what came before, there is nothing to report. */
function contradicts(
  { reason, waitsBehind: { kind, member } }: VerdictCase,
  earlier: readonly Entry[],
  { agent, messageId }: Entry,
): string | undefined {
  const own = earlier.filter((event) => event.agent === agent);
  const received = own.filter((event) => event.kind === "message-in" && event.packet);
  const packet = received.findLast((event) => event.packet?.id === messageId)?.packet;
  if (!packet) return undefined;
  if (packet.kind !== kind) return `the message is ${packet.kind}`;
  const memberOf = ({ layers }: NonNullable<Entry["packet"]>) => {
    const raw = layers.content.raw as Record<string, unknown> | undefined;
    // A message with free text is recorded as its body beside that text.
    const body = raw && "content" in raw ? (raw.body as typeof raw) : raw;
    return body?.[member];
  };
  const value = memberOf(packet);
  const others = received.flatMap(({ packet: other }) =>
    other && other.kind === kind && other.id !== messageId ? [other] : [],
  );
  // Without the member, any of them can be the one that waits.
  if (
    value === undefined ||
    !others.length ||
    others.some((other) => memberOf(other) === undefined)
  )
    return undefined;
  const same = others.filter((other) => memberOf(other) === value);
  if (same.length === 0) return `no earlier ${kind} has the same ${member}`;
  return same.every(({ id }) => decidedOn(own, id, reason))
    ? `every earlier ${kind} with this ${member} has been decided`
    : undefined;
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
  phase: number;
  start: number;
  barrier?: "after-integrity" | "after-hold" | "after-end" | "after-case";
}

/**
 * A gate run is the verdicts one gate of one agent gives in one evaluation (CORE-C-1c).
 * Where events carry `gateRun` (CORE-C-1d) the run is keyed by it; an outline without
 * it falls back to "the checks of one agent at one gate until its next decision".
 */
export function checkOutline(outline: Outline, model: Semantics): Violation[] {
  const entries: readonly Entry[] = "length" in outline ? outline : outline.entries;
  const violations: Violation[] = [];
  const pending = new Map<string, Run>();
  const ended = new Set<string>();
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
    // An evaluation that waited for the record ends here, and the next one starts from phase 1.
    if (recordWait(event))
      for (const [key, { checks }] of pending)
        if (checks[0]?.agent === agent && checks[0].part === "outbound-gate") pending.delete(key);
    if (kind !== "check" && kind !== "decision") continue;
    const direction =
      part === "inbound-gate" ? "inbound" : part === "outbound-gate" ? "outbound" : undefined;
    if (!direction) continue;
    const gate = model.gates[direction];
    const key =
      event.gateRun === undefined ? `${part}/${agent}` : `${part}/${agent}/${event.gateRun}`;
    if (event.gateRun !== undefined && ended.has(key))
      report("run-reused", `${kind} after the decision of run ${event.gateRun}`);
    const run: Run = pending.get(key) ?? { checks: [], ordered: [], phase: 0, start: index };
    if (kind === "check") {
      pending.set(key, run);
      run.checks.push(event);
      const restriction = gate.restrictions.find((r) => r.verdict === verdict);
      if (!verdict || !gate.verdicts.includes(verdict))
        report("verdict-direction", `${check} ${verdict}`);
      else if (
        (restriction && !restriction.checks.includes(String(check))) ||
        !canGive(gate, String(check), verdict)
      )
        report("verdict-check", `${check} ${verdict}`);
      if (run.barrier) report(run.barrier, String(check));
      if (gate.requiresPass && check === gate.requiresPass && verdict !== "pass")
        run.barrier = "after-integrity";
      if (restriction?.endsRun && restriction.checks.includes(String(check)))
        run.barrier = "after-hold";
      if (endsRun(gate, check, verdict)) run.barrier = "after-end";
      const known = caseOf(gate, check, verdict);
      if (known && reason && known.reason !== reason)
        report("case-reason", `${check} ${verdict} / ${reason}`);
      if (known?.endsRun) run.barrier = "after-case";
      // Settlement has its own check family. Its reasons and verdicts still count.
      if (model.checks.some((item) => item.id === check && item.settlement)) continue;
      const phase = check ? phaseOf(gate, check, run.ordered) : undefined;
      if (phase === undefined) {
        report("wrong-check", String(check));
        continue;
      }
      if (phase < run.phase)
        report("check-order", `${check} after ${run.ordered.at(-1)}`, {
          start: run.start,
          check: String(check),
          preceding: [...run.ordered],
        });
      // Measure the next verdict from here, so that one restart is reported once.
      run.phase = phase;
      run.ordered.push(String(check));
      continue;
    }

    pending.delete(key);
    if (event.gateRun !== undefined) ended.add(key);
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
      : Math.max(0, ...run.ordered.map((item) => placeOf(gate, item)));
    const missing = gate.order.slice(0, last).filter((item) => !run.ordered.includes(item));
    if (missing.length && run.checks.length) report("missing-check", missing.join(", "));
    // CORE-C-7: a hold ends in a decision of its own when denied or closed.
    if (
      !run.checks.length &&
      !closesWaitingQuestion(entries.slice(0, index), { ...event, outcome }, true)
    )
      report("no-checks", "decision without checks");
    if (!outcome) {
      report("unprojected-outcome", verdict ?? "no decision verdict");
      continue;
    }
    if (!gate.outcomes.includes(outcome)) {
      report("outcome-direction", outcome);
      continue;
    }
    const row = gate.rows.find((r) => r.outcome === outcome);
    if (
      event.outcome &&
      verdict &&
      model.outcomes.find((o) => o.id === outcome)?.verdict !== verdict
    )
      report("decision-verdict", `${verdict} / ${outcome}${row ? ` (${row.name})` : ""}`);
    if (!run.checks.length) continue;
    for (const item of run.checks) {
      const known = caseOf(gate, item.check, item.verdict);
      if (known && known.outcome !== outcome)
        report("case-outcome", `${item.check} ${item.verdict} / ${outcome}`);
      const problem = known && contradicts(known, entries.slice(0, entries.indexOf(item)), event);
      if (problem) report("case-facts", `${item.check} ${item.verdict}: ${problem}`);
    }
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

/** Exhaust the gate's legal verdict vectors: one verdict per check id in phase order,
 * restricted verdicts only at their checks, and both values of every condition a rule
 * puts on a verdict. The integrity barrier and a verdict that ends the run stop the
 * vector. A rule is reachable iff it wins (possibly tied) on at least one input. */
function enumerate(model: Semantics, direction: Direction, visit: (checks: Observation[]) => void) {
  const gate = model.gates[direction];
  const sequence = [...new Set(gate.phases.flatMap((phase) => phase.checks))];
  const domain = sequence.map((check) =>
    gate.verdicts
      .filter((verdict) => {
        const restriction = gate.restrictions.find((r) => r.verdict === verdict);
        return (
          (!restriction || restriction.checks.includes(check)) && canGive(gate, check, verdict)
        );
      })
      .flatMap((verdict) => {
        const open = conditionsFor(model, direction, verdict);
        return product(open.map(() => [true, false])).map((values) => {
          const item: Observation = { check, verdict };
          open.forEach((flag, index) => {
            item[flag] = values[index];
          });
          return item;
        });
      }),
  );
  const checks: Observation[] = [];
  function step() {
    const last = checks.at(-1);
    const stops =
      last &&
      ((gate.requiresPass === last.check && last.verdict !== "pass") ||
        endsRun(gate, last.check, last.verdict) ||
        caseOf(gate, last.check, last.verdict)?.endsRun ||
        gate.restrictions.some(
          (r) => r.endsRun && r.verdict === last.verdict && r.checks.includes(String(last.check)),
        ));
    const choices = domain[checks.length];
    if (!choices || stops) {
      visit(checks);
      return;
    }
    for (const item of choices) {
      checks.push(item);
      step();
      checks.pop();
    }
  }
  step();
}

function describe(checks: Observation[]) {
  return checks
    .map((c) => {
      const conditions = flags
        .filter((flag) => c[flag] !== undefined)
        .map((flag) => `${flag}=${c[flag]}`);
      return `${c.check}=${c.verdict}${conditions.length ? `(${conditions.join(",")})` : ""}`;
    })
    .join(" ");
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
    const rowOutcomes = gate.rows.map((r) => r.outcome).sort();
    if (rowOutcomes.join() !== [...gate.outcomes].sort().join())
      report("outcome-table", `${direction}: rows ${rowOutcomes.join(", ")}`);
    for (const row of gate.rows.filter((r) => r.only))
      for (const rule of rules.filter((r) => r.gate === direction && r.outcome === row.outcome)) {
        const id = clauses.find((c) => c.iri === rule.clause)?.id;
        if (!id || !row.allowedBy.includes(id))
          report("outcome-clause", `${rule.iri} gives ${row.name} under ${id ?? rule.clause}`);
      }
    enumerate(model, direction, (checks) => {
      const matches = matchingRules(model, direction, checks);
      const priority = highest(matches);
      for (const [index, rule] of matches.entries()) {
        if (rule.precedence === priority) reached.add(rule);
        if (rule.precedence !== priority) continue;
        for (const other of matches.slice(index + 1)) {
          if (other.precedence !== rule.precedence || other.outcome === rule.outcome) continue;
          const pair = [rule.iri, other.iri].sort().join(" / ");
          if (conflicts.has(pair)) continue;
          conflicts.add(pair);
          report("overlap", `${pair} at ${rule.precedence} (${describe(checks)})`);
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
  // Two orders of precedence that rank the same two codes differently.
  for (const [index, first] of model.reasonOrders.entries())
    for (const second of model.reasonOrders.slice(index + 1))
      for (const [i, a] of first.codes.entries())
        for (const b of first.codes.slice(i + 1)) {
          const [ia, ib] = [second.codes.indexOf(a), second.codes.indexOf(b)];
          if (ia >= 0 && ib >= 0 && ia > ib)
            report("reason-order", `${first.iri} puts ${a} before ${b}; ${second.iri} the reverse`);
        }
  return findings;
}
