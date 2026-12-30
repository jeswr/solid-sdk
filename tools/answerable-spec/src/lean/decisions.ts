// AUTHORED-BY Claude Opus 5.6
import type {
  DecisionRule,
  Direction,
  Gate,
  Semantics,
  VerdictCase,
} from "../../../../packages/agent-reference/src/formal/load.ts";
import {
  leanAll,
  leanEnum,
  leanFile,
  leanList,
  leanName,
  leanOption,
  leanString,
  leanTable,
} from "./syntax.ts";

const GATES: Direction[] = ["inbound", "outbound"];

/** The two gates of Decision Semantics with their checks, verdicts, outcomes and rules. */
export function leanDecisions(model: Semantics): string {
  const checks = model.checks.map((check) => [check.id, check.question ?? check.name] as const);
  const verdicts = model.verdicts.map((verdict) => [verdict.id, verdict.meaning] as const);
  const outcomes = model.outcomes.map(
    ({ id }) =>
      [id, GATES.flatMap((gate) => rowNames(model.gates[gate], gate, id)).join(". ")] as const,
  );
  const ids = (members: readonly (readonly [string, string])[]) => members.map(([id]) => id);
  const byGate = (value: (gate: Gate) => string) =>
    GATES.map((gate) => [gate, value(model.gates[gate])] as const);
  return leanFile(
    [],
    [
      leanEnum("Gate", "The two points at which an agent decides (section 3).", [
        ["inbound", "Decides whether content is admitted."],
        ["outbound", "Decides whether an action is taken."],
      ]),
      leanEnum("Check", "The checks of the engine, settlement included (section 5).", checks),
      leanAll("Check", ids(checks)),
      leanEnum("Verdict", "What a check says (section 5.1).", verdicts),
      leanAll("Verdict", ids(verdicts)),
      leanEnum("Outcome", "What a gate run ends in (section 5.1).", outcomes),
      leanAll("Outcome", ids(outcomes)),
      leanTable(
        "checkOrder",
        "The checks of a gate in the order of their first verdict (sections 5.2 and 5.3).",
        "Gate → List Check",
        byGate((gate) => leanList(gate.order)),
      ),
      leanTable(
        "phases",
        "The phases of CORE-C-1c. Within a run the phase of each verdict does not decrease.",
        "Gate → List (List Check)",
        byGate((gate) => `[${gate.phases.map((phase) => leanList(phase.checks)).join(", ")}]`),
      ),
      leanTable(
        "requiresPass",
        "The check that has to pass before a later check runs (CORE-C-1).",
        "Gate → Option Check",
        byGate((gate) => leanOption(gate.requiresPass && `.${leanName(gate.requiresPass)}`)),
      ),
      leanTable(
        "allowedVerdicts",
        "The verdicts that a check of this gate can give.",
        "Gate → List Verdict",
        byGate((gate) => leanList(gate.verdicts)),
      ),
      leanTable(
        "allowedOutcomes",
        "The outcomes that a run of this gate can end in.",
        "Gate → List Outcome",
        byGate((gate) => leanList(gate.outcomes)),
      ),
      CASE_TYPE,
      `/-- The verdicts that a check gives in one case only (section 5.2). -/
def verdictCases : List VerdictCase := [
${GATES.flatMap((gate) => model.gates[gate].cases.map((item) => leanCase(gate, item))).join(",\n")}
]
`,
      RULE_TYPE,
      `/-- The decision rules, for each gate with the largest precedence first. -/
def decisionRules : List DecisionRule := [
${[...model.rules].sort(byPrecedence).map(leanRule).join(",\n")}
]
`,
    ],
  );
}

function rowNames(gate: Gate, name: Direction, outcome: string): string[] {
  return gate.rows
    .filter((row) => row.outcome === outcome)
    .map((row) => `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${row.name}`);
}

const CASE_TYPE = `/-- A check gives this verdict for one reason, and the run then ends in this outcome. -/
structure VerdictCase where
  gate : Gate
  check : Check
  verdict : Verdict
  reason : String
  outcome : Outcome
  /-- No later check runs. -/
  endsRun : Bool
deriving DecidableEq, Repr
`;

const leanCase = (gate: Direction, item: VerdictCase) =>
  `  { gate := .${gate}, check := .${leanName(item.check)}, verdict := .${leanName(item.verdict)},
    reason := ${leanString(item.reason)}, outcome := .${leanName(item.outcome)}, endsRun := ${item.endsRun} }`;

const RULE_TYPE = `/-- A rule that turns the verdicts of one gate run into an outcome. Exactly one of \`anyVerdict\`
and \`allVerdicts\` has members. Among the rules that match, the largest precedence decides. -/
structure DecisionRule where
  id : String
  /-- The clause that states the rule. -/
  clause : String
  gate : Gate
  outcome : Outcome
  precedence : Nat
  /-- One verdict of the run is among these. -/
  anyVerdict : List Verdict
  /-- Every verdict of the run is among these. -/
  allVerdicts : List Verdict
  /-- Only a verdict of this check counts. -/
  atCheck : Option Check
  /-- Whether the sender can cure the cause of the verdict, where the rule depends on it. -/
  curable : Option Bool
  /-- Whether the mandate lets an approver decide the verdict, where the rule depends on it. -/
  canApprove : Option Bool
  /-- The condition is necessary and not sufficient. -/
  necessaryOnly : Bool
deriving DecidableEq, Repr
`;

const byPrecedence = (a: DecisionRule, b: DecisionRule) =>
  a.gate.localeCompare(b.gate, "en") ||
  b.precedence - a.precedence ||
  a.iri.localeCompare(b.iri, "en");

function leanRule(rule: DecisionRule): string {
  const id = rule.iri.slice(rule.iri.lastIndexOf("/") + 1);
  const clause = rule.clause.slice(rule.clause.lastIndexOf("/") + 1);
  const all = rule.quantifier === "all";
  const flag = (value: boolean | undefined) => leanOption(value?.toString());
  return `  { id := ${leanString(id)}, clause := ${leanString(clause)},
    gate := .${leanName(rule.gate)}, outcome := .${leanName(rule.outcome)}, precedence := ${rule.precedence},
    anyVerdict := ${leanList(all ? [] : rule.verdicts)}, allVerdicts := ${leanList(all ? rule.verdicts : [])},
    atCheck := ${leanOption(rule.atCheck && `.${leanName(rule.atCheck)}`)},
    curable := ${flag(rule.curable)}, canApprove := ${flag(rule.canApprove)}, necessaryOnly := ${rule.necessaryOnly} }`;
}
