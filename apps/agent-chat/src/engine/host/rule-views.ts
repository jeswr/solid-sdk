// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import type { OwnerMandate } from "@jeswr/agent-reference/host";

export function ruleViews({ autonomous, withApproval }: OwnerMandate) {
  return [autonomous, withApproval].flatMap((policy, index) =>
    (policy?.permissions ?? []).map(({ id, action, target, constraints }) => ({
      id,
      action,
      target,
      constraints,
      asks: index === 1,
    })),
  );
}
