// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import {
  money as amountOf,
  type CurrencyBudget,
  formatMoney,
  type Money,
  parseMoney,
} from "../lib/budget";
import {
  type BudgetFile,
  budgetMove,
  saveBudgetAssignments,
  withAssignments,
} from "../lib/data/budget";
import type { Category } from "../lib/model";
import { type Snapshot, useIncompleteFigures, useMoney } from "../state/money-context";
import { categoryLook } from "./category-look";
import { amountText, FormActions, Modal, MoneySelect, typedAmount } from "./money-forms";

/** The money that has come in and isn't set aside for a category. */
const READY = "ready";

/** Moves part of one category's budget to another, such as to cover one that is over. */
export function MoveMoney({
  budget,
  month,
  to: startTo,
  categories,
  onClose,
}: {
  budget: CurrencyBudget;
  month: string;
  /** The category to cover, which starts with what it is over by. */
  to?: string | undefined;
  /** The ones money can be set aside for. */
  categories: readonly Category[];
  onClose: () => void;
}) {
  const money = useMoney();
  const unavailable = useIncompleteFigures().budgets;
  const id = useId();
  const { currency } = budget;
  const say = (minor: number) => amountText(formatMoney(amountOf(currency, minor)), currency);
  const leftIn = (categoryId: string) =>
    categoryId === READY
      ? budget.availableToBudget
      : (budget.envelopes.find((row) => row.categoryId === categoryId)?.available ?? 0);
  const nameOf = (categoryId: string) =>
    categoryId === READY
      ? "Ready to assign"
      : (categories.find((row) => row.id === categoryId)?.label ?? "");
  /** Most first, and what isn't set aside for anything before all of them. */
  const sources = [
    READY,
    ...categories.map((row) => row.id).sort((a, b) => leftIn(b) - leftIn(a)),
  ].filter((categoryId) => leftIn(categoryId) > 0);
  const over = startTo ? Math.max(0, -leftIn(startTo)) : 0;
  const [to, setTo] = useState(startTo ?? "");
  const [from, setFrom] = useState(
    () =>
      sources.find((source) => leftIn(source) >= over) ??
      // None has it all, so the one with most gives what it can.
      [...sources].sort((a, b) => leftIn(b) - leftIn(a))[0] ??
      "",
  );
  /** What the form fills in: all that is over, or as much of it as that place has. */
  const filled = (source: string) =>
    over ? formatMoney(amountOf(currency, Math.min(over, leftIn(source)))) : "";
  const start = filled(from);
  const [initial] = useState({ from, to, start });
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState(start);
  const [error, setError] = useState("");
  const save = async () => {
    if (pending || money.saving || unavailable) return;
    const read = typed.trim()
      ? typedAmount(currency, typed, { known: start })
      : { message: "Enter an amount, such as 12.50" };
    if (read.message !== undefined || read.value === undefined) return setError(read.message ?? "");
    if (!from || !to) return setError("Choose where the money comes from and where it goes.");
    let amount: Money;
    try {
      amount = parseMoney(currency, read.value);
    } catch {
      return setError("Enter a smaller amount.");
    }
    if (amount.minor > leftIn(from))
      return setError(
        `${nameOf(from)} has ${say(leftIn(from))} left. Move less, or choose another.`,
      );
    const assignments = money.budgets.find((file) => file.month === month)?.assignments ?? [];
    const move = budgetMove(assignments, { from: from === READY ? undefined : from, to, amount });
    const show = (changes: BudgetFile["assignments"]) => (snapshot: Snapshot) => ({
      ...snapshot,
      budgets: withAssignments(snapshot.budgets, month, changes),
    });
    const { mutate, session } = money;
    // Keep the draft in the sheet until the pod has accepted the change.
    setPending(true);
    setError("");
    const saved = await mutate(() =>
      saveBudgetAssignments(session, month, move.changes, assignments, "unchanged"),
    );
    setPending(false);
    if (!saved) return setError("Couldn't move the money. Check the amounts and try again.");
    onClose();
    toast.success(`Moved ${say(amount.minor)} from ${nameOf(from)} to ${nameOf(to)}`, {
      duration: 8000,
      action: {
        label: "Undo",
        onClick: () =>
          void mutate(
            () => saveBudgetAssignments(session, month, move.back, move.changes, "undo"),
            show(move.back),
          ),
      },
    });
  };
  /** How much the category is over by once this has moved. */
  const still = () => {
    if (!over || to !== startTo) return 0;
    const { value } = typedAmount(currency, typed, { known: start });
    try {
      return value === undefined ? 0 : over - parseMoney(currency, value).minor;
    } catch {
      return 0;
    }
  };
  const stays = still();
  const option = (categoryId: string) => ({
    value: categoryId,
    label: unavailable ? nameOf(categoryId) : `${nameOf(categoryId)} · ${say(leftIn(categoryId))}`,
    ...(categoryId === READY ? {} : { look: categoryLook(categoryId, money.categories) }),
  });
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      unsaved={typed !== initial.start || from !== initial.from || to !== initial.to}
      title={startTo ? `Cover ${nameOf(startTo)}` : "Move money"}
      description={
        startTo && !unavailable
          ? `It is ${say(over)} over. Take that from somewhere with money left.`
          : "Change where this month's money is set aside. Nothing leaves your accounts."
      }
      initialFocus={`${id}-amount`}
    >
      {sources.length || initial.from ? (
        <form
          className="mon-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label htmlFor={`${id}-amount`}>
            Amount ({currency})
            <Input
              id={`${id}-amount`}
              disabled={pending}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={typed}
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-error`}
              onChange={(event) => {
                setTyped(event.target.value);
                setError("");
              }}
            />
          </label>
          {/* Refresh the native option labels too when the balances must be hidden. */}
          <MoneySelect
            key={unavailable ? "from-paused" : "from"}
            label="From"
            disabled={pending || unavailable}
            value={from}
            onChange={(value) => {
              setFrom(value);
              if (typed === start) setTyped(filled(value));
              setError("");
              if (value === to) setTo("");
            }}
            options={sources.map(option)}
          />
          <MoneySelect
            key={unavailable ? "to-paused" : "to"}
            label="To"
            disabled={pending || unavailable}
            placeholder="Choose a category"
            value={to}
            onChange={(value) => {
              setTo(value);
              setError("");
            }}
            options={categories.filter((row) => row.id !== from).map((row) => option(row.id))}
          />
          {!unavailable && stays > 0 && (
            <p className="mon-hint" role="status">
              {nameOf(to)} will still be {say(stays)} over.
            </p>
          )}
          {unavailable && (
            <p role="status" className="mon-rules-warning">
              Refresh your budget before moving money.{" "}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={async () => {
                  await money.refresh();
                  document.getElementById(`${id}-amount`)?.focus();
                }}
              >
                Retry budget
              </Button>
            </p>
          )}
          <p id={`${id}-error`} role="alert" className="mon-rules-error">
            {!unavailable && error}
          </p>
          <FormActions>
            <Button type="submit" disabled={money.saving || unavailable || pending}>
              Move money
            </Button>
          </FormActions>
        </form>
      ) : (
        <p>
          No category has money left, and all that has come in is set aside. When more comes in, set
          an amount for the category.
        </p>
      )}
    </Modal>
  );
}
