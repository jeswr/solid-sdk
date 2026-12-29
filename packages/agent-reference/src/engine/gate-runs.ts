// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The rules of Answerable Decision Semantics that every recorded run must meet, whatever the
 * scenario: a gate run is one evaluation in phase order (CORE-C-1c), it ends in one decision
 * (CORE-C-1d), and it never goes ahead over a verdict that should have stopped it or asked
 * (CORE-C-2, CORE-C-3a). The scenario runner applies this before it writes a trace.
 */
import {
  closesWaitingQuestion,
  endingProblem,
  endsRun,
  type GuardedVerdict,
  guardedCheck,
} from "../gates/ruled-out.js";
import { recordWait, type TraceEvent, type TraceEventInput } from "../trace/types.js";

type GateEvent = Pick<
  TraceEvent,
  | "approvalDecision"
  | "actionDigest"
  | "messageId"
  | "messageDigest"
  | "agent"
  | "part"
  | "kind"
  | "check"
  | "verdict"
  | "outcome"
  | "reason"
  | "rule"
  | "gateRun"
> &
  Pick<TraceEventInput, "decidesMessage">;

const INBOUND: Readonly<Record<string, number>> = {
  integrity: 1,
  conversation: 1.5,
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
 * A denial (CORE-C-7) or masked query refusal (DA-13) can stand alone in an older trace.
 * A stop or withdrawal closes a particular waiting question.
 */
const DECIDES_ALONE: ReadonlySet<string> = new Set([
  "refuse approval-denied",
  "stop approval-denied",
  "refuse rule-not-accepted",
]);

interface Run {
  readonly name: string;
  readonly verdicts: GuardedVerdict[];
  phase: number;
  limits: boolean;
  failed?: string;
  decided: boolean;
}

/** What is wrong with the gate runs of a trace, in plain words. Empty when nothing is. */
export function gateRunProblems(events: readonly GateEvent[]): string[] {
  const problems: string[] = [];
  const runs = new Map<string, Run>();
  // An evaluation that waited for the record ends without a decision, and a new one follows it.
  const suspended = new Map<string, boolean>();
  events.forEach((event, index) => {
    const { part, kind } = event;
    if (recordWait(event) && event.gateRun !== undefined)
      suspended.set(`${event.agent} outbound-gate run ${event.gateRun}`, false);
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
      run = {
        name,
        verdicts: [],
        phase: 0,
        limits: false,
        decided: false,
      };
      runs.set(name, run);
    }
    if (run.decided) problems.push(`${at}: ${name} has a ${kind} after its decision`);
    if (suspended.has(name)) problems.push(`${at}: ${name} has a ${kind} after its wait`);
    if (kind === "decision") {
      run.decided = true;
      if (part === "outbound-gate")
        for (const waited of suspended.keys())
          if (waited.startsWith(`${event.agent} `)) suspended.set(waited, true);
      const problem = endingProblem(part, run.verdicts, event.outcome, event.reason);
      if (problem) problems.push(`${at}: ${name} ${problem}`);
      if (
        run.verdicts.length === 0 &&
        !DECIDES_ALONE.has(`${event.outcome} ${event.reason}`) &&
        !(
          (part === "inbound-gate" ? event.messageId : event.actionDigest) &&
          closesWaitingQuestion(events.slice(0, index), event)
        )
      )
        problems.push(`${at}: ${name} decides without a verdict`);
      return;
    }
    const check = event.check ?? "";
    if (run.failed) problems.push(`${at}: ${name} checks ${check} after ${run.failed} failed`);
    if (
      part === "inbound-gate" &&
      check === "conversation" &&
      !run.verdicts.some((v) => v.check === "integrity" && v.verdict === "pass")
    )
      problems.push(`${at}: ${name} checks conversation before integrity passes`);
    if (run.verdicts.some(({ verdict }) => endsRun(part, verdict)))
      problems.push(`${at}: ${name} checks ${check} after a hold`);
    run.verdicts.push({
      check: guardedCheck(part, { ...event, rule: event.rule?.id }),
      verdict: event.verdict,
      reason: event.reason,
    });
    if (
      part === "inbound-gate" &&
      (check === "integrity" || check === "conversation") &&
      event.verdict !== "pass"
    )
      run.failed = check;
    let phase = (part === "inbound-gate" ? INBOUND : OUTBOUND)[check];
    // Settlement checks and other checks a profile adds have no phase here.
    if (phase === undefined) return;
    if (phase === 3 && part === "outbound-gate" && run.limits) phase = 5;
    if (check === "limits-approval") run.limits = true;
    if (phase < run.phase) problems.push(`${at}: ${name} goes back to ${check}`);
    run.phase = phase;
  });
  for (const run of runs.values())
    if (!run.decided && !suspended.get(run.name))
      problems.push(`${run.name} has verdicts and no decision`);
  return problems;
}

/** Refuse to write a trace whose gate runs break the rules above. */
export function assertGateRuns(label: string, events: readonly GateEvent[]): void {
  const problems = gateRunProblems(events);
  if (problems.length)
    throw new Error([`${label}: gate runs are not sound`, ...problems].join("\n  "));
}
