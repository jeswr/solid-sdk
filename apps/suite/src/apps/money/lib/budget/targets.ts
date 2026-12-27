// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { Allocation, Envelope } from "./envelopes";
import { validateMoney } from "./money";
import { BudgetError, checked, date, identity, integer, month } from "./validation";

/** Start with a budget month. A deadline can be a month or a day within it. */
export interface BudgetTarget extends Allocation {
  readonly start: string;
  readonly end?: string | undefined;
  readonly repeat?: "P1M" | "P1Y" | undefined;
}

export function validateTarget({ categoryId, amount, start, end, repeat }: BudgetTarget) {
  identity(categoryId);
  validateMoney(amount);
  if (amount.minor <= 0) throw new BudgetError("invalid-amount");
  month(start);
  if (end === undefined) {
    if (repeat !== "P1M" && repeat !== "P1Y") throw new BudgetError("invalid-period");
  } else {
    if (end.length === 7) month(end);
    else date(end);
    if (end < start || repeat !== undefined) throw new BudgetError("invalid-period");
  }
}

const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));

/**
 * Set aside a fixed contribution each month, or build up a balance by the deadline.
 * Round up to a whole minor unit. Rollover already includes any rounding from last month.
 * The current month's spending is deliberately absent so a purchase can't ask for funds twice.
 */
export function targetProgress(
  target: BudgetTarget,
  selected: string,
  envelope: Pick<Envelope, "rollover" | "assigned"> | undefined,
  ready: number,
) {
  validateTarget(target);
  month(selected);
  if (selected < target.start) return { status: "upcoming" } as const;
  if (target.end && selected > target.end) return { status: "past" } as const;
  const { repeat, start, end } = target;
  const monthsLeft = end
    ? monthIndex(end) - monthIndex(selected) + 1
    : repeat === "P1Y"
      ? 12 - ((monthIndex(selected) - monthIndex(start)) % 12)
      : 1;
  const carried = repeat === "P1M" ? 0 : integer(envelope?.rollover ?? 0);
  const remaining = BigInt(target.amount.minor) - BigInt(carried);
  // Spread a shortfall over the months left. Any surplus offsets money moved out in full.
  const share =
    remaining > 0n ? (remaining + BigInt(monthsLeft - 1)) / BigInt(monthsLeft) : remaining;
  const shortfall = share - BigInt(integer(envelope?.assigned ?? 0));
  const needed = checked(Math.max(0, Number(shortfall)));
  const setAside = Math.max(0, Math.min(needed, integer(ready)));
  return { status: "active", monthsLeft, needed, setAside } as const;
}
