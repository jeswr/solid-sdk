// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Transaction } from "@jeswr/solid-money";
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  toast,
  useSelection,
} from "@jeswr/suite-ui";
import { DateTimeField } from "@jeswr/suite-ui/date-time";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ChartColumn,
  CheckCheck,
  Download,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useCreateIntent } from "@/shell/create-intent";
import {
  type AccountSummary,
  closeAccount,
  datedAfter,
  deleteAccount,
  isOpen,
  nameOf,
  renameAccount,
  reopenAccount,
  restoreAccount,
} from "../lib/data/accounts";
import { deleteTransactions, deletionItems, SOME_RESTORED } from "../lib/data/deletions";
import { csvFileName, transactionsCsv } from "../lib/data/download";
import {
  isTransfer,
  lastDayOf,
  monthlyTotals,
  shiftDays,
  shiftMonth,
  titleOf,
} from "../lib/data/figures";
import { type LedgerFilters, ledgerRows, matchesFilters, restoreRecords } from "../lib/data/ledger";
import { reportCurrencies, reportRows, storedMoney } from "../lib/data/reports";
import { inCategoryOnly, isSplit } from "../lib/data/splits";
import { addMoney, formatMoney, money as zero } from "../lib/reports";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { useAddTransaction } from "./add-transaction";
import { BankCheck } from "./bank-check";
import { categoryLook } from "./category-look";
import { MonthBars } from "./charts";
import { CloseAccountDialog } from "./close-account-dialog";
import { saveCsv } from "./download";
import { closedText, monthTitle } from "./format";
import { Amount, amountText, CategorySelect, FormActions, Modal, MoneySelect } from "./money-forms";
import {
  focusMoneyHeading,
  IncompleteNotice,
  SkippedNotice,
  WithheldBalance,
} from "./money-states";
import { readOnly, TransactionList, useCategorise } from "./transaction-list";
import { useUndoable } from "./undoable";

/** Rows shown at first, and with each "Show more". */
const PAGE = 100;
const ALWAYS = { start: "0001-01-01", end: "9999-12-31" };

/** The civil dates of a named period; a month is its own name. */
function periodDates(period: string, today: string, custom: { start: string; end: string }) {
  if (period === "custom") return custom;
  if (period === "90") return { start: shiftDays(today, -89), end: today };
  if (period === "year") return { start: `${today.slice(0, 4)}-01-01`, end: today };
  if (/^\d{4}-\d{2}$/.test(period)) return { start: `${period}-01`, end: lastDayOf(period) };
  return ALWAYS;
}

/** What went out and came in, for each currency shown; transfers are neither. */
function sums(rows: readonly Transaction[]) {
  const totals = new Map<string, { out: ReturnType<typeof zero>; in: ReturnType<typeof zero> }>();
  try {
    for (const row of rows) {
      if (isTransfer(row)) continue;
      const total = totals.get(row.currency) ?? {
        out: zero(row.currency, 0),
        in: zero(row.currency, 0),
      };
      const amount = storedMoney(row.currency, row.amount);
      const side = amount.minor < 0 ? "out" : "in";
      totals.set(row.currency, { ...total, [side]: addMoney(total[side], amount) });
    }
  } catch {
    // An amount that can't be added exactly leaves the totals out rather than wrong.
    return [];
  }
  return [...totals];
}

/**
 * Whether to show the list rather than its first-use empty. It stays up while a deletion of the
 * last rows is still being saved, so one that fails leaves the filters and the choice as they were.
 */
function useListed(count: number) {
  const { saving } = useMoney();
  const listed = useRef(false);
  listed.current = count > 0 || (saving && listed.current);
  return listed.current;
}

/**
 * The filters that are in the address, for a view that writes its own there. A link here with
 * other filters starts the view again, by its `view`; the view's own changes don't.
 */
function useFiltersInAddress() {
  const params = useSearchParams();
  const address = params.toString();
  const seen = useRef<{ address: string; own?: string; view: number }>({ address, view: 0 });
  if (seen.current.address !== address) {
    const { own, view } = seen.current;
    seen.current = { address, view: address === own ? view : view + 1 };
  }
  return {
    params,
    view: seen.current.view,
    onAddress: (own: string) => {
      seen.current.own = own;
    },
  };
}

/** Every transaction, across accounts; the address can carry the filters. */
export function TransactionsScreen() {
  const { params, view, onAddress } = useFiltersInAddress();
  const add = useAddTransaction();
  // The sheet belongs to the app, so it stays open when the request leaves the address.
  useCreateIntent({
    transaction: () => {
      add();
      return true;
    },
  });
  return <Transactions key={view} params={params} onAddress={onAddress} />;
}
/** The filters that an address can carry, so that Back, a reload and a bookmark keep the view. */
const FILTER_PARAMS = ["period", "from", "to", "category", "account", "direction", "q"];
function Transactions({
  params,
  onAddress,
}: {
  params: URLSearchParams;
  onAddress: (own: string) => void;
}) {
  const money = useMoney();
  const add = useAddTransaction();
  const listed = useListed(money.transactions.length);
  return (
    <>
      <header className="mon-heading">
        <h1>Transactions</h1>
        <div className="mon-actions">
          <Button variant="outline" asChild>
            <Link href="/money/import">
              <ArrowDownToLine size={16} aria-hidden="true" />
              Import statement
            </Link>
          </Button>
          <Button className="mon-head-add" onClick={() => add()}>
            <Plus size={16} aria-hidden="true" />
            Add transaction
          </Button>
        </div>
      </header>
      {listed ? (
        <LedgerView params={params} onAddress={onAddress} />
      ) : (
        <section className="mon-panel">
          <EmptyState
            title="No transactions yet"
            body="Import a statement, or add what you spend as you go."
            primaryAction={
              <Button variant="outline" asChild>
                <Link href="/money/import">Import a statement</Link>
              </Button>
            }
          />
        </section>
      )}
    </>
  );
}

export function LedgerScreen({ accountId }: { accountId: string }) {
  const money = useMoney();
  const incomplete = useIncompleteFigures();
  const add = useAddTransaction();
  const { params, view, onAddress } = useFiltersInAddress();
  const account = money.accounts.find((a) => a.id === accountId);
  const listed = useListed(money.transactions.filter((row) => row.account === accountId).length);
  const router = useRouter();
  const undoable = useUndoable();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [closing, setClosing] = useState(false);
  if (!account)
    return (
      <>
        <h1>
          {money.problems?.some((problem) => problem.url === accountId.split("#")[0])
            ? "Couldn't read this account"
            : "Account not found"}
        </h1>
        <section className="mon-panel">
          {money.problems?.some((problem) => problem.url === accountId.split("#")[0]) ? (
            <ErrorState error="unknown">
              <p>We couldn't read this account from your pod.</p>
              <Button
                onClick={async () => {
                  await money.refresh();
                  focusMoneyHeading();
                }}
              >
                Retry
              </Button>
            </ErrorState>
          ) : (
            <>
              <h2>Choose an account</h2>
              <EmptyState
                title="This account isn't here"
                body="Add an account or choose an existing account to see its transactions."
                primaryAction={
                  <Button asChild>
                    <Link href="/money/accounts">
                      {money.accounts.length ? "Choose an account" : "Add an account"}
                    </Link>
                  </Button>
                }
              />
            </>
          )}
        </section>
      </>
    );
  const used = money.transactions.filter((row) =>
    [row.account, row.debitAccount, row.creditAccount].includes(account.id),
  ).length;
  /** What came in after it closed, such as from a device that hadn't heard of that. */
  const late = account.closedOn ? datedAfter(account.id, money.transactions, account.closedOn) : 0;
  const remove = () =>
    undoable({
      // Another device may have been first; then Undo has nothing to bring back.
      message: (gone) =>
        gone ? `Deleted “${account.label}”` : `“${account.label}” was already deleted`,
      write: async () => {
        const gone = await deleteAccount(money.session, account.id);
        router.push("/money/accounts");
        return gone;
      },
      after: (rows) => rows,
      undo: (gone) => restoreAccount(money.session, gone),
      before: (rows) => rows,
    });
  /** Closes it on a day, or opens it again without one; either way with an Undo. */
  const setClosed = async (date: string | undefined, undo = true) => {
    const { closedOn } = account;
    const changed = ({ closed: _closed, closedOn: _on, ...row }: AccountSummary) =>
      date ? { ...row, closed: true as const, closedOn: date } : row;
    const { session, mutate, today } = money;
    const saved = await mutate(
      () =>
        date ? closeAccount(session, account.id, date, today) : reopenAccount(session, account.id),
      (snapshot) => ({
        ...snapshot,
        accounts: snapshot.accounts.map((row) => (row.id === account.id ? changed(row) : row)),
      }),
    );
    if (!saved || !undo) return saved;
    toast.success(`${date ? "Closed" : "Reopened"} “${account.label}”`, {
      duration: 8000,
      // One that had no date to go back to is closed again from its page.
      ...(date || closedOn
        ? {
            action: {
              label: "Undo",
              onClick: () => void setClosed(date ? undefined : closedOn, false),
            },
          }
        : {}),
    });
    return saved;
  };
  return (
    <>
      <header className="mon-heading">
        <div>
          <Link href="/money/accounts" className="mon-back">
            Accounts
          </Link>
          <div className="mon-account-title">
            <h1>{account.label}</h1>
            <IconButton
              variant="ghost"
              label="Rename account"
              onClick={() => {
                setName(account.label);
                setRenaming(true);
              }}
            >
              <Pencil size={16} aria-hidden="true" />
            </IconButton>
          </div>
          <p className="mon-subtitle">
            {account.closed ? `${closedText(account)} · Last balance` : "Current balance"}{" "}
            {incomplete.balances ? (
              <WithheldBalance />
            ) : (
              <Amount amount={account.currentBalance} currency={account.currency} />
            )}
          </p>
          {!incomplete.balances && !account.closed && <BankCheck account={account} />}
          {late > 0 && (
            <p className="mon-hint">
              {late === 1
                ? "1 transaction is dated after it closed. No current total counts it. Move it to another account, or reopen this one."
                : `${late.toLocaleString()} transactions are dated after it closed. No current total counts them. Move them to another account, or reopen this one.`}
            </p>
          )}
          <IncompleteNotice figures="balances" />
        </div>
        {account.closed ? (
          <div className="mon-actions">
            <Button
              variant="outline"
              disabled={money.saving}
              onClick={() => {
                focusMoneyHeading();
                void setClosed(undefined);
              }}
            >
              Reopen account
            </Button>
          </div>
        ) : (
          <div className="mon-actions">
            <Button variant="outline" asChild>
              <Link href={`/money/import?account=${encodeURIComponent(account.id)}`}>
                <ArrowDownToLine size={16} aria-hidden="true" />
                Import
              </Link>
            </Button>
            <Button variant="outline" onClick={() => add({ account, kind: "transfer" })}>
              <ArrowLeftRight size={16} aria-hidden="true" />
              Transfer
            </Button>
            <Button onClick={() => add({ account })}>
              <Plus size={16} aria-hidden="true" />
              Add transaction
            </Button>
          </div>
        )}
      </header>
      {listed ? (
        <LedgerView
          key={`${accountId} ${view}`}
          account={account}
          params={params}
          onAddress={onAddress}
        />
      ) : (
        <section className="mon-panel">
          <EmptyState
            title="No transactions yet"
            {...(account.closed
              ? { body: "Nothing was recorded in this account." }
              : {
                  body: "Add a transaction to start tracking money in and out of this account.",
                  primaryAction: <Button onClick={() => add({ account })}>Add transaction</Button>,
                })}
          />
        </section>
      )}
      <Modal
        open={renaming}
        onOpenChange={setRenaming}
        unsaved={name !== account.label}
        title="Rename account"
        description="Choose a name for this account."
      >
        <form
          className="mon-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim()) return;
            if (
              await money.mutate(
                () => renameAccount(money.session, account.id, name.trim()),
                (snapshot) => ({
                  ...snapshot,
                  accounts: snapshot.accounts.map((a) =>
                    a.id === account.id ? { ...a, label: name.trim() } : a,
                  ),
                }),
              )
            )
              setRenaming(false);
          }}
        >
          <label htmlFor="mon-account-name">
            Account name
            <Input
              id="mon-account-name"
              readOnly={money.saving}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </label>
          <FormActions>
            <Button type="submit" disabled={money.saving || !name.trim()}>
              Save name
            </Button>
          </FormActions>
        </form>
        <div className="mon-account-delete">
          {used > 0 ? (
            <>
              <p className="mon-hint">
                To delete this account, first move or delete its{" "}
                {used === 1 ? "1 transaction" : `${used.toLocaleString()} transactions`}.
                {!account.closed &&
                  " If you don't use it any more, close it instead: its history stays."}
              </p>
              {!account.closed && (
                <Button
                  variant="outline"
                  disabled={money.saving || incomplete.balances || name !== account.label}
                  onClick={() => {
                    setRenaming(false);
                    setClosing(true);
                  }}
                >
                  Close account
                </Button>
              )}
            </>
          ) : (
            <Button
              variant="ghost"
              disabled={money.saving || incomplete.balances || name !== account.label}
              onClick={() => void remove()}
            >
              <Trash2 size={16} aria-hidden="true" />
              Delete account
            </Button>
          )}
        </div>
      </Modal>
      <CloseAccountDialog
        account={account}
        open={closing}
        onOpenChange={setClosing}
        onClose={setClosed}
      />
    </>
  );
}

/** What a category cost in each month, or nothing when it can't be added up exactly. */
function categoryMonths(rows: readonly Transaction[], currency: string, today: string) {
  const skipped: string[] = [];
  try {
    const months = monthlyTotals(reportRows(rows, [], currency, false, skipped), currency, today);
    return { months, skipped: skipped.length };
  } catch {
    return undefined;
  }
}

/** The searchable, filterable list, for one account (with its balance after each row) or all. */
function LedgerView({
  account,
  params,
  onAddress,
}: {
  account?: AccountSummary;
  params: URLSearchParams;
  /** Told of an address before it is shown, so that it isn't taken for a new view. */
  onAddress: (own: string) => void;
}) {
  const money = useMoney();
  const categoriseRows = useCategorise();
  const today = money.today;
  const [period, setPeriod] = useState(params.get("period") ?? "all");
  const [custom, setCustom] = useState({
    start: params.get("from") ?? shiftDays(today, -89),
    end: params.get("to") ?? today,
  });
  const [category, setCategory] = useState(params.get("category") ?? undefined);
  const [owner, setOwner] = useState((!account && params.get("account")) || "all");
  const [sign, setSign] = useState(() => {
    const direction = params.get("direction");
    return direction === "in" || direction === "out" ? direction : "all";
  });
  const [query, setQuery] = useState(params.get("q")?.trim() ?? "");
  const [limit, setLimit] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [history, setHistory] = useState(false);
  const [historyChoice, setHistoryChoice] = useState("");
  const undoable = useUndoable();
  const incomplete = useIncompleteFigures();
  const selection = useSelection();
  const { start, end } = periodDates(period, today, custom);
  // A request to add something is still in the address; it is taken out before this is written.
  const waiting = params.has("create");
  const address = params.toString();
  useEffect(() => {
    if (waiting) return;
    const next = new URLSearchParams(address);
    const values: Record<string, string | undefined> = {
      period: period === "all" ? undefined : period,
      ...(period === "custom" ? { from: custom.start, to: custom.end } : {}),
      category,
      account: owner === "all" ? undefined : owner,
      direction: sign === "all" ? undefined : sign,
      q: query || undefined,
    };
    for (const name of FILTER_PARAMS) {
      const value = values[name];
      if (value === undefined) next.delete(name);
      else next.set(name, value);
    }
    const own = next.toString();
    if (own === new URLSearchParams(address).toString()) return;
    onAddress(own);
    window.history.replaceState(null, "", own ? `?${own}` : window.location.pathname);
  }, [waiting, address, period, custom, category, owner, sign, query, onAddress]);
  const filters: LedgerFilters = {
    category,
    query,
    sign: sign === "all" ? undefined : (sign as "in" | "out"),
    accountNames: new Map(money.accounts.map((row) => [row.id, row.label])),
  };
  const mine = money.transactions.filter((row) => !account || row.account === account.id);
  const known = new Set(money.accounts.map((row) => row.id));
  const inPeriod = (row: Transaction) => {
    const date = row.postingTime.slice(0, 10);
    return date >= start && date <= end;
  };
  /** Both sides of a transfer are stored; across accounts the list shows it once. */
  const isSecondSide = (row: Transaction) =>
    !account &&
    owner === "all" &&
    row.account === row.creditAccount &&
    Boolean(row.debitAccount && known.has(row.debitAccount));
  const matching: (Transaction & { runningBalance?: string })[] = account
    ? ledgerRows(account, money.transactions, ALWAYS, filters, money.categories)
        .filter(inPeriod)
        .reverse()
    : mine
        .filter(
          (row) =>
            inPeriod(row) &&
            (owner === "all" || row.account === owner) &&
            matchesFilters(row, filters, money.categories),
        )
        .sort((a, b) => b.postingTime.localeCompare(a.postingTime) || b.id.localeCompare(a.id));
  const rows = matching.filter((row) => !isSecondSide(row));
  const shown = rows.slice(0, limit);
  // The selection covers only rows in the current view.
  const visible = rows.map((row) => row.id).join("|");
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  useEffect(() => {
    void visible;
    selectionRef.current.clear();
    setLimit(PAGE);
  }, [visible]);
  const ids = [...selection.selectedKeys];
  const chosen = rows.filter((row) => selection.selectedKeys.has(row.id));
  const selectedReadOnly = chosen.some(readOnly);
  const splits = chosen.filter(isSplit).length;
  const removeChosen = () => {
    const items = deletionItems(money.transactions, chosen);
    const gone = items.flat();
    const goneIds = new Set(gone.map((row) => row.id));
    const others = (all: Transaction[]) => all.filter((row) => !goneIds.has(row.id));
    const [only] = chosen;
    // The button goes away with the rows; the keyboard carries on from the heading.
    focusMoneyHeading();
    void undoable({
      message:
        only && chosen.length === 1
          ? `Deleted “${titleOf(only)}”`
          : `Deleted ${items.length.toLocaleString()} transactions`,
      count: chosen.length,
      write: () => deleteTransactions(money.session, items),
      after: others,
      undo: (deleted) => restoreRecords(money.session, deleted, SOME_RESTORED),
      before: (all) => [...others(all), ...gone],
    });
  };
  const download = () => {
    // One row for each account, so that every account's rows add up and can be imported again.
    const sides = new Set(
      deletionItems(money.transactions, chosen)
        .flat()
        .map((row) => row.id),
    );
    const lines = chosen.length ? matching.filter((row) => sides.has(row.id)) : matching;
    const listed = chosen.length || rows.length;
    void saveCsv(
      transactionsCsv(
        lines,
        money.accounts,
        money.categories,
        Boolean(account) && !incomplete.balances,
      ),
      csvFileName(account?.label ?? "transactions", today),
      incomplete.balances || Boolean(money.incomplete?.categories),
      lines.length > listed
        ? `Saved ${lines.length.toLocaleString()} rows for ${listed === 1 ? "1 transaction" : `${listed.toLocaleString()} transactions`}: a transfer has one for each of its accounts`
        : undefined,
    );
  };
  const unfiled = mine.filter((row) =>
    matchesFilters(row, { category: "uncategorised" }, money.categories),
  ).length;
  const first = mine.reduce(
    (min, row) => {
      const month = row.postingTime.slice(0, 7);
      return month < min ? month : min;
    },
    today.slice(0, 7),
  );
  const months: string[] = [];
  for (
    let month = today.slice(0, 7);
    month >= first && months.length < 24;
    month = shiftMonth(month, -1)
  )
    months.push(month);
  if (/^\d{4}-\d{2}$/.test(period) && !months.includes(period)) months.push(period);
  const active = [period !== "all", category, owner !== "all", sign !== "all"].filter(
    Boolean,
  ).length;
  const clear = () => {
    setPeriod("all");
    setCategory(undefined);
    setOwner("all");
    setSign("all");
    setQuery("");
  };
  // Of a split payment, only the parts in the chosen category.
  const totals = sums(inCategoryOnly(rows, category, money.categories));
  // Every month of the chosen category, whatever period the list shows.
  const inCategory = category
    ? inCategoryOnly(
        mine.filter(
          (row) =>
            (owner === "all" || row.account === owner) &&
            !isTransfer(row) &&
            matchesFilters(row, { category }, money.categories),
        ),
        category,
        money.categories,
      )
    : [];
  const historyCurrencies = reportCurrencies([], inCategory);
  const historyCurrency =
    historyCurrencies.find((currency) => currency === historyChoice) ?? historyCurrencies[0];
  const past = historyCurrency ? categoryMonths(inCategory, historyCurrency, today) : undefined;
  return (
    <section className="mon-panel mon-ledger">
      <h2 className="sr-only">Transactions</h2>
      <div className="mon-filters">
        <div className="mon-search-row">
          {/* The header's search brings its words here, in the address. */}
          <p>{query && `Results for “${query}”`}</p>
          <Button
            variant="outline"
            className="mon-filter-toggle"
            aria-expanded={showFilters}
            aria-controls="mon-filter-selects"
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            Filters{active > 0 ? ` (${active})` : ""}
          </Button>
        </div>
        <div className="mon-filter-row" id="mon-filter-selects" data-open={showFilters}>
          <MoneySelect
            label="Period"
            value={period}
            onChange={setPeriod}
            options={[
              { value: "all", label: "All time" },
              ...months.map((month) => ({
                value: month,
                label: month === today.slice(0, 7) ? "This month" : monthTitle(month),
              })),
              { value: "90", label: "Last 90 days" },
              { value: "year", label: "This year" },
              { value: "custom", label: "Custom dates" },
            ]}
          />
          <MoneySelect
            label="Category"
            value={category ?? "all"}
            onChange={(value) => setCategory(value === "all" ? undefined : value)}
            options={[
              { value: "all", label: "All categories" },
              { value: "uncategorised", label: "Uncategorised" },
              ...(category === "unassigned"
                ? [{ value: "unassigned", label: "No category set" }]
                : []),
              ...money.categories.map((c) => ({
                value: c.id,
                label: c.label,
                look: categoryLook(c.id, money.categories),
              })),
            ]}
          />
          {!account && money.accounts.length > 1 && (
            <MoneySelect
              label="Account"
              value={owner}
              onChange={setOwner}
              options={[
                { value: "all", label: "All accounts" },
                ...[...money.accounts]
                  .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)))
                  .map((row) => ({ value: row.id, label: nameOf(row) })),
              ]}
            />
          )}
          <MoneySelect
            label="Direction"
            value={sign}
            onChange={setSign}
            options={[
              { value: "all", label: "In and out" },
              { value: "in", label: "Money in" },
              { value: "out", label: "Money out" },
            ]}
          />
        </div>
        {period === "custom" && (
          <div className="mon-two-fields">
            <DateTimeField
              label="From date"
              value={{ kind: "date", date: custom.start }}
              onChange={(value) => {
                if (value?.kind === "date") setCustom({ ...custom, start: value.date });
              }}
            />
            <DateTimeField
              label="To date"
              value={{ kind: "date", date: custom.end }}
              onChange={(value) => {
                if (value?.kind === "date") setCustom({ ...custom, end: value.date });
              }}
            />
          </div>
        )}
        {start > end && <p role="alert">End date must be after the start date.</p>}
        <div className="mon-ledger-bar">
          <p role="status" dir="auto">
            {rows.length === 1 ? "1 transaction" : `${rows.length.toLocaleString()} transactions`}
            {totals.map(([currency, total]) => (
              <span key={currency}>
                {total.out.minor !== 0 &&
                  ` · ${amountText(formatMoney(total.out).replace("-", ""), currency)} out`}
                {total.in.minor !== 0 && ` · ${amountText(formatMoney(total.in), currency)} in`}
              </span>
            ))}
          </p>
          {unfiled > 0 && category !== "uncategorised" && category !== "unassigned" && (
            <Button variant="ghost" size="sm" onClick={() => setCategory("uncategorised")}>
              <bdi>{unfiled} without a category</bdi>
            </Button>
          )}
          {past && (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={history}
              onClick={() => setHistory(!history)}
            >
              <ChartColumn size={16} aria-hidden="true" />
              Month by month
            </Button>
          )}
          {(active > 0 || query) && rows.length > 0 && (
            <Button variant="ghost" size="sm" onClick={clear}>
              Clear filters
            </Button>
          )}
          {rows.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={choosing}
              onClick={() => {
                setChoosing(!choosing);
                selection.clear();
              }}
            >
              <CheckCheck size={16} aria-hidden="true" />
              {choosing ? "Done" : "Select"}
            </Button>
          )}
          {rows.length > 0 && (
            <Button variant="ghost" size="sm" onClick={download}>
              <Download size={16} aria-hidden="true" />
              {ids.length ? "Download selected" : "Download"}
            </Button>
          )}
        </div>
      </div>
      {history && past && historyCurrency && (
        <div className="mon-ledger-history">
          {historyCurrencies.length > 1 && (
            <MoneySelect
              label="Currency"
              value={historyCurrency}
              onChange={setHistoryChoice}
              options={historyCurrencies.map((currency) => ({ value: currency, label: currency }))}
            />
          )}
          <SkippedNotice
            count={past.skipped}
            currency={historyCurrency}
            period="in this category"
          />
          <MonthBars
            months={past.months}
            currency={historyCurrency}
            income={past.months.some((row) => row.income.minor > 0)}
            marked={(month) => month >= start.slice(0, 7) && month <= end.slice(0, 7)}
          />
        </div>
      )}
      {choosing && (
        <div className="mon-bulk" role="toolbar" aria-label="Selection actions">
          <label className="mon-select-all">
            <input
              type="checkbox"
              checked={rows.length > 0 && rows.every((row) => selection.selectedKeys.has(row.id))}
              onChange={() => selection.toggleAll(rows.map((row) => row.id))}
            />
            {ids.length ? `${ids.length} selected` : `Select all ${rows.length}`}
          </label>
          {ids.length > 0 && (
            <>
              <CategorySelect
                label="Categorise selected as"
                disabled={selectedReadOnly || splits === chosen.length}
                onChange={(value) =>
                  void categoriseRows(
                    chosen.filter((row) => !isSplit(row)).map((row) => row.id),
                    value,
                  )
                }
              />
              {splits > 0 && (
                <span className="mon-hint">
                  {splits === 1
                    ? "1 split payment keeps its parts. Open it to change them."
                    : `${splits.toLocaleString()} split payments keep their parts. Open one to change them.`}
                </span>
              )}
              {selectedReadOnly && (
                <span className="mon-hint">
                  Deselect read-only transactions to categorise the rest.
                </span>
              )}
              {selectedReadOnly && (
                <span className="mon-hint">
                  Some selected transactions hold links Money can&apos;t read; deleting removes them
                  too.
                </span>
              )}
              {chosen.some(isTransfer) && (
                <span className="mon-hint">
                  A transfer is deleted from both its accounts, and has no category.
                </span>
              )}
              <Button variant="outline" onClick={removeChosen}>
                Delete selected
              </Button>
            </>
          )}
        </div>
      )}
      {/* Editing the last match can empty the list before the write finishes. Keep its
          dialog mounted so a rejected write leaves the draft open for another try. */}
      <TransactionList
        rows={shown}
        showAccount={!account && owner === "all"}
        category={category}
        selected={choosing ? selection.selectedKeys : undefined}
        onToggle={selection.toggle}
      />
      {rows.length > limit && (
        <div className="mon-more">
          <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, rows.length - limit)} more
          </Button>
        </div>
      )}
      {!rows.length && (
        <EmptyState
          variant={query ? "no-results" : "filtered-empty"}
          title={query ? undefined : "No transactions match this view"}
          body={query ? undefined : "Try another period or clear your filters."}
          query={query}
          primaryAction={
            <Button variant="outline" onClick={clear}>
              Clear filters
            </Button>
          }
        />
      )}
    </section>
  );
}
