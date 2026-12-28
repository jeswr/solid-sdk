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

/**
 * The check a verdict counts as here. Only an item's failure can be left out of a message, so a
 * verdict on the message as a whole counts as a check of its own. Such a verdict is the one on the
 * message's terms, which names no terms rule (an item's always does), and the one on what the
 * operation needs, which names CORE-IN-20 or CORE-IN-21.
 */
export function guardedCheck(
  part: string,
  check: string | undefined,
  rule: string | undefined,
): string | undefined {
  const onMessage =
    part === "inbound-gate" &&
    ((check === "terms" && !rule) || rule === "CORE-IN-20" || rule === "CORE-IN-21");
  return onMessage ? `message ${check}` : check;
}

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

/** Whether a gate run that holds this verdict must not end in this outcome. */
export function rulesOut(
  part: string,
  outcome: string | undefined,
  check: string | undefined,
  verdict: string | undefined,
  reason?: string,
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
  // A message that the sender could still cure is an ask for more, not a refusal (CORE-C-3).
  // Outside the item checks the gate asks again over one failure only: a mandate that another
  // mandate credential could widen (CORE-IN-7). A candidate reason says nothing more there.
  const mayBeCured =
    part === "inbound-gate" &&
    failed &&
    check === "authority" &&
    reason === "representation-out-of-scope";
  return (
    !itemLeftOut && !mayBeCured && (RULED_OUT[`${part} ${outcome}`] ?? []).includes(verdict ?? "")
  );
}
