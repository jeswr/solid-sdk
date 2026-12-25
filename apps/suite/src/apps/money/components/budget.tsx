// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, EmptyState, ErrorState, IconButton, Input } from "@jeswr/suite-ui";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  PiggyBank,
  Plus,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type Allocation,
  money as amountOf,
  type CurrencyBudget,
  type Envelope as EnvelopeRow,
  formatMoney,
  parseMoney,
} from "../lib/budget";
import { isOpen } from "../lib/data/accounts";
import {
  budgetMonthBounds,
  budgetView,
  incomeCategoryIds,
  saveBudgetAssignments,
  withAssignments,
} from "../lib/data/budget";
import { budgetTotals, lastDayOf, usualSpending } from "../lib/data/figures";
import { reportCurrencies, reportRows } from "../lib/data/reports";
import { type Category, type CategoryNode, categoryTree } from "../lib/model";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { useAddTransaction } from "./add-transaction";
import { progressFor, TargetControl, TargetDialog, type TargetEdit } from "./budget-target";
import { CategoryIcon, categoryLook } from "./category-look";
import { monthTitle } from "./format";
import { Amount, amountText, typedAmount } from "./money-forms";
import { focusMoneyHeading, IncompleteNotice, WithheldBalance } from "./money-states";
import { MoveMoney } from "./move-money";
import { useNewCategories } from "./new-categories";

const validMonth = (value: string) => /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
function adjacent(month: string, offset: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}
const decimal = (currency: string, minor: number) => formatMoney(amountOf(currency, minor));
const assignedId = (currency: string, category: Category) =>
  `mon-assigned-${currency}-${encodeURIComponent(category.id)}`;

function useBudget(month: string) {
  const state = useMoney();
  return useMemo(() => {
    try {
      if (state.budgetProblem && !state.budgets.length) throw state.budgetProblem;
      return {
        data: budgetView(
          state.budgets,
          state.transactions,
          state.categories,
          month,
          [...new Set(state.accounts.map((account) => account.currency))],
          state.today.slice(0, 7),
        ),
        problem: undefined,
      };
    } catch (problem) {
      return { data: undefined, problem };
    }
  }, [
    state.budgets,
    state.transactions,
    state.categories,
    state.accounts,
    state.budgetProblem,
    state.today,
    month,
  ]);
}

function AssignmentInput({
  category,
  currency,
  month,
  assigned,
}: {
  category: Category;
  currency: string;
  month: string;
  assigned: number;
}) {
  const state = useMoney();
  const id = assignedId(currency, category);
  const [draft, setDraft] = useState(decimal(currency, assigned));
  const [error, setError] = useState("");
  const focused = useRef(false);
  const editGeneration = useRef(0);
  const before = useRef<readonly Allocation[]>([]);
  useEffect(() => {
    if (!focused.current) setDraft(decimal(currency, assigned));
  }, [assigned, currency]);
  const save = () => {
    focused.current = false;
    let amount: Allocation["amount"];
    try {
      const read = typedAmount(currency, draft.trim() || "0", {
        known: decimal(currency, assigned),
        anySign: true,
      });
      if (read.message !== undefined) return setError(read.message);
      amount = parseMoney(currency, read.value);
    } catch {
      setError(`Enter an exact amount in ${currency}.`);
      return;
    }
    setError("");
    if (amount.minor === (before.current[0]?.amount.minor ?? 0)) {
      setDraft(decimal(currency, assigned));
      return;
    }
    const changes = [{ categoryId: category.id, amount }];
    const expected = before.current;
    const attempt = ++editGeneration.current;
    void state
      .mutate(
        () => saveBudgetAssignments(state.session, month, changes, expected),
        (snapshot) => ({
          ...snapshot,
          budgets: withAssignments(snapshot.budgets, month, changes),
        }),
      )
      .then((success) => {
        if (!success && attempt === editGeneration.current)
          setError("Couldn't save this assignment. Review the refreshed amount and try again.");
      });
  };
  return (
    <div className="mon-budget-input">
      <Input
        id={id}
        aria-label={`Assigned to ${category.label} (${currency})`}
        inputMode="decimal"
        value={draft}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onFocus={() => {
          ++editGeneration.current;
          focused.current = true;
          before.current =
            state.budgets
              .find((file) => file.month === month)
              ?.assignments.filter(
                (row) => row.categoryId === category.id && row.amount.currency === currency,
              ) ?? [];
        }}
        onChange={(event) => {
          ++editGeneration.current;
          setDraft(event.target.value);
          setError("");
        }}
        onBlur={() => {
          if (focused.current) save();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            focused.current = false;
            setError("");
            setDraft(decimal(currency, assigned));
            event.currentTarget.blur();
          }
        }}
      />
      {error && (
        <span id={`${id}-error`} className="mon-rules-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

type Row = { readonly category: Category; readonly children: number };
const flatten = (node: CategoryNode): Row[] => [
  { category: node, children: node.children.length },
  ...node.children.flatMap(flatten),
];
interface Group<T extends Row = Row> {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly T[];
}
type BudgetRow = Row & {
  envelope: EnvelopeRow | undefined;
  target: TargetEdit["target"];
};

/** One jump per category, even if it is over budget and also short of its target. */
function BudgetReview({
  groups,
  currency,
  month,
}: {
  groups: readonly Group<BudgetRow>[];
  currency: string;
  month: string;
}) {
  const say = (minor: number) => amountText(decimal(currency, minor), currency);
  const entries = groups.flatMap(({ rows }) =>
    rows.flatMap(({ category, envelope, target }) => {
      const available = envelope?.available ?? 0;
      const needed = target && progressFor(target, month, envelope, 0).needed;
      const notes = [
        ...(available < 0 ? [`${say(-available)} over`] : []),
        ...(needed ? [`${say(needed)} to target`] : []),
      ];
      return notes.length ? [{ category, notes }] : [];
    }),
  );
  if (!entries.length) return null;
  return (
    <details className="mon-budget-review">
      <summary>
        {entries.length === 1 ? "Review 1 category" : `Review ${entries.length} categories`}
      </summary>
      <ul>
        {entries.map(({ category, notes }) => {
          const id = assignedId(currency, category);
          return (
            <li key={category.id}>
              <button
                type="button"
                aria-label={`Review ${category.label} (${currency})`}
                aria-describedby={`${id}-review`}
                onClick={() => {
                  const field = document.getElementById(id);
                  field?.focus({ preventScroll: true });
                  field?.scrollIntoView({ block: "center" });
                }}
              >
                <span>{category.label}</span>
                <span id={`${id}-review`}>{notes.join(" · ")}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** One category: what is left in it, how far it has got, and its amount, edited in place. */
function Envelope({
  category,
  row,
  currency,
  month,
  withheld,
  linked,
  onCover,
  children,
}: {
  category: Category;
  row: EnvelopeRow | undefined;
  currency: string;
  month: string;
  withheld: boolean;
  linked: boolean;
  children?: ReactNode;
  /** Offered while the category is over: money from another can put it right. */
  onCover?: ((categoryId: string) => void) | undefined;
}) {
  const { categories } = useMoney();
  const look = categoryLook(category.id, categories);
  const assigned = row?.assigned ?? 0;
  const available = row?.available ?? 0;
  const spent = -(row?.activity ?? 0);
  const planned = available + spent;
  const carried = planned - assigned;
  const over = !withheld && available < 0;
  const share = planned > 0 ? Math.min(1, Math.max(0, spent) / planned) : spent > 0 ? 1 : 0;
  const say = (minor: number) => amountText(decimal(currency, minor), currency);
  return (
    <li className="mon-envelope" data-over={over || undefined} style={look.style}>
      <CategoryIcon look={look} />
      <div>
        <div className="mon-spend-line">
          {linked ? (
            <Link
              href={`/money/transactions?period=${month}&category=${encodeURIComponent(category.id)}`}
            >
              {category.label}
            </Link>
          ) : (
            <span>{category.label}</span>
          )}
          <span className="mon-envelope-left">
            {withheld ? (
              <WithheldBalance />
            ) : over ? (
              <>
                <TriangleAlert size={14} aria-hidden="true" /> {say(-available)} over
              </>
            ) : planned === 0 && spent === 0 ? (
              <span className="mon-hint">No budget</span>
            ) : (
              `${say(available)} left`
            )}
          </span>
        </div>
        <div className="mon-bar-track" aria-hidden="true">
          <span style={{ width: withheld ? 0 : `${share * 100}%` }} />
        </div>
        <div className="mon-envelope-foot">
          <span>{say(spent)} of</span>
          <AssignmentInput
            category={category}
            currency={currency}
            month={month}
            key={month}
            assigned={assigned}
          />
          {!withheld && carried !== 0 && (
            <span>
              {carried > 0
                ? `+ ${say(carried)} carried over`
                : `less ${say(-carried)} overspent before`}
            </span>
          )}
          {over && onCover && (
            <Button
              variant="outline"
              size="sm"
              className="mon-cover"
              aria-label={`Cover ${category.label}`}
              onClick={() => onCover(category.id)}
            >
              Cover it
            </Button>
          )}
          {children}
        </div>
      </div>
    </li>
  );
}

function BudgetGroup({
  group,
  budget,
  month,
  withheld,
  onCover,
  onTarget,
}: {
  group: Group<BudgetRow>;
  budget: CurrencyBudget;
  month: string;
  withheld: boolean;
  onCover?: ((categoryId: string) => void) | undefined;
  onTarget?: ((edit: TargetEdit) => void) | undefined;
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const { rows } = group;
  // A category whose budget sits in the ones under it only takes a line once it is used itself.
  const quiet = rows.filter(
    ({ category, children, envelope, target }) =>
      children > 0 &&
      !target &&
      !opened.has(category.id) &&
      !envelope?.assigned &&
      !envelope?.activity &&
      !envelope?.available,
  );
  return (
    <section
      className="mon-panel mon-budget-group"
      aria-label={`${group.label} · ${budget.currency}`}
    >
      <h3>{group.label}</h3>
      <ul>
        {rows
          .filter((row) => !quiet.includes(row))
          .map(({ category, envelope, target }) => (
            <Envelope
              key={category.id}
              category={category}
              row={envelope}
              currency={budget.currency}
              month={month}
              withheld={withheld}
              linked={group.id !== "removed"}
              onCover={group.id === "removed" ? undefined : onCover}
            >
              {group.id !== "removed" && onTarget && (
                <TargetControl
                  edit={{ category, month, currency: budget.currency, target }}
                  row={envelope}
                  ready={budget.availableToBudget}
                  onEdit={onTarget}
                />
              )}
            </Envelope>
          ))}
      </ul>
      {quiet.map(({ category }) => (
        <Button
          key={category.id}
          variant="ghost"
          size="sm"
          onClick={() => setOpened(new Set([...opened, category.id]))}
        >
          <Plus size={14} aria-hidden="true" />
          Set an amount for {category.label} as a whole
        </Button>
      ))}
    </section>
  );
}

/** How much of the month's plan is left, in words and as a bar. */
function Progress({ budget }: { budget: CurrencyBudget }) {
  const { planned, spent, left } = budgetTotals(budget);
  const say = ({ minor }: { minor: number }) =>
    amountText(decimal(budget.currency, Math.abs(minor)), budget.currency);
  const share = planned.minor > 0 ? Math.min(1, Math.max(0, spent.minor) / planned.minor) : 1;
  return (
    <div className="mon-progress" data-over={left.minor < 0 || undefined}>
      <p>
        <strong>
          {say(left)} {left.minor < 0 ? "over" : "left"}
        </strong>{" "}
        <span className="mon-hint">of {say(planned)} budgeted</span>
      </p>
      <div className="mon-bar-track" aria-hidden="true">
        <span style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

export function BudgetScreen() {
  const state = useMoney();
  const { addStarter } = useNewCategories();
  const add = useAddTransaction();
  // Amounts available to spend are balance-like: withhold them, as balances are, while partial.
  const withheld = useIncompleteFigures().budgets;
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("m");
  const bounds = budgetMonthBounds(state.budgets, state.transactions, state.today.slice(0, 7));
  const accepted =
    selected && validMonth(selected) && selected >= bounds.min && selected <= bounds.max;
  const month = accepted ? selected : state.today.slice(0, 7);
  const { data, problem } = useBudget(month);
  const title = monthTitle(month);
  const incomeIds = incomeCategoryIds(state.categories);
  const roots = categoryTree(state.categories).filter((node) => !incomeIds.has(node.id));
  const assigned = state.budgets.find((file) => file.month === month)?.assignments ?? [];
  const previous =
    month === "0001-01"
      ? []
      : (state.budgets.find((file) => file.month === adjacent(month, -1))?.assignments ?? []);
  const empty = !assigned.some((row) => row.amount.minor !== 0);
  const firstIncome =
    !withheld && !state.budgets.length && !state.transactions.length && state.accounts.some(isOpen);
  const usual = useMemo(() => {
    try {
      return reportCurrencies(state.accounts, state.transactions).flatMap((currency) =>
        usualSpending(
          reportRows(state.transactions, state.categories, currency),
          state.categories,
          currency,
          month,
        ).map(({ categoryId, amount }) => ({
          categoryId,
          amount: amountOf(currency, amount.minor),
        })),
      );
    } catch {
      return [];
    }
  }, [state.accounts, state.transactions, state.categories, month]);
  const [moving, setMoving] = useState<{ currency: string; to?: string }>();
  const [editing, setEditing] = useState<TargetEdit>();
  const targetsProblem = state.problems?.some(({ kind }) => kind === "targets");
  const movingIn = data?.current.currencies.find((row) => row.currency === moving?.currency);
  /** Fills a month that has no amounts yet. */
  const fill = (rows: readonly Allocation[]) => {
    void state.mutate(
      () => saveBudgetAssignments(state.session, month, rows, assigned, true),
      (snapshot) => ({
        ...snapshot,
        budgets: withAssignments(snapshot.budgets, month, rows),
      }),
    );
  };
  return (
    <>
      <header className="mon-heading">
        <h1>Budget</h1>
        <nav className="mon-budget-month" aria-label="Budget month">
          <IconButton
            label="Previous month"
            variant="outline"
            disabled={month <= bounds.min}
            onClick={() => router.push(`/money/budget?m=${adjacent(month, -1)}`)}
          >
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          <p role="status">{title}</p>
          <IconButton
            label="Next month"
            variant="outline"
            disabled={month >= bounds.max}
            onClick={() => router.push(`/money/budget?m=${adjacent(month, 1)}`)}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
          <Button variant="ghost" asChild>
            <Link href={`/money/budget?m=${state.today.slice(0, 7)}`}>This month</Link>
          </Button>
        </nav>
      </header>
      <IncompleteNotice figures="budgets" />
      {targetsProblem && (
        <p className="mon-rules-warning" role="status">
          Couldn't read your targets. Your assignments are unchanged.{" "}
          <Button size="sm" variant="outline" onClick={() => void state.refresh()}>
            Retry targets
          </Button>
        </p>
      )}
      {selected && !accepted && (
        <p role="status" className="mon-hint">
          That month is invalid or outside the allowed range. Showing this month.
        </p>
      )}
      {problem || !data ? (
        <section className="mon-panel">
          <h2>Couldn't calculate your budget</h2>
          <p>
            {state.budgetProblem
              ? "We couldn't read your saved budget. Try again to refresh it."
              : "Check for unsupported currencies or amounts with extra decimal places, then retry."}
          </p>
          <ErrorState
            error="unreachable"
            actions={{
              retry: async () => {
                await state.refresh();
                focusMoneyHeading();
              },
            }}
          />
        </section>
      ) : (
        <>
          {empty && (!roots.length || !data.current.currencies.length) && (
            <section className="mon-panel">
              <EmptyState
                title="Set your first amounts"
                icon={<PiggyBank aria-hidden="true" />}
                body={
                  roots.length
                    ? "Add an account to choose the currency for your budget."
                    : "Create categories to plan how your money will be spent."
                }
                primaryAction={
                  <Button asChild>
                    <Link href={roots.length ? "/money/accounts" : "/money/categories"}>
                      {roots.length ? "Add an account" : "Add categories"}
                    </Link>
                  </Button>
                }
              />
              {!withheld && !state.categories.length && state.accounts.some(isOpen) && (
                <div className="mon-starter">
                  <p className="mon-hint">
                    Or start with bills, groceries, transport and more. You can change the list
                    later.
                  </p>
                  <Button
                    variant="outline"
                    disabled={state.saving}
                    onClick={async () => {
                      if (await addStarter()) focusMoneyHeading();
                    }}
                  >
                    Add common categories
                  </Button>
                </div>
              )}
            </section>
          )}
          {empty && roots.length > 0 && data.current.currencies.length > 0 && (
            <section className="mon-panel mon-budget-empty">
              <h2>
                {state.budgets.length ? `No amounts set for ${title}` : "Set your first amounts"}
              </h2>
              <p className="mon-hint">
                {firstIncome
                  ? "Opening balances don't count as income. Add your income once, by hand or from a statement."
                  : "Decide how much each category gets this month. You can change any amount later."}
              </p>
              <div className="mon-actions">
                {firstIncome && (
                  <>
                    <Button disabled={state.saving} onClick={() => add({ kind: "in" })}>
                      Record income
                    </Button>
                    <Button variant="outline" asChild>
                      <Link href="/money/import">Import a statement</Link>
                    </Button>
                  </>
                )}
                {previous.length > 0 && (
                  <Button disabled={state.saving} onClick={() => fill(previous)}>
                    Use last month's amounts
                  </Button>
                )}
                {usual.length > 0 && (
                  <Button
                    variant={previous.length ? "outline" : "default"}
                    disabled={state.saving}
                    onClick={() => fill(usual)}
                  >
                    Start from your usual spending
                  </Button>
                )}
                {!previous.length && !usual.length && (
                  <Button
                    variant={firstIncome ? "ghost" : "default"}
                    onClick={() =>
                      document.querySelector<HTMLInputElement>(".mon-budget-input input")?.focus()
                    }
                  >
                    Set an amount
                  </Button>
                )}
              </div>
            </section>
          )}
          {data.uncategorised > 0 && (
            <p className="mon-rules-warning" role="status">
              {data.uncategorised === 1
                ? "1 payment has no category, so it isn't counted here."
                : `${data.uncategorised} payments have no category, so they aren't counted here.`}{" "}
              <Link
                href={`/money/transactions?category=unassigned&direction=out&period=custom&from=${data.budgeted}-01&to=${lastDayOf(month)}`}
              >
                Choose categories
              </Link>
            </p>
          )}
          {data.current.currencies.map((budget) => {
            const retained = budget.envelopes.filter(
              (row) =>
                incomeIds.has(row.categoryId) ||
                // One that is gone is listed only while there is still money to see under it.
                ((row.assigned || row.activity || row.rollover || row.available) &&
                  !state.categories.some((category) => category.id === row.categoryId)),
            );
            const single = roots.filter((root) => !root.children.length);
            const layout: Group[] = [
              ...roots
                .filter((root) => root.children.length)
                .map((root) => ({ id: root.id, label: root.label, rows: flatten(root) })),
              ...(single.length
                ? [
                    {
                      id: "single",
                      label: single.length === roots.length ? "Categories" : "Everything else",
                      rows: single.flatMap(flatten),
                    },
                  ]
                : []),
              ...(retained.length
                ? [
                    {
                      id: "removed",
                      label: "Other and removed categories",
                      rows: retained.map((row, index) => ({
                        category: state.categories.find(
                          (category) => category.id === row.categoryId,
                        ) ?? { id: row.categoryId, label: `Removed category ${index + 1}` },
                        children: 0,
                      })),
                    },
                  ]
                : []),
            ];
            const envelopes = new Map(budget.envelopes.map((row) => [row.categoryId, row]));
            const targets = new Map(
              (targetsProblem ? [] : (state.targets ?? []))
                .filter((item) => item.amount.currency === budget.currency)
                .map((item) => [item.categoryId, item]),
            );
            const groups = layout.map((group) => ({
              ...group,
              rows: group.rows.map((row) => ({
                ...row,
                envelope: envelopes.get(row.category.id),
                target: targets.get(row.category.id),
              })),
            }));
            return (
              <section
                className="mon-budget-currency"
                key={budget.currency}
                aria-label={`Budget in ${budget.currency}`}
              >
                <div className="mon-panel mon-budget-ready">
                  <div aria-live="polite">
                    <h2>
                      Ready to assign
                      {data.current.currencies.length > 1 ? ` in ${budget.currency}` : ""}
                    </h2>
                    <p className="mon-big">
                      {withheld ? (
                        <WithheldBalance />
                      ) : (
                        <Amount
                          amount={decimal(budget.currency, budget.availableToBudget)}
                          currency={budget.currency}
                        />
                      )}
                    </p>
                    {!withheld && budget.availableToBudget < 0 ? (
                      <p className="mon-warning">
                        <TriangleAlert size={16} aria-hidden="true" />
                        Over-assigned: you've planned more than has come in. Lower some amounts.
                      </p>
                    ) : (
                      <p className="mon-hint">
                        Money that has come in and isn't set aside for a category yet.
                      </p>
                    )}
                  </div>
                  {!withheld && !empty && (
                    <div className="mon-budget-plan">
                      <Progress budget={budget} />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setMoving({ currency: budget.currency })}
                      >
                        <ArrowLeftRight size={16} aria-hidden="true" />
                        Move money
                      </Button>
                    </div>
                  )}
                  {!withheld && (
                    <BudgetReview
                      key={month}
                      groups={groups}
                      month={month}
                      currency={budget.currency}
                    />
                  )}
                </div>
                <div className="mon-budget-groups">
                  {groups.map((group) => (
                    <BudgetGroup
                      key={group.id}
                      group={group}
                      budget={budget}
                      month={month}
                      withheld={withheld}
                      onTarget={withheld || targetsProblem ? undefined : setEditing}
                      onCover={
                        empty ? undefined : (to) => setMoving({ currency: budget.currency, to })
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}
          <p className="mon-hint">
            Tap an amount to change it. What you don't spend, or overspend, carries into the next
            month.
          </p>
        </>
      )}
      {editing && (
        <TargetDialog
          edit={editing}
          budget={data?.current.currencies.find((row) => row.currency === editing.currency)}
          onClose={() => setEditing(undefined)}
        />
      )}
      {movingIn && (
        <MoveMoney
          budget={movingIn}
          month={month}
          to={moving?.to}
          categories={roots.flatMap(flatten).map((row) => row.category)}
          onClose={() => setMoving(undefined)}
        />
      )}
    </>
  );
}

/** The month's budget in one line and a bar, inside the overview's spending card. */
export function BudgetSummary({ currency }: { currency: string }) {
  const state = useMoney();
  const withheld = useIncompleteFigures().budgets;
  const { data, problem } = useBudget(state.today.slice(0, 7));
  const budget = data?.current.currencies.find((row) => row.currency === currency);
  const started = budget && budgetTotals(budget).started;
  const over = budget?.envelopes.filter((row) => row.available < 0).length ?? 0;
  return (
    <section className="mon-budget-summary" aria-label="Budget this month">
      <div className="mon-panel-heading">
        <h3>Budget</h3>
        <Link className="mon-more-link" href="/money/budget">
          {started || problem ? "Open budget" : "Set a budget"}
        </Link>
      </div>
      <IncompleteNotice figures="budgets" />
      {problem || !data ? (
        <p>
          Budget unavailable.{" "}
          <Button
            variant="ghost"
            onClick={async () => {
              await state.refresh();
              focusMoneyHeading();
            }}
          >
            Retry
          </Button>
        </p>
      ) : withheld ? (
        <WithheldBalance />
      ) : (
        <>
          {budget && started ? (
            <Progress budget={budget} />
          ) : (
            <p className="mon-hint">
              Set an amount for each category to see what is left to spend.
            </p>
          )}
          {budget && budget.availableToBudget < 0 ? (
            <p className="mon-warning">
              <TriangleAlert size={16} aria-hidden="true" />
              Over-assigned: you've planned{" "}
              {amountText(decimal(currency, -budget.availableToBudget), currency)} more than has
              come in.
            </p>
          ) : (
            started &&
            over > 0 && (
              <p className="mon-hint">
                {over === 1 ? "1 category is" : `${over} categories are`} over budget.
              </p>
            )
          )}
        </>
      )}
    </section>
  );
}
