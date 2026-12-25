// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { digestOf } from "../core/canonical.js";
import { rulesOut } from "../gates/ruled-out.js";
import type { LedgerEntry } from "../store/ledger.js";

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
  const key = `${gate}|${gateRun}`;
  if (closed.has(key)) return false;
  closed.add(key);
  return (
    typeof agent === "string" &&
    agent === actor &&
    typeof outcome === "string" &&
    checks.length > 0 &&
    Array.isArray(cited) &&
    checks.length === cited.length &&
    checks.every(
      (row, i) =>
        row.agent === agent &&
        row.gate === gate &&
        row.gateRun === gateRun &&
        typeof row.check === "string" &&
        typeof row.verdict === "string" &&
        !rulesOut(gate, outcome, row.check, row.verdict) &&
        digestOf(row) === cited[i],
    )
  );
}
