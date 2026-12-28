// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The rules of Answerable Decision Semantics that every recorded run must meet, whatever the
 * scenario: a gate run is one evaluation in phase order (CORE-C-1c), it ends in one decision
 * (CORE-C-1d), and it never goes ahead over a verdict that should have stopped it or asked
 * (CORE-C-2, CORE-C-3a). The scenario runner applies this before it writes a trace.
 */
import { rulesOut } from "../gates/ruled-out.js";
import type { TraceEvent } from "../trace/types.js";

type GateEvent = Pick<
  TraceEvent,
  "agent" | "part" | "kind" | "check" | "verdict" | "outcome" | "reason" | "gateRun"
>;

const INBOUND: Readonly<Record<string, number>> = {
  integrity: 1,
  source: 2,
  authority: 3,
  terms: 4,
  fitness: 5,
};
/** Disclosure and conditions of use run again on the built message, after the limits. */
const OUTBOUND: Readonly<Record<string, number>> = {
  mandate: 1,
  fitness: 1,
  recipient: 2,
  disclosure: 3,
  "data-terms": 3,
  "limits-approval": 4,
  evidence: 6,
};

/**
 * The only decisions a trace may show without a verdict: the end of a hold after a no
 * (CORE-C-7), and a holder's refusal of a query, which must not show the checks behind it
 * (DA-13). None of them lets anything go ahead.
 */
const DECIDES_ALONE: ReadonlySet<string> = new Set([
  "refuse approval-denied",
  "stop approval-denied",
  "refuse rule-not-accepted",
]);

interface Run {
  readonly name: string;
  readonly verdicts: { readonly check: string; readonly verdict: string }[];
  phase: number;
  limits: boolean;
  refused: boolean;
  decided: boolean;
  suspended?: boolean;
  /** The run that this one replaced before it had a decision. */
  readonly open?: Run;
}

/** What is wrong with the gate runs of a trace, in plain words. Empty when nothing is. */
export function gateRunProblems(events: readonly GateEvent[]): string[] {
  const problems: string[] = [];
  const runs = new Map<string, Run>();
  const latest = new Map<string, Run>();
  events.forEach((event, index) => {
    const { part, kind } = event;
    if (part !== "inbound-gate" && part !== "outbound-gate") return;
    if (kind !== "check" && kind !== "decision") return;
    const at = `event ${index}`;
    if (event.gateRun === undefined || !Number.isSafeInteger(event.gateRun) || event.gateRun < 1) {
      problems.push(`${at}: a ${kind} of the ${event.agent} ${part} names no gate run`);
      return;
    }
    const name = `${event.agent} ${part} run ${event.gateRun}`;
    let run = runs.get(name);
    if (!run) {
      const gate = `${event.agent} ${part}`;
      const previous = latest.get(gate);
      run = {
        name,
        verdicts: [],
        phase: 0,
        limits: false,
        refused: false,
        decided: false,
        ...(previous && !previous.decided ? { open: previous } : {}),
      };
      runs.set(name, run);
      latest.set(gate, run);
    }
    if (run.decided || run.suspended)
      problems.push(`${at}: ${name} has a ${kind} after its decision`);
    if (kind === "decision") {
      run.decided = true;
      // A principal's stop is decided in its own run. The release it interrupts stays suspended.
      if (run.open && event.outcome === "stop" && event.reason === "stopped-by-principal")
        run.open.suspended = true;
      const over = new Set(
        run.verdicts
          .filter(({ check, verdict }) => rulesOut(part, event.outcome, check, verdict))
          .map(({ verdict }) => verdict),
      );
      if (over.size)
        problems.push(`${at}: ${name} ends in ${event.outcome} over ${[...over].join(", ")}`);
      if (run.verdicts.length === 0 && !DECIDES_ALONE.has(`${event.outcome} ${event.reason}`))
        problems.push(`${at}: ${name} decides without a verdict`);
      return;
    }
    const check = event.check ?? "";
    if (run.refused) problems.push(`${at}: ${name} checks ${check} after integrity failed`);
    run.verdicts.push({ check, verdict: event.verdict ?? "" });
    if (part === "inbound-gate" && check === "integrity" && event.verdict !== "pass")
      run.refused = true;
    let phase = (part === "inbound-gate" ? INBOUND : OUTBOUND)[check];
    // Settlement checks and other checks a profile adds have no phase here.
    if (phase === undefined) return;
    if (phase === 3 && part === "outbound-gate" && run.limits) phase = 5;
    if (check === "limits-approval") run.limits = true;
    if (phase < run.phase) problems.push(`${at}: ${name} goes back to ${check}`);
    run.phase = phase;
  });
  for (const run of runs.values())
    if (!run.decided && !run.suspended) problems.push(`${run.name} has verdicts and no decision`);
  return problems;
}

/** Refuse to write a trace whose gate runs break the rules above. */
export function assertGateRuns(label: string, events: readonly GateEvent[]): void {
  const problems = gateRunProblems(events);
  if (problems.length)
    throw new Error([`${label}: gate runs are not sound`, ...problems].join("\n  "));
}
