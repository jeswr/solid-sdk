// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The verdicts that rule out an outcome (CORE-C-2, CORE-C-3a). The runtime refuses to record an
 * outcome over one of them, and the check on recorded traces applies the same rules.
 */

/** An item can fail these inside a message that is admitted, and is then left out (section 5.2). */
const ITEM_CHECKS: ReadonlySet<string> = new Set(["source", "terms", "fitness"]);

const RULED_OUT: Readonly<Record<string, readonly string[]>> = {
  "outbound-gate ask-principal": ["fail", "ask-more"],
  "outbound-gate ask-more": ["fail"],
  // An unresolved inbound check requires evidence or a refusal (CORE-C-3).
  "inbound-gate ask-principal": ["fail", "ask-more", "indeterminate"],
};

/** Whether a gate run that holds this verdict must not end in this outcome. */
export function rulesOut(
  part: string,
  outcome: string | undefined,
  check: string | undefined,
  verdict: string | undefined,
): boolean {
  if (outcome === "go" || outcome === "admit") {
    if (verdict === "pass" || verdict === "not-applicable") return false;
    if (part !== "inbound-gate" || !ITEM_CHECKS.has(check ?? "")) return true;
    // A statement can also need more support, such as a second source. One that the operation needs
    // has already ended the run in ask-more.
    return !(
      verdict === "fail" ||
      verdict === "indeterminate" ||
      (check === "fitness" && verdict === "ask-more")
    );
  }
  return (RULED_OUT[`${part} ${outcome}`] ?? []).includes(verdict ?? "");
}
