// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { Check, Target } from "lucide-react";
import { useId, useRef, useState } from "react";
import { type CurrencyBudget, type Envelope, formatMoney, money, parseMoney } from "../lib/budget";
import { type BudgetTarget, targetProgress } from "../lib/budget/targets";
import { month as checkMonth, date } from "../lib/budget/validation";
import { sameTarget, saveTarget } from "../lib/data/targets";
import type { Category } from "../lib/model";
import { setAsideForTarget } from "../state/fund-target";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { dateText, monthTitle } from "./format";
import { amountText, FormActions, Modal, typedAmount } from "./money-forms";

export interface TargetEdit {
  category: Category;
  currency: string;
  month: string;
  target: BudgetTarget | undefined;
}

const say = (currency: string, minor: number) =>
  amountText(formatMoney(money(currency, minor)), currency);
function label({ amount, repeat, end }: BudgetTarget) {
  const total = say(amount.currency, amount.minor);
  if (end) return `${total} by ${end.length === 7 ? monthTitle(end) : dateText(end)}`;
  return `${total} ${repeat === "P1M" ? "monthly" : "yearly"}`;
}

export function progressFor(
  target: BudgetTarget,
  month: string,
  row: Envelope | undefined,
  ready: number,
) {
  const { currency } = target.amount;
  try {
    const progress = targetProgress(target, month, row, ready);
    if (progress.status === "upcoming") return { text: `Starts ${monthTitle(target.start)}` };
    if (progress.status === "past") return { text: "Target date passed" };
    if (!progress.needed) return { text: "Funded this month", met: true };
    return {
      text: `${say(currency, progress.needed)} needed this month`,
      needed: progress.needed,
      setAside: progress.setAside,
    };
  } catch {
    return { text: "This amount is too large to calculate." };
  }
}

/** Funding is a separate, explicit action from setting or editing a target. */
export function TargetControl({
  edit,
  row,
  ready,
  onEdit,
}: {
  edit: TargetEdit;
  row: Envelope | undefined;
  ready: number;
  onEdit: (edit: TargetEdit) => void;
}) {
  const { mutate, session, today, saving } = useMoney();
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { category, month, currency, target } = edit;
  const progress = target && progressFor(target, month, row, ready);
  const offer = progress?.setAside;
  const fund = async (goal: BudgetTarget, minor: number) => {
    let undo: (() => Promise<void>) | undefined;
    const saved = await mutate(async () => {
      undo = await setAsideForTarget(session, goal, month, today, minor);
    });
    if (!saved || !undo) return;
    const back = undo;
    toast.success(`Set aside ${say(currency, minor)} for ${category.label}`, {
      duration: 10000,
      action: { label: "Undo", onClick: () => void mutate(back) },
    });
  };
  return (
    <div className="mon-target">
      <button
        type="button"
        ref={button}
        className="mon-target-edit"
        aria-label={`${target ? "Edit" : "Set"} target for ${category.label} (${currency})`}
        aria-describedby={progress ? `${id}-target ${id}-status` : undefined}
        aria-haspopup="dialog"
        onClick={() => onEdit(edit)}
      >
        <Target size={15} aria-hidden="true" />
        <span id={`${id}-target`}>{target ? label(target) : "Set target"}</span>
      </button>
      {progress && (
        <span className="mon-target-state" id={`${id}-status`}>
          {progress.met && <Check size={15} aria-hidden="true" />}
          {progress.text}
        </span>
      )}
      {target && offer ? (
        <Button
          variant="outline"
          size="sm"
          disabled={saving}
          aria-label={`Set aside ${say(currency, offer)} for ${category.label}`}
          onClick={(event) => {
            // The action disappears once funded. Leave the keyboard on this category.
            if (document.activeElement === event.currentTarget) button.current?.focus();
            void fund(target, offer);
          }}
        >
          Set aside {say(currency, offer)}
        </Button>
      ) : null}
    </div>
  );
}

const schedules = [
  ["P1M", "Monthly"],
  ["P1Y", "Yearly"],
  ["once", "By a date"],
] as const;
type Schedule = (typeof schedules)[number][0];

export function TargetDialog({
  edit,
  budget,
  onClose,
}: {
  edit: TargetEdit;
  budget: CurrencyBudget | undefined;
  onClose: () => void;
}) {
  const { category, currency, month, target } = edit;
  const state = useMoney();
  const { mutate, session } = state;
  const unavailable =
    useIncompleteFigures().budgets ||
    !budget ||
    state.problems?.some(({ kind }) => kind === "targets") ||
    !state.categories.some((row) => row.id === category.id);
  const id = useId();
  const firstAmount = target ? formatMoney(target.amount) : "";
  const firstSchedule = target ? (target.repeat ?? "once") : "P1M";
  const firstStart = target?.start ?? month;
  const [typed, setTyped] = useState(firstAmount);
  const [schedule, setSchedule] = useState<Schedule>(firstSchedule);
  const [start, setStart] = useState(firstStart);
  const [end, setEnd] = useState(target?.end ?? "");
  const [expected, setExpected] = useState(target);
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const dirty =
    typed !== firstAmount ||
    schedule !== firstSchedule ||
    start !== firstStart ||
    end !== (target?.end ?? "");
  const latest = state.targets?.find(
    (row) => row.categoryId === category.id && row.amount.currency === currency,
  );
  const changed = !sameTarget(expected, latest);
  const read = () => {
    if (!typed.trim()) return { field: "amount", error: "Enter a target amount." };
    const amount = typedAmount(currency, typed, { known: firstAmount });
    if (amount.message !== undefined) return { field: "amount", error: amount.message };
    try {
      checkMonth(start);
    } catch {
      return { field: "start", error: "Choose a starting month." };
    }
    if (schedule === "once") {
      try {
        if (target?.end?.length === 7) checkMonth(end);
        else date(end);
      } catch {
        return { field: "end", error: "Choose a date." };
      }
      if (end < start)
        return { field: "end", error: "Choose a date in or after the starting month." };
    }
    try {
      const next: BudgetTarget = {
        categoryId: category.id,
        amount: parseMoney(currency, amount.value),
        start,
        ...(schedule === "once" ? { end } : { repeat: schedule }),
      };
      return { next };
    } catch {
      return { field: "amount", error: "Enter a smaller amount." };
    }
  };
  const draft = read();
  const progress =
    draft.next && budget && !unavailable
      ? progressFor(
          draft.next,
          month,
          budget.envelopes.find((row) => row.categoryId === category.id),
          budget.availableToBudget,
        )
      : undefined;
  const field = (name: string) => ({
    id: `${id}-${name}`,
    "aria-invalid": submitted && draft.field === name,
    "aria-describedby": submitted && draft.field === name ? `${id}-error` : undefined,
    disabled: pending,
  });
  const save = async (next: BudgetTarget | undefined) => {
    setPending(true);
    setMessage("");
    const saved = await mutate(() => saveTarget(session, next, expected));
    setPending(false);
    if (!saved) {
      setMessage("Couldn't save the target. Your changes are still here.");
      return;
    }
    onClose();
    if (!next && expected) {
      toast.success(`Removed the target for ${category.label}`, {
        duration: 10000,
        action: {
          label: "Undo",
          onClick: () => void mutate(() => saveTarget(session, expected, undefined)),
        },
      });
    }
  };
  const disabled = state.saving || pending || changed || unavailable;
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      initialFocus={`${id}-amount`}
      unsaved={dirty && !pending}
      title={`Target for ${category.label}`}
      description="Saving a target leaves your assigned money where it is."
    >
      <form
        className="mon-form mon-target-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          setSubmitted(true);
          if (!draft.next) {
            document.getElementById(`${id}-${draft.field}`)?.focus();
            return;
          }
          void save(draft.next);
        }}
      >
        <div className="mon-field">
          <label htmlFor={`${id}-amount`}>Target amount ({currency})</label>
          <Input
            {...field("amount")}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <fieldset className="mon-segmented" disabled={pending}>
          <legend className="sr-only">Target schedule</legend>
          {schedules.map(([value, title]) => (
            <label key={value}>
              <input
                type="radio"
                name={`${id}-schedule`}
                value={value}
                checked={schedule === value}
                onChange={() => setSchedule(value)}
              />
              <span>{title}</span>
            </label>
          ))}
        </fieldset>
        <p className="mon-hint">
          {schedule === "P1M"
            ? "Set this much aside each month, even if money carries over."
            : schedule === "P1Y"
              ? "Build up to this amount over 12 months. Unspent money counts towards next year."
              : "Spread what you still need across the months up to and including the target date."}
        </p>
        <div className="mon-two-fields">
          <label htmlFor={`${id}-start`}>
            Starting month
            <Input
              {...field("start")}
              type="month"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          {schedule === "once" && (
            <label htmlFor={`${id}-end`}>
              Target date
              <Input
                {...field("end")}
                type={target?.end?.length === 7 ? "month" : "date"}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          )}
        </div>
        {submitted && draft.error && (
          <p role="alert" id={`${id}-error`}>
            {draft.error}
          </p>
        )}
        {unavailable ? (
          <div role="alert">
            Can't read the budget. Your changes are still here.{" "}
            <Button
              type="button"
              variant="outline"
              disabled={pending || state.saving}
              onClick={async () => {
                await state.refresh();
                document.getElementById(`${id}-amount`)?.focus();
              }}
            >
              Retry targets
            </Button>
          </div>
        ) : changed ? (
          <div role="alert">
            {latest
              ? `The saved target changed to ${label(latest)}.`
              : "The saved target was removed."}{" "}
            <Button type="button" variant="outline" onClick={() => setExpected(latest)}>
              Use my changes
            </Button>
          </div>
        ) : (
          <p className="mon-target-preview" role="status">
            {progress?.text}
          </p>
        )}
        {message && <p role="alert">{message}</p>}
        <FormActions>
          <Button type="submit" disabled={disabled}>
            {pending ? "Saving…" : "Save target"}
          </Button>
          {expected && !dirty && (
            <Button
              type="button"
              variant="ghost"
              disabled={disabled}
              onClick={() => void save(undefined)}
            >
              Remove target
            </Button>
          )}
        </FormActions>
      </form>
    </Modal>
  );
}
