// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { compareAmounts, type Transaction, type TransactionPart } from "@jeswr/solid-money";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { resolveCategory } from "../lib/data/categories";
import { storedMoney } from "../lib/data/reports";
import { filedAsWhole, leftToAssign } from "../lib/data/splits";
import { formatMoney } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { amountText, CategorySelect, typedAmount, type useCategoryDrafts } from "./money-forms";

/** One part as it is being typed. */
export interface SplitLine {
  readonly key: string;
  readonly category: string;
  /** What was typed. Left out while the line fills itself with what is left. */
  readonly amount?: string | undefined;
  /** What the form filled in itself, which is not in doubt however it looks. */
  readonly known?: string | undefined;
}
const plain = (currency: string, amount: string) => formatMoney(storedMoney(currency, amount));
const unsigned = (amount: string) => amount.replace("-", "");

/** The lines a payment opens with, or nothing when it isn't split. Only a sound split fills itself. */
export function linesOf(row: Transaction | undefined): SplitLine[] | undefined {
  const parts = row?.parts ?? row?.brokenParts;
  if (!row || !parts) return undefined;
  const lines = parts.map(({ amount, category }, index): SplitLine => {
    const known = unsigned(amount);
    const fills = row.parts && index === parts.length - 1;
    return {
      key: `stored-${index}`,
      category: category ?? "",
      ...(fills ? {} : { amount: known, known }),
    };
  });
  // One that lost its other parts still needs somewhere to put them.
  while (lines.length < 2) lines.push({ key: crypto.randomUUID(), category: "", amount: "" });
  return lines;
}
/** Two lines to start with: what the payment was filed under, and the rest. */
export const newLines = (category: string): SplitLine[] => [
  { key: crypto.randomUUID(), category, amount: "" },
  { key: crypto.randomUUID(), category: "" },
];

export interface SplitReading {
  /** The amount each line shows. */
  readonly shown: readonly string[];
  /** What is still to be put in a category; negative when the parts come to too much. */
  readonly left?: string | undefined;
  /** The parts, once they add up and each has a category. */
  readonly parts?: TransactionPart[] | undefined;
  /** What has to be put right first, and on which line. */
  readonly problem?:
    | {
        readonly message: string;
        readonly line?: number | undefined;
        /** Set when it is the category of that line, and not its amount. */
        readonly field?: "category" | undefined;
      }
    | undefined;
}
/** Reads the lines against the payment's amount, which is positive, or not known yet. */
export function readSplit(
  lines: readonly SplitLine[],
  total: string | undefined,
  currency: string,
): SplitReading {
  const read = lines.map(({ amount, known }) =>
    amount === undefined
      ? undefined
      : amount.trim()
        ? typedAmount(currency, amount, { known })
        : { message: "Enter an amount for each part" },
  );
  const typed = read.flatMap((line) => line?.value ?? []);
  const rest = total === undefined ? undefined : leftToAssign(total, typed);
  const filled = rest && compareAmounts(rest, "0") > 0 ? plain(currency, rest) : "";
  const shown = lines.map(({ amount }) => amount ?? filled);
  if (total === undefined || rest === undefined)
    return { shown, problem: { message: "Enter the amount of the whole payment first" } };
  const values = read.map((line) => (line ? line.value : filled || undefined));
  const over = compareAmounts(rest, "0") < 0;
  const left = over
    ? rest
    : leftToAssign(
        total,
        values.flatMap((value, line) => (value && lines[line]?.category ? value : [])),
      );
  const wrong = read.findIndex((line) => line?.message !== undefined);
  const problem = (): SplitReading["problem"] => {
    if (over) return { message: `The parts are ${amountText(unsigned(rest), currency)} too much` };
    if (wrong >= 0) return { message: read[wrong]?.message as string, line: wrong };
    const empty = values.indexOf(undefined);
    if (empty >= 0)
      return { message: "Nothing is left for the last part. Remove it, or change the others." };
    const unfiled = lines.findIndex((line) => !line.category);
    if (unfiled >= 0)
      return { message: "Choose a category for each part", line: unfiled, field: "category" };
    if (compareAmounts(left, "0") > 0)
      return { message: `${amountText(plain(currency, left), currency)} is still left to assign` };
    return undefined;
  };
  const found = problem();
  return {
    shown,
    left,
    ...(found
      ? { problem: found }
      : {
          parts: lines.map(({ category }, line) => ({ amount: values[line] as string, category })),
        }),
  };
}

/** What each part is for and how much it is. The last one takes what is left. */
export function SplitEditor({
  id,
  drafts,
  saving,
  lines,
  onChange,
  onWhole,
  reading,
  total,
  currency,
  stored,
  touched,
  invalid,
}: {
  id: string;
  drafts: ReturnType<typeof useCategoryDrafts>;
  saving: boolean;
  lines: readonly SplitLine[];
  onChange: (lines: SplitLine[]) => void;
  /** Takes the split away: the whole payment is filed under this category, if any. */
  onWhole: (category: string) => void;
  reading: SplitReading;
  /** The whole payment, without a sign. */
  total: string | undefined;
  currency: string;
  /** The payment as it was opened. */
  stored?: Transaction | undefined;
  /** Whether the person changed the split; otherwise saving leaves it as it is stored. */
  touched: boolean;
  /** Whether saving was tried and refused. */
  invalid: boolean;
}) {
  const { categories } = useMoney();
  /** The line to go on from when the one with the focus is new or gone. */
  const next = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (next.current === undefined) return;
    document.getElementById(`${id}-part-${Math.min(next.current, lines.length - 1)}`)?.focus();
    next.current = undefined;
  }, [id, lines]);
  const { left, shown, problem } = reading;
  const change = (at: number, value: Partial<SplitLine>) =>
    onChange(lines.map((line, index) => (index === at ? { ...line, ...value } : line)));
  const last = lines.length - 1;
  const remove = (at: number) => {
    const rest = lines.filter((_, index) => index !== at);
    if (rest.length < 2) return onWhole(rest[0]?.category ?? "");
    next.current = at;
    onChange(rest);
  };
  const add = () => {
    next.current = lines.length;
    onChange([
      // What the last line had taken is its own from now on.
      ...lines.map((line, index) =>
        line.amount === undefined
          ? { ...line, amount: shown[index] as string, known: shown[index] }
          : line,
      ),
      { key: crypto.randomUUID(), category: "" },
    ]);
  };
  const label = (category: string | undefined) =>
    categories.find((row) => row.id === category)?.label ?? "Uncategorised";
  const whole = stored && filedAsWhole(stored);
  const over = left?.startsWith("-");
  const done = left !== undefined && compareAmounts(left, "0") === 0;
  return (
    <fieldset className="mon-parts" disabled={saving}>
      <legend>Split between categories</legend>
      {whole && !touched && (
        <div>
          <p className="mon-hint">
            Another app filed all of this under {label(whole)}, so that is where it counts.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              next.current = 0;
              onChange([...lines]);
            }}
          >
            Use these parts
          </Button>
        </div>
      )}
      {whole && touched && (
        <p className="mon-hint">These parts will replace {label(whole)} when you save.</p>
      )}
      {stored?.brokenParts && !whole && (
        <p className="mon-hint">
          The parts saved for this payment don&apos;t add up to it, so all of{" "}
          {amountText(unsigned(stored.amount), stored.currency)} counts as {label(stored.category)}.
          Put them right, or stop splitting it.
        </p>
      )}
      <ul>
        {lines.map((line, index) => (
          <li key={line.key}>
            <CategorySelect
              drafts={drafts}
              id={`${id}-part-${index}-category`}
              invalid={invalid && problem?.line === index && problem.field === "category"}
              label={`Category of part ${index + 1}`}
              none="Choose a category"
              value={line.category}
              onChange={(value) => change(index, { category: value ?? "" })}
            />
            <Input
              id={`${id}-part-${index}`}
              aria-label={`Amount of part ${index + 1}`}
              aria-describedby={`${id}-left`}
              aria-invalid={invalid && problem?.line === index && !problem.field}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={shown[index]}
              onChange={(event) => change(index, { amount: event.target.value, known: undefined })}
              onBlur={() => {
                // Cleared, the last line goes back to filling itself.
                if (index === last && line.amount === "") change(index, { amount: undefined });
              }}
            />
            <IconButton
              type="button"
              variant="ghost"
              label={`Remove part ${index + 1}`}
              disabled={drafts.editing}
              onClick={() => remove(index)}
            >
              <X size={16} aria-hidden="true" />
            </IconButton>
          </li>
        ))}
      </ul>
      <p
        role="status"
        id={`${id}-left`}
        className="mon-parts-left"
        data-state={over ? "over" : done ? "done" : "left"}
      >
        {left === undefined || total === undefined
          ? "Enter the amount of the whole payment to split it"
          : over
            ? `${amountText(plain(currency, unsigned(left)), currency)} too much`
            : done
              ? `All of ${amountText(plain(currency, total), currency)} is assigned`
              : `${amountText(plain(currency, left), currency)} left to assign`}
      </p>
      <div className="mon-parts-actions">
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus size={16} aria-hidden="true" />
          Add a part
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={drafts.editing}
          onClick={() =>
            // What it counts as already comes first; sound parts have no such category.
            onWhole(
              resolveCategory(stored?.brokenParts && stored.category, categories) ??
                resolveCategory(lines[0]?.category, categories) ??
                "",
            )
          }
        >
          Don&apos;t split
        </Button>
      </div>
    </fieldset>
  );
}
