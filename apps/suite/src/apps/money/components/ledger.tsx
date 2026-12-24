// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Transaction } from "@jeswr/solid-money";
import { Button, EmptyState, ErrorState, IconButton, Input, useSelection } from "@jeswr/suite-ui";
import { DateTimeField } from "@jeswr/suite-ui/date-time";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  CheckCheck,
  Pencil,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useCreateIntent } from "@/shell/create-intent";
import { type AccountSummary, renameAccount } from "../lib/data/accounts";
import { isTransfer, lastDayOf, shiftDays, shiftMonth } from "../lib/data/figures";
import {
  deleteTransaction,
  type LedgerFilters,
  ledgerRows,
  matchesFilters,
} from "../lib/data/ledger";
import { storedMoney } from "../lib/data/reports";
import { addMoney, formatMoney, money as zero } from "../lib/reports";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { useAddTransaction } from "./add-transaction";
import { categoryLook } from "./category-look";
import { monthTitle } from "./format";
import { Amount, amountText, CategorySelect, Modal, MoneySelect } from "./money-forms";
import { focusMoneyHeading, IncompleteNotice, WithheldBalance } from "./money-states";
import { readOnly, TransactionList, useCategorise } from "./transaction-list";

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
 * last rows is still being saved, so one that fails can be tried again from the same dialog.
 */
function useListed(count: number) {
  const { saving } = useMoney();
  const listed = useRef(false);
  listed.current = count > 0 || (saving && listed.current);
  return listed.current;
}

/** Every transaction, across accounts; the address can carry the filters. */
export function TransactionsScreen() {
  const params = useSearchParams();
  const add = useAddTransaction();
  // The sheet belongs to the app, so it stays open when the request leaves the address.
  useCreateIntent({
    transaction: () => {
      add();
      return true;
    },
  });
  // A link here with other filters starts the view again.
  return <Transactions key={params.toString()} params={params} />;
}
function Transactions({ params }: { params: URLSearchParams }) {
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
        <LedgerView params={params} />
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
  const account = money.accounts.find((a) => a.id === accountId);
  const listed = useListed(money.transactions.filter((row) => row.account === accountId).length);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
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
            Current balance{" "}
            {incomplete.balances ? (
              <WithheldBalance />
            ) : (
              <Amount amount={account.currentBalance} currency={account.currency} />
            )}
          </p>
          <IncompleteNotice figures="balances" />
        </div>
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
      </header>
      {listed ? (
        <LedgerView key={accountId} account={account} />
      ) : (
        <section className="mon-panel">
          <EmptyState
            title="No transactions yet"
            body="Add a transaction to start tracking money in and out of this account."
            primaryAction={<Button onClick={() => add({ account })}>Add transaction</Button>}
          />
        </section>
      )}
      <Modal
        open={renaming}
        onOpenChange={setRenaming}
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
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </label>
          <Button type="submit" disabled={money.saving || !name.trim()}>
            Save name
          </Button>
        </form>
      </Modal>
    </>
  );
}

/** The searchable, filterable list, for one account (with its balance after each row) or all. */
function LedgerView({
  account,
  params,
}: {
  account?: AccountSummary;
  params?: URLSearchParams | undefined;
}) {
  const money = useMoney();
  const categoriseRows = useCategorise();
  const today = money.today;
  const [period, setPeriod] = useState(params?.get("period") ?? "all");
  const [custom, setCustom] = useState({
    start: params?.get("from") ?? shiftDays(today, -89),
    end: params?.get("to") ?? today,
  });
  const [category, setCategory] = useState(params?.get("category") ?? undefined);
  const [owner, setOwner] = useState(params?.get("account") ?? "all");
  const [sign, setSign] = useState("all");
  const [query, setQuery] = useState(params?.get("q") ?? "");
  const [limit, setLimit] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<Transaction[]>();
  const selection = useSelection();
  const { start, end } = periodDates(period, today, custom);
  const filters: LedgerFilters = {
    category,
    query: query.trim(),
    sign: sign === "all" ? undefined : (sign as "in" | "out"),
    accountNames: new Map(money.accounts.map((row) => [row.id, row.label])),
  };
  const mine = money.transactions.filter((row) => !account || row.account === account.id);
  const known = new Set(money.accounts.map((row) => row.id));
  const inPeriod = (row: Transaction) => {
    const date = row.postingTime.slice(0, 10);
    return date >= start && date <= end;
  };
  const rows: (Transaction & { runningBalance?: string })[] = account
    ? ledgerRows(account, money.transactions, ALWAYS, filters, money.categories)
        .filter(inPeriod)
        .reverse()
    : mine
        .filter(
          (row) =>
            inPeriod(row) &&
            (owner === "all" || row.account === owner) &&
            // Both sides of a transfer are listed; across accounts it is one event.
            !(
              owner === "all" &&
              row.account === row.creditAccount &&
              row.debitAccount &&
              known.has(row.debitAccount)
            ) &&
            matchesFilters(row, filters, money.categories),
        )
        .sort((a, b) => b.postingTime.localeCompare(a.postingTime) || b.id.localeCompare(a.id));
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
  const selectedReadOnly = mine.some((row) => ids.includes(row.id) && readOnly(row));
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
  const totals = sums(rows);
  return (
    <section className="mon-panel mon-ledger">
      <h2 className="sr-only">Transactions</h2>
      <div className="mon-filters">
        <div className="mon-search-row">
          <Input
            type="search"
            aria-label="Search transactions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name or note"
          />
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
                ...money.accounts.map((row) => ({ value: row.id, label: row.label })),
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
              locale={navigator.language}
              value={{ kind: "date", date: custom.start }}
              onChange={(value) => {
                if (value?.kind === "date") setCustom({ ...custom, start: value.date });
              }}
            />
            <DateTimeField
              label="To date"
              locale={navigator.language}
              value={{ kind: "date", date: custom.end }}
              onChange={(value) => {
                if (value?.kind === "date") setCustom({ ...custom, end: value.date });
              }}
            />
          </div>
        )}
        {start > end && <p role="alert">End date must be after the start date.</p>}
        <div className="mon-ledger-bar">
          <p role="status">
            {rows.length === 1 ? "1 transaction" : `${rows.length.toLocaleString()} transactions`}
            {totals.map(([currency, total]) => (
              <span key={currency}>
                {total.out.minor !== 0 &&
                  ` · ${amountText(formatMoney(total.out).replace("-", ""), currency)} out`}
                {total.in.minor !== 0 && ` · ${amountText(formatMoney(total.in), currency)} in`}
              </span>
            ))}
          </p>
          {unfiled > 0 && category !== "uncategorised" && (
            <Button variant="ghost" size="sm" onClick={() => setCategory("uncategorised")}>
              {unfiled} without a category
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
        </div>
      </div>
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
                disabled={selectedReadOnly}
                onChange={(value) => void categoriseRows(ids, value)}
              />
              {selectedReadOnly && (
                <span className="mon-hint">
                  Deselect read-only transactions to categorise the rest.
                </span>
              )}
              <Button
                variant="outline"
                onClick={() => setDeleteTargets(mine.filter((row) => ids.includes(row.id)))}
              >
                Delete selected
              </Button>
            </>
          )}
        </div>
      )}
      {rows.length ? (
        <>
          <TransactionList
            rows={shown}
            showAccount={!account && owner === "all"}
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
        </>
      ) : (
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
      <Modal
        open={Boolean(deleteTargets)}
        onOpenChange={(open) => {
          if (!open && !money.saving) setDeleteTargets(undefined);
        }}
        title={`Delete ${deleteTargets?.length ?? 0} transactions?`}
        description={`This can't be undone. Transfers can't be deleted here.${
          deleteTargets?.some(readOnly)
            ? " Some selected transactions hold links Money can't read; deleting removes them too."
            : ""
        }`}
      >
        <Button
          variant="destructive"
          disabled={money.saving || !deleteTargets?.length}
          onClick={async () => {
            if (!deleteTargets?.length) return;
            const targets = deleteTargets;
            if (
              await money.mutate(
                async () => {
                  if (targets.some(isTransfer))
                    throw new Error("Leave transfers out of your selection, then delete the rest.");
                  for (const [index, row] of targets.entries()) {
                    await deleteTransaction(money.session, row);
                    setDeleteTargets(targets.slice(index + 1));
                  }
                },
                (snapshot) => ({
                  ...snapshot,
                  transactions: snapshot.transactions.filter(
                    (row) => !targets.some((target) => target.id === row.id),
                  ),
                }),
              )
            ) {
              setDeleteTargets(undefined);
              selection.clear();
            }
          }}
        >
          Delete transactions
        </Button>
      </Modal>
    </section>
  );
}
