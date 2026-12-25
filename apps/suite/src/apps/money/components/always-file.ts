// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { Transaction } from "@jeswr/solid-money";
import { toast } from "@jeswr/suite-ui";
import { useRef } from "react";
import { titleOf, unnamedExpense } from "../lib/data/figures";
import { alwaysFile, MAX_VALUE, ruleMatches, saveRules } from "../lib/data/rules";
import { useMoney } from "../state/money-context";

/**
 * After a person files an imported payment, or corrects its category, offers to do the same with
 * every later one of that name. Nothing is offered that a rule already does.
 */
export function useAlwaysFile() {
  // The category may have been made a moment ago, in the same step.
  const current = useMoney();
  const latest = useRef(current);
  latest.current = current;
  return (row: Transaction, category: string) => {
    const money = latest.current;
    if (
      money.rulesProblem ||
      unnamedExpense(row) ||
      row.category === category ||
      !(row.category || row.derivedFrom)
    )
      return;
    const value = titleOf(row).trim();
    const label = money.categories.find(({ id }) => id === category)?.label;
    if (!label || !value || value.length > MAX_VALUE) return;
    const { category: _before, ...unfiled } = row;
    if (
      ruleMatches(money.rules, money.categories, [{ ...unfiled, description: value }]).has(category)
    )
      return;
    const rule = { id: crypto.randomUUID(), match: "equals", value, category } as const;
    toast(`Always file “${value}” under ${label}?`, {
      duration: 12_000,
      action: {
        label: "Always",
        onClick: () =>
          void money
            .mutate(() => saveRules(money.session, (rules) => alwaysFile(rules, rule)))
            .then((saved) => {
              if (saved) toast.success("Saved. You can change this in Rules.");
            }),
      },
    });
  };
}
