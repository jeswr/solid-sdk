// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The verdicts that rule out an outcome (CORE-C-2, CORE-C-3a). The runtime refuses to record an
 * outcome over one of them, and the check on recorded traces applies the same rules.
 */

/** An item can fail these inside a message that is admitted, and is then left out (section 5.2). */
const ITEM_CHECKS: ReadonlySet<string> = new Set(["source", "terms", "fitness"]);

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

const RULED_OUT: Readonly<Record<string, readonly string[]>> = {
  "outbound-gate ask-principal": ["fail", "ask-more"],
  "outbound-gate ask-more": ["fail"],
  // An unresolved inbound check requires evidence or a refusal (CORE-C-3). An item's own failure
  // is left out here as in an admitted message.
  "inbound-gate ask-principal": ["fail", "ask-more", "indeterminate"],
};

/** Whether a gate run that holds this verdict must not end in this outcome. */
export function rulesOut(
  part: string,
  outcome: string | undefined,
  check: string | undefined,
  verdict: string | undefined,
): boolean {
  // A statement can also need more support, such as a second source. One that the operation needs
  // has already ended the run in ask-more.
  const itemLeftOut =
    part === "inbound-gate" &&
    ITEM_CHECKS.has(check ?? "") &&
    (verdict === "fail" ||
      verdict === "indeterminate" ||
      (check === "fitness" && verdict === "ask-more"));
  if (outcome === "go" || outcome === "admit")
    return verdict !== "pass" && verdict !== "not-applicable" && !itemLeftOut;
  return !itemLeftOut && (RULED_OUT[`${part} ${outcome}`] ?? []).includes(verdict ?? "");
}
