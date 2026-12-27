// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { type Allocation, formatMoney, money, parseMoney } from "../lib/budget";
import { saveBudgetAssignments, withAssignments } from "../lib/data/budget";
import type { Category } from "../lib/model";
import { useMoney } from "../state/money-context";
import { amountText, typedAmount } from "./money-forms";

export const assignedId = (currency: string, category: Category) =>
  `mon-assigned-${currency}-${encodeURIComponent(category.id)}`;

/** Wait for an in-flight assignment before leaving. A failed write keeps the page's draft. */
export function useSaveAssignments(month: string) {
  const { session, mutate } = useMoney();
  return (
    changes: readonly Allocation[],
    expected: readonly Allocation[],
    action: "edit" | "undo" | "copy" = "edit",
  ) => {
    let receipt: Awaited<ReturnType<typeof saveBudgetAssignments>>;
    const write = mutate(
      async () => {
        receipt = await saveBudgetAssignments(
          session,
          month,
          changes,
          expected,
          action === "copy" ? "unchanged" : action === "undo" ? "undo" : false,
        );
      },
      // Keep the Undo action while it is pending so a failed write can be retried.
      action === "undo"
        ? undefined
        : (snapshot) => ({
            ...snapshot,
            budgets: withAssignments(snapshot.budgets, month, changes),
          }),
    );
    const release = warnBeforeLeaving(undefined, { save: () => write });
    return write
      .finally(release)
      .then((success) => (success ? (receipt ?? "unchanged") : "failed"));
  };
}

interface Draft {
  typed: string;
  expected: readonly Allocation[];
}

export function AssignmentInput({
  category,
  currency,
  month,
  assigned,
  canRestore,
}: {
  category: Category;
  currency: string;
  month: string;
  assigned: number;
  canRestore: boolean;
}) {
  const { budgets, budgetProblem, saving } = useMoney();
  const write = useSaveAssignments(month);
  const id = assignedId(currency, category);
  const label = `${category.label} (${currency})`;
  const current = formatMoney(money(currency, assigned));
  const [draft, setDraft] = useState<Draft>();
  const [failed, setFailed] = useState<string>();
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ before: Allocation; after: Allocation }>();
  const editGeneration = useRef(0);
  const cancel = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const unsaved = !!draft || failed !== undefined;
  useEffect(() => (unsaved ? warnBeforeLeaving() : undefined), [unsaved]);
  useEffect(() => {
    if (last && last.after.amount.minor !== assigned) setLast(undefined);
  }, [assigned, last]);
  const reset = () => {
    setDraft(undefined);
    setFailed(undefined);
    setError("");
  };
  const change = (typed: string) => {
    ++editGeneration.current;
    setDraft({
      typed,
      expected:
        draft?.expected ??
        budgets
          .find((file) => file.month === month)
          ?.assignments.filter(
            (row) => row.categoryId === category.id && row.amount.currency === currency,
          ) ??
        [],
    });
    setError("");
    setFailed(undefined);
  };
  const save = async () => {
    if (!draft || cancel.current || budgetProblem) return;
    const { typed, expected } = draft;
    let amount: Allocation["amount"];
    try {
      const read = typedAmount(currency, typed.trim() || "0", { known: current, anySign: true });
      if (read.message !== undefined) return setError(read.message);
      amount = parseMoney(currency, read.value);
    } catch {
      setError(`Enter an exact amount in ${currency}.`);
      return;
    }
    reset();
    if (amount.minor === assigned) return;
    const after = { categoryId: category.id, amount };
    const attempt = ++editGeneration.current;
    const result = await write([after], expected);
    if (attempt !== editGeneration.current) return;
    if (result === "written") {
      const before = expected[0] ?? { categoryId: category.id, amount: money(currency, 0) };
      setLast({ before, after });
    } else if (result === "unchanged") setLast(undefined);
    else {
      setFailed(typed);
      setError("Couldn't save this assignment. Review the refreshed amount and try again.");
    }
  };
  return (
    <div className="mon-budget-input">
      <Input
        ref={input}
        id={id}
        aria-label={`Assigned to ${label}`}
        inputMode="decimal"
        readOnly={!!budgetProblem}
        value={draft?.typed ?? current}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => change(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") {
            event.preventDefault();
            cancel.current = event.key === "Escape";
            if (cancel.current) reset();
            event.currentTarget.blur();
            cancel.current = false;
          }
        }}
      />
      {error && (
        <span id={`${id}-error`} className="mon-rules-error" role="alert">
          {error}
        </span>
      )}
      {failed !== undefined && (
        <div className="mon-actions">
          <Button
            size="sm"
            variant="outline"
            aria-label={`Restore ${failed || "0"} for ${label}`}
            onClick={() => {
              change(failed);
              input.current?.focus();
            }}
          >
            Restore {failed || "0"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Dismiss draft for ${label}`}
            onClick={() => {
              reset();
              input.current?.focus();
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      {canRestore && last && last.after.amount.minor === assigned && !unsaved && (
        <Button
          variant="ghost"
          size="sm"
          disabled={saving || !!budgetProblem}
          aria-label={`Undo assignment for ${label}`}
          title={`Restore ${amountText(formatMoney(last.before.amount), currency)}`}
          onClick={() => {
            input.current?.focus();
            void write([last.before], [last.after], "undo");
          }}
        >
          Undo
        </Button>
      )}
    </div>
  );
}
