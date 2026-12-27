// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { isTransactionWritable, type Transaction } from "@jeswr/solid-money";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { Check, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveCategory } from "../lib/data/categories";
import {
  byDay,
  isTransfer,
  merchants,
  noteOf,
  suggestCategory,
  titleOf,
  unnamedExpense,
} from "../lib/data/figures";
import { bulkCategorise, categorised } from "../lib/data/ledger";
import { storedMoney } from "../lib/data/reports";
import { filedAsWhole, inCategoryOnly, isSplit, partLabels } from "../lib/data/splits";
import { addMoney, formatMoney, type Money, money as zero } from "../lib/reports";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { useAlwaysFile } from "./always-file";
import { CategoryIcon, categoryLook, SPLIT_LOOK, TRANSFER_LOOK } from "./category-look";
import { dayHeading } from "./format";
import { Amount, amountText, Modal } from "./money-forms";
import { focusMoneyHeading, WithheldBalance } from "./money-states";
import { useNewCategories } from "./new-categories";
import { TransactionDialog } from "./transaction-dialog";

/** A record with links Money can't read is shown read-only: every edit of it is refused. */
export const readOnly = (row: Transaction) => !isTransactionWritable(row);
const READ_ONLY_LABEL = "Read-only: holds links Money can't read";

/** Files rows under a category at once, then saves. */
export function useCategorise() {
  const money = useMoney();
  return (ids: readonly string[], value?: string) =>
    money.mutate(
      () => bulkCategorise(money.session, ids, value),
      (snapshot) => ({
        ...snapshot,
        transactions: snapshot.transactions.map((row) =>
          ids.includes(row.id) ? categorised(row, value) : row,
        ),
      }),
    );
}

/** What came to or left the accounts on one day, when it is all one currency. */
function dayTotal(rows: readonly Transaction[]): Money | undefined {
  const own = rows.filter((row) => !isTransfer(row));
  const currency = own[0]?.currency;
  if (own.length < 2 || !currency || own.some((row) => row.currency !== currency)) return undefined;
  try {
    return own.reduce(
      (sum, row) => addMoney(sum, storedMoney(currency, row.amount)),
      zero(currency, 0),
    );
  } catch {
    return undefined;
  }
}

/** The category control of a row, or its own button when it has none, such as a transfer. */
function rowControl(row: Element | undefined | null) {
  const buttons = [...(row?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  return buttons.findLast((node) => node.matches("[data-category]")) ?? buttons[0];
}
/** Takes focus from a control that filing removed to the same place: filing is done many in a row. */
function placeAt(id: string, index: number) {
  const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")];
  return rowControl(rows.find((row) => row.dataset.row === id) ?? rows[index] ?? rows.at(-1));
}

type Row = Transaction & { readonly runningBalance?: string };

/** Transactions under the day they happened: tap one to edit it, or its category to change that. */
export function TransactionList({
  rows,
  showAccount = false,
  selected,
  onToggle,
  category: within,
  level = 3,
}: {
  /** Newest first. */
  rows: readonly Row[];
  /** Names the account on each row, and shows a transfer once. */
  showAccount?: boolean;
  /** Present while choosing several rows. */
  selected?: ReadonlySet<string> | undefined;
  onToggle?: (id: string) => void;
  /** The category that the list is of, so that a day adds up only the parts in it. */
  category?: string | undefined;
  level?: 2 | 3;
}) {
  const money = useMoney();
  const incomplete = useIncompleteFigures();
  const categorise = useCategorise();
  const alwaysFile = useAlwaysFile();
  const [edit, setEdit] = useState<Transaction>();
  const [picking, setPicking] = useState<Transaction>();
  /** Where the row last filed was, and whether focus still has to be put back there. */
  const filed = useRef({ id: "", index: 0, now: false });
  const place = () => placeAt(filed.current.id, filed.current.index);
  useEffect(() => {
    void rows;
    if (!filed.current.now) return;
    filed.current.now = false;
    if (document.activeElement !== document.body) return;
    const next = placeAt(filed.current.id, filed.current.index);
    if (next) next.focus();
    else focusMoneyHeading();
  }, [rows]);
  const known = useMemo(
    () => merchants(money.transactions, money.categories),
    [money.transactions, money.categories],
  );
  const Heading = `h${level}` as const;
  const accountName = (id: string | undefined) =>
    money.accounts.find((account) => account.id === id)?.label ?? "another account";
  const label = (id: string | undefined) =>
    money.categories.find((category) => category.id === id)?.label;
  const file = async (row: Transaction, value: string | undefined, name = label(value)) => {
    const title = titleOf(row);
    const index = rows.findIndex((other) => other.id === row.id);
    filed.current = { id: row.id, index, now: true };
    if (!(await categorise([row.id], value)) || !value || unnamedExpense(row)) return;
    // Others from the same place are offered together, never filed unasked.
    const others = money.transactions.filter(
      (other) =>
        other.id !== row.id &&
        !unnamedExpense(other) &&
        !isTransfer(other) &&
        !readOnly(other) &&
        !isSplit(other) &&
        !money.unnamedTransfers?.includes(other.id) &&
        !resolveCategory(other.category, money.categories) &&
        titleOf(other).toLowerCase() === title.toLowerCase(),
    );
    if (!others.length) alwaysFile(row, value);
    else
      toast(`${title} is under ${name}`, {
        action: {
          label: `File ${others.length} more`,
          onClick: () =>
            void categorise(
              others.map((other) => other.id),
              value,
            ).then((saved) => {
              if (saved) alwaysFile(row, value);
            }),
        },
      });
  };
  return (
    <>
      {byDay(rows).map(({ date, rows: day }) => {
        const total = dayTotal(inCategoryOnly(day, within, money.categories));
        return (
          <section key={date} className="mon-day" aria-label={dayHeading(date, money.today)}>
            <div className="mon-day-heading">
              <Heading>{dayHeading(date, money.today)}</Heading>
              {total && (
                <span>
                  <span className="sr-only">Total </span>
                  {amountText(formatMoney(total), total.currency)}
                </span>
              )}
            </div>
            <ul className="mon-tx-list">
              {day.map((row) => {
                const transfer = isTransfer(row);
                const unnamed = Boolean(money.unnamedTransfers?.includes(row.id));
                const locked = readOnly(row);
                const category = resolveCategory(row.category, money.categories);
                const split = isSplit(row);
                const parts = row.parts && partLabels(row.parts, money.categories);
                const whole = filedAsWhole(row);
                const filedUnder = whole && (label(whole) ?? "Uncategorised");
                const title = transfer
                  ? showAccount
                    ? `${accountName(row.debitAccount)} to ${accountName(row.creditAccount)}`
                    : row.account === row.debitAccount
                      ? `To ${accountName(row.creditAccount)}`
                      : `From ${accountName(row.debitAccount)}`
                  : titleOf(row);
                const guess =
                  !category && !split && !transfer && !unnamed && !locked
                    ? suggestCategory(row, known)
                    : undefined;
                const account = showAccount && !transfer ? accountName(row.account) : "";
                const meta = [
                  ...(row.parts ?? []).map(
                    (part) =>
                      `${label(part.category) ?? "Uncategorised"} ${amountText(part.amount.replace("-", ""), row.currency)}`,
                  ),
                  filedUnder
                    ? `Another app filed all of this under ${filedUnder}`
                    : row.brokenParts
                      ? "The parts don't add up. Open it to put them right"
                      : "",
                  noteOf(row),
                  locked ? READ_ONLY_LABEL : "",
                  unnamed ? "Which accounts? Open it to say" : "",
                ].filter(Boolean);
                return (
                  <li
                    key={row.id}
                    className="mon-tx"
                    data-row={row.id}
                    data-choosing={Boolean(selected)}
                  >
                    {selected && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${title}`}
                        checked={selected.has(row.id)}
                        onChange={() => onToggle?.(row.id)}
                      />
                    )}
                    <CategoryIcon
                      look={
                        transfer || unnamed
                          ? TRANSFER_LOOK
                          : split
                            ? SPLIT_LOOK
                            : categoryLook(category, money.categories)
                      }
                    />
                    <button
                      type="button"
                      className="mon-row-open"
                      disabled={locked}
                      onClick={() => setEdit(row)}
                    >
                      <span dir="auto" className="mon-tx-title">
                        {title}
                      </span>
                      {account && (
                        <span dir="auto" className="mon-tx-meta mon-tx-account">
                          {account}
                        </span>
                      )}
                      {meta.length > 0 && (
                        <span dir="auto" className="mon-tx-meta">
                          {meta.join(" · ")}
                        </span>
                      )}
                    </button>
                    <span className="mon-tx-category">
                      {transfer || unnamed ? (
                        <span className="mon-chip" data-still>
                          Transfer
                        </span>
                      ) : split ? (
                        <button
                          type="button"
                          className="mon-chip"
                          data-category
                          data-empty={(!parts && !filedUnder) || undefined}
                          disabled={locked}
                          aria-label={`Categories for ${title}: ${
                            parts
                              ? new Intl.ListFormat("en-GB").format(parts)
                              : filedUnder
                                ? `all of it under ${filedUnder}`
                                : "the parts don't add up"
                          }`}
                          onClick={() => setEdit(row)}
                        >
                          Split
                        </button>
                      ) : (
                        <>
                          {guess && (
                            <button
                              type="button"
                              className="mon-chip"
                              data-guess
                              style={categoryLook(guess, money.categories).style}
                              aria-label={`File ${title} under ${label(guess)}`}
                              onClick={() => void file(row, guess)}
                            >
                              <Plus size={14} aria-hidden="true" />
                              {label(guess)}
                            </button>
                          )}
                          <button
                            type="button"
                            className="mon-chip"
                            data-category
                            data-empty={!category || undefined}
                            disabled={locked}
                            aria-label={
                              !category && guess
                                ? `Other category for ${title}`
                                : `Category for ${title}: ${label(category) ?? "none"}`
                            }
                            onClick={() => setPicking(row)}
                          >
                            {label(category) ?? (guess ? "Other" : "Add category")}
                          </button>
                        </>
                      )}
                    </span>
                    <span className="mon-tx-amount">
                      {transfer && showAccount ? (
                        <Amount amount={row.amount.replace("-", "")} currency={row.currency} />
                      ) : (
                        <Amount amount={row.amount} currency={row.currency} signed />
                      )}
                      {row.runningBalance !== undefined && (
                        <span className="mon-card-balance">
                          <span className="sr-only">Balance </span>
                          {incomplete.balances ? (
                            <WithheldBalance />
                          ) : (
                            <Amount amount={row.runningBalance} currency={row.currency} />
                          )}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <TransactionDialog
        open={Boolean(edit)}
        transaction={edit}
        onOpenChange={(open) => {
          if (!open) setEdit(undefined);
        }}
      />
      <CategoryPicker
        open={Boolean(picking)}
        onOpenChange={(open) => {
          if (!open) setPicking(undefined);
        }}
        description={
          picking
            ? `${titleOf(picking)}, ${amountText(picking.amount.replace("-", ""), picking.currency)}`
            : ""
        }
        value={resolveCategory(picking?.category, money.categories)}
        onChoose={(value, name) => {
          if (picking) void file(picking, value, name);
          setPicking(undefined);
        }}
        returnFocus={place}
      />
    </>
  );
}

/** A sheet of every category, to choose one with a tap or make one that is missing. */
export function CategoryPicker({
  open,
  onOpenChange,
  description,
  value,
  onChoose,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  value?: string | undefined;
  /** `name` comes with a category that was just made. */
  onChoose: (value: string | undefined, name?: string) => void;
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  const { categories, saving } = useMoney();
  const { create, addStarter } = useNewCategories();
  const [query, setQuery] = useState("");
  const name = query.trim();
  /** The name itself, then names that start with it, then ones that hold it. */
  const rank = (label: string) => {
    const [text, sought] = [label.trim().toLowerCase(), name.toLowerCase()];
    return text === sought ? 0 : text.startsWith(sought) ? 1 : text.includes(sought) ? 2 : 3;
  };
  const found = categories
    .filter((category) => rank(category.label) < 3)
    .sort((a, b) => (name ? rank(a.label) - rank(b.label) : 0));
  const missing = name && !categories.some((row) => rank(row.label) === 0);
  const choose = (id: string) => {
    setQuery("");
    onChoose(id);
  };
  const add = async () => {
    const id = await create(name);
    if (!id) return;
    setQuery("");
    onChoose(id, name);
  };
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        setQuery("");
        onOpenChange(next);
      }}
      title="Choose a category"
      description={description}
      returnFocus={returnFocus}
    >
      <Input
        type="search"
        aria-label="Find a category"
        placeholder="Find or add a category"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !name) return;
          event.preventDefault();
          if (found[0]) choose(found[0].id);
          else if (!saving) void add();
        }}
      />
      <p className="sr-only" role="status">
        {name &&
          (found.length
            ? `${found.length === 1 ? "1 category" : `${found.length} categories`}. Enter chooses ${found[0]?.label}.`
            : `No category matches. Enter adds ${name}.`)}
      </p>
      <ul className="mon-picker" aria-label="Categories">
        {found.map((category, index) => (
          <li key={category.id}>
            <button
              type="button"
              data-enter={(name && index === 0) || undefined}
              aria-pressed={category.id === value}
              onClick={() => choose(category.id)}
            >
              <CategoryIcon look={categoryLook(category.id, categories)} small />
              <span>{category.label}</span>
              {category.id === value && <Check size={16} aria-hidden="true" />}
              {name && index === 0 && (
                <span className="mon-enter" aria-hidden="true">
                  Enter
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {missing && (
        <Button variant="outline" disabled={saving} onClick={() => void add()}>
          <Plus size={16} aria-hidden="true" />
          Add “{name}”
        </Button>
      )}
      {!categories.length && !name && (
        <>
          <p className="mon-hint">You have no categories yet. Type a name, or start from a list.</p>
          <Button variant="outline" disabled={saving} onClick={() => void addStarter()}>
            Add common categories
          </Button>
        </>
      )}
      {value && (
        <Button variant="ghost" onClick={() => onChoose(undefined)}>
          Remove category
        </Button>
      )}
    </Modal>
  );
}
