// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { addAmounts } from "@jeswr/solid-money";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useId, useState } from "react";
import { type Allocation, type CurrencyBudget, formatMoney, money } from "../lib/budget";
import { useMoney } from "../state/money-context";
import { useSaveAssignments } from "./budget-assignment";
import { monthTitle } from "./format";
import { amountText } from "./money-forms";
import { focusMoneyHeading } from "./money-states";

/** The figures under a shortcut are for this option only, with one total per currency. */
export function CopyOption({
  label,
  rows,
  currencies,
  secondary,
  onCopy,
}: {
  label: string;
  rows: readonly Allocation[];
  currencies: readonly CurrencyBudget[];
  secondary?: boolean;
  onCopy: (rows: readonly Allocation[]) => void;
}) {
  const id = useId();
  const { saving } = useMoney();
  const totals = new Map<string, string>();
  for (const { amount } of rows) {
    totals.set(
      amount.currency,
      addAmounts(totals.get(amount.currency) ?? "0", formatMoney(amount)),
    );
  }
  return (
    <div className="mon-copy-option">
      <Button
        variant={secondary ? "outline" : "default"}
        disabled={saving}
        onClick={() => onCopy(rows)}
        aria-describedby={id}
      >
        {label}
      </Button>
      <div id={id} className="mon-hint">
        {[...totals].map(([currency, total]) => {
          const ready = currencies.find((row) => row.currency === currency)?.availableToBudget ?? 0;
          const balance = addAmounts(
            formatMoney(money(currency, ready)),
            total.startsWith("-") ? total.slice(1) : `-${total}`,
          );
          return (
            <p key={currency}>
              {amountText(total, currency)} ·{" "}
              {balance.startsWith("-") ? (
                <span className="mon-rules-error">
                  {amountText(balance.slice(1), currency)} over-assigned
                </span>
              ) : (
                `${amountText(balance, currency)} left to assign`
              )}
            </p>
          );
        })}
      </div>
    </div>
  );
}

interface Copied {
  month: string;
  rows: readonly Allocation[];
}

/** Copy only into an empty month. Undo never puts back amounts edited since the copy. */
export function useBudgetCopy(month: string, assigned: readonly Allocation[], withheld: boolean) {
  const { saving } = useMoney();
  const write = useSaveAssignments(month);
  const [copied, setCopied] = useState<Copied>();
  const copy = async (rows: readonly Allocation[]) => {
    if (withheld || saving || assigned.some((row) => row.amount.minor !== 0)) return;
    if ((await write(rows, assigned, "copy")) === "written") {
      setCopied({ month, rows });
      focusMoneyHeading();
    }
  };
  const untouched =
    copied?.month === month
      ? copied.rows.filter((row) =>
          assigned.some(
            (other) =>
              other.categoryId === row.categoryId &&
              other.amount.currency === row.amount.currency &&
              other.amount.minor === row.amount.minor,
          ),
        )
      : [];
  // Forget a subsequent edit even if another action later restores the same number.
  useEffect(() => {
    if (copied && !withheld && !saving && untouched.length !== copied.rows.length)
      setCopied(untouched.length ? { month, rows: untouched } : undefined);
  }, [copied, month, saving, untouched, withheld]);
  const undo = async () => {
    const zero = untouched.map(({ categoryId, amount }) => ({
      categoryId,
      amount: money(amount.currency, 0),
    }));
    if ((await write(zero, untouched, "undo")) !== "failed") {
      setCopied(undefined);
      focusMoneyHeading();
    }
  };
  const notice = !withheld && untouched.length > 0 && (
    <div className="mon-copy-notice">
      <p role="status">Copied amounts for {monthTitle(month)}. Undo keeps any later edits.</p>
      <Button variant="outline" size="sm" disabled={saving} onClick={undo}>
        Undo copied amounts
      </Button>
    </div>
  );
  return { copy, notice };
}
