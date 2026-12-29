// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { digestOf } from "../core/canonical.js";
import { guardedCheck, overruling } from "../gates/ruled-out.js";
import type { LedgerEntry } from "../store/ledger.js";

/** The checks of a decision's own run. An evaluation before it can have ended without a decision,
 * such as an aborted release, and its checks are not this decision's. Only checks that stand
 * before the run's own are left out, and none of a run that was decided. */
export function runChecks(
  { gate, gateRun }: LedgerEntry["record"],
  checks: readonly LedgerEntry["record"][],
  closed: ReadonlySet<string>,
): readonly LedgerEntry["record"][] {
  if (typeof gateRun !== "number") return checks;
  const start = checks.findIndex(
    (row) =>
      row.gate !== gate ||
      typeof row.gateRun !== "number" ||
      row.gateRun >= gateRun ||
      closed.has(`${gate}|${row.gateRun}`),
  );
  return start < 0 ? [] : checks.slice(start);
}

/** The rule a recorded check names: a terms rule stands beside the clause, a clause alone. */
function namedRule(row: LedgerEntry["record"]): string | undefined {
  const rule = row.check === "terms" ? (row.appliedRule ?? row.appliedRuleId) : row.rule;
  return typeof rule === "string" ? rule : undefined;
}

/** Numbered decisions must cite exactly their own checks, in order, from the same actor.
 * Older ledgers still go through each reader's original checks. Never downgrade mid-chain. */
export function verifiesRun(
  decision: LedgerEntry["record"],
  checks: readonly LedgerEntry["record"][],
  closed: Set<string>,
  actor: unknown,
): boolean {
  const { agent, gate, gateRun, outcome, checks: cited } = decision;
  if (gateRun === undefined)
    return closed.size === 0 && checks.every((row) => row.gateRun === undefined);
  if (
    (gate !== "inbound-gate" && gate !== "outbound-gate") ||
    typeof gateRun !== "number" ||
    !Number.isSafeInteger(gateRun) ||
    gateRun < 1
  )
    return false;
  const own = runChecks(decision, checks, closed);
  const key = `${gate}|${gateRun}`;
  if (closed.has(key)) return false;
  closed.add(key);
  return (
    typeof agent === "string" &&
    agent === actor &&
    typeof outcome === "string" &&
    own.length > 0 &&
    Array.isArray(cited) &&
    own.length === cited.length &&
    own.every(
      (row, i) =>
        row.agent === agent &&
        row.gate === gate &&
        row.gateRun === gateRun &&
        typeof row.check === "string" &&
        typeof row.verdict === "string" &&
        digestOf(row) === cited[i],
    ) &&
    overruling(
      gate,
      own.map((row) => ({
        check: guardedCheck(gate, {
          check: String(row.check),
          rule: namedRule(row),
          ...(typeof row.reason === "string" ? { reason: row.reason } : {}),
        }),
        verdict: String(row.verdict),
      })),
      outcome,
    ).length === 0
  );
}
