// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { cn } from "../../lib/utils.js";
export type CountBadgeProps = { count: number; label?: string; className?: string };
export function countBadgeText(count: number): string {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new RangeError("CountBadge requires a nonnegative safe integer");
  return count > 99 ? "99+" : String(count);
}

export function CountBadge({ count, label = "unread", className }: CountBadgeProps) {
  return (
    <span className={cn("suite-count", className)} role="status" aria-label={`${count} ${label}`}>
      <span aria-hidden="true">{countBadgeText(count)}</span>
    </span>
  );
}
