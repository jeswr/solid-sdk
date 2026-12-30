// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The verdicts that rule out an outcome (CORE-C-2, CORE-C-3a). The runtime refuses to record an
 * outcome over one of them, and the check on recorded traces applies the same rules.
 */

/** An item can fail these inside a message that is admitted, and is then left out (section 5.2). */
const ITEM_CHECKS: ReadonlySet<string> = new Set(["source", "terms", "fitness"]);

/**
 * The candidate reasons of section 5.2, for an item. Another statement from the sender may cure
 * such a failure, and only the gate's own rules say whether one would.
 * `missing-context` is not here, because it is a candidate only where the reliance check found a
 * qualifier missing.
 */
export const CANDIDATE_REASONS: ReadonlySet<string> = new Set([
  "source-unknown",
  "source-not-authoritative",
  "method-not-accepted",
  "stale-data",
  "confidence-too-low",
  "completeness-not-established",
  "superseded-by-better-source",
  "representation-out-of-scope",
]);

/** What the guards read of a recorded verdict. */
export interface GuardedVerdict {
  readonly check?: string;
  readonly verdict?: string;
  readonly reason?: string;
}

/**
 * The check a verdict counts as here. Only an item's failure can be left out of a message, so a
 * verdict on the message as a whole counts as a check of its own. These verdicts are the one that
 * the gate marks as deciding the message, the one on the message's terms, which names no terms
 * rule (an item's always does), and the one on what the operation needs, which names CORE-IN-20 or
 * CORE-IN-21. An item's terms that cannot be read refuse the message too, but only after a needed
 * kind that is not covered (section 5.2), so they are a check of their own.
 */
export function guardedCheck(
  part: string,
  {
    check,
    rule,
    reason,
    decidesMessage,
  }: {
    readonly check?: string;
    readonly rule?: string;
    readonly reason?: string;
    readonly decidesMessage?: boolean;
  },
): string | undefined {
  if (part !== "inbound-gate") return check;
  if (rule === "CORE-IN-21") return COVERAGE;
  if (check === "conversation") return check;
  if (decidesMessage || (check === "terms" && !rule) || rule === "CORE-IN-20")
    return `message ${check}`;
  return check === "terms" && reason === "unsupported-term" ? UNREADABLE_TERMS : check;
}

/** The verdict on whether every kind that the operation needs is covered (CORE-IN-21). */
const COVERAGE = "coverage";
/** An item's terms that cannot be read. */
const UNREADABLE_TERMS = "item terms unreadable";

/**
 * What comes before each outcome in the order of CORE-C-3a. Inbound: refuse, the hold, ask for
 * more, admit. Outbound: stop, ask for more, step-up authorization, go.
 */
const RULED_OUT: Readonly<Record<string, readonly string[]>> = {
  "outbound-gate ask-principal": ["fail", "ask-more"],
  "outbound-gate ask-more": ["fail"],
  "inbound-gate ask-principal": ["fail", "indeterminate"],
  "inbound-gate ask-more": ["fail", "indeterminate", "ask-principal"],
};

/** An inbound verdict that holds the message ends its run: no check follows it (CORE-C-3a). */
export function endsRun(part: string, verdict: string | undefined): boolean {
  return part === "inbound-gate" && verdict === "ask-principal";
}

/**
 * What is wrong with ending a gate run in this decision, or nothing. An inbound hold is the
 * decision of its run, so the two have the same outcome and reason, and no run holds a message
 * without one.
 */
export function endingProblem(
  part: string,
  verdicts: readonly GuardedVerdict[],
  outcome: string | undefined,
  reason: string | undefined,
): string | undefined {
  const over = overruling(part, verdicts, outcome);
  if (over.length) return `ends in ${outcome} over ${over.join(", ")}`;
  const misfit = verdicts.find(
    ({ check, verdict }) => check === "conversation" && verdict === "fail",
  );
  if (misfit && (outcome !== "refuse" || reason !== misfit.reason))
    return `ends in ${outcome} for ${reason} after conversation failed for ${misfit.reason}`;
  const hold = verdicts.find(({ verdict }) => endsRun(part, verdict));
  if (hold && (outcome !== "ask-principal" || reason !== hold.reason))
    return `ends in ${outcome} for ${reason} after a hold for ${hold.reason}`;
  if (!hold && part === "inbound-gate" && outcome === "ask-principal")
    return "asks the principal without a hold";
  return undefined;
}

/** The verdicts of a gate run that must not end in this outcome because of them. */
export function overruling(
  part: string,
  verdicts: readonly GuardedVerdict[],
  outcome: string | undefined,
): readonly string[] {
  // A needed kind that is not covered is asked for before an item's terms refuse the message.
  const uncovered = verdicts.some((v) => v.check === COVERAGE && v.verdict === "ask-more");
  const over = verdicts
    .filter(({ check }) => !(uncovered && outcome === "ask-more" && check === UNREADABLE_TERMS))
    .filter(({ check, verdict }) => rulesOut(part, outcome, check, verdict))
    .map(({ verdict }) => verdict ?? "no verdict");
  return [...new Set(over)];
}

/** Whether a gate run that holds this verdict must not end in this outcome. */
function rulesOut(
  part: string,
  outcome: string | undefined,
  check: string | undefined,
  verdict: string | undefined,
): boolean {
  const failed = verdict === "fail" || verdict === "indeterminate";
  // A statement can also need more support, such as a second source. One that the operation needs
  // has already ended the run in ask-more.
  const itemLeftOut =
    part === "inbound-gate" &&
    ITEM_CHECKS.has(check ?? "") &&
    (failed || (check === "fitness" && verdict === "ask-more"));
  if (outcome === "go" || outcome === "admit")
    return verdict !== "pass" && verdict !== "not-applicable" && !itemLeftOut;
  // A message that the sender could still cure is an ask for more, not a refusal (CORE-C-3), and
  // its verdict says so. A failure of the message itself is never one, whatever its reason code.
  return !itemLeftOut && (RULED_OUT[`${part} ${outcome}`] ?? []).includes(verdict ?? "");
}

/** CORE-C-7 closes a waiting question without an answer or a new verdict. */
export const HOLD_CLOSURES = ["stopped-by-principal", "status-withdrawn"] as const;
export function closesHold(reason: string | undefined): boolean {
  return HOLD_CLOSURES.some((code) => code === reason);
}

type HoldEvent = {
  agent: string;
  part: string;
  kind: string;
  outcome?: string;
  verdict?: string;
  reason?: string;
  approvalDecision?: string;
  actionDigest?: string;
  messageId?: string;
  messageDigest?: string;
};

function closingDecision(event: HoldEvent): boolean {
  const inbound = event.part === "inbound-gate";
  return (
    (event.reason === "approval-denied" || closesHold(event.reason)) &&
    (event.outcome ?? (event.verdict === "fail" ? (inbound ? "refuse" : "stop") : undefined)) ===
      (inbound ? "refuse" : "stop")
  );
}

export function closesWaitingQuestion(
  events: readonly HoldEvent[],
  decision: HoldEvent,
  outline = false,
): boolean {
  if (!closingDecision(decision)) return false;
  if (outline) {
    // An outline has no subject digests, so it can only count questions asked and closed at each gate.
    let waiting = 0;
    for (const event of events) {
      if (
        event.agent !== decision.agent ||
        event.part !== decision.part ||
        event.kind !== "decision"
      )
        continue;
      if ((event.outcome ?? event.verdict) === "ask-principal") waiting++;
      else if (closingDecision(event) && waiting) waiting--;
    }
    return waiting > 0;
  }
  const inbound = decision.part === "inbound-gate";
  const same = (event: HoldEvent) =>
    inbound
      ? !!decision.messageDigest &&
        event.messageDigest === decision.messageDigest &&
        event.messageId === decision.messageId
      : !!decision.actionDigest && event.actionDigest === decision.actionDigest;
  let requested = false;
  for (const event of events.slice().reverse()) {
    if (event.agent !== decision.agent || !same(event)) continue;
    if (
      event.kind === "principal-reply" &&
      event.approvalDecision &&
      !(decision.reason === "approval-denied" && event.approvalDecision === "deny")
    )
      return false;
    if (event.kind === "ask-principal" && event.part === "principal") requested = true;
    if (event.kind === "decision" && event.part === decision.part)
      return requested && (event.outcome ?? event.verdict) === "ask-principal";
  }
  return false;
}
