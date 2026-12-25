// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import {
  ArrowDownToLine,
  Banknote,
  CreditCard,
  Landmark,
  PiggyBank,
  Plus,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { inOpenAccounts, isOpen } from "../lib/data/accounts";
import {
  categoryChanges,
  isTransfer,
  type SafeToSpend,
  safeToSpend,
  shiftDays,
  shiftMonth,
  spendingPace,
  upcomingPayments,
  worthHistory,
} from "../lib/data/figures";
import { overview } from "../lib/data/overview";
import { recurringPayments } from "../lib/data/recurring";
import {
  presetPeriods,
  recordedLastMonth,
  reportCurrencies,
  reportRows,
  skippedIn,
} from "../lib/data/reports";
import { formatMoney, type Money, money as moneyOf } from "../lib/reports";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { useAddTransaction } from "./add-transaction";
import { BudgetSummary } from "./budget";
import { CategoryIcon, categoryLook, paymentLook } from "./category-look";
import { PaceChart, WorthChart } from "./charts";
import {
  closedText,
  dayHeading,
  dayText,
  monthName,
  monthTitle,
  recordsStartText,
  untilText,
} from "./format";
import { AccountDialog, Amount, amountText, MoneySelect } from "./money-forms";
import { IncompleteNotice, SkippedNotice, WithheldBalance } from "./money-states";
import { PriceChange } from "./recurring";
import { TransactionList } from "./transaction-list";

const ACCOUNT_ICONS = { savings: PiggyBank, "credit card": CreditCard, cash: Banknote };
const text = (value: Money) => amountText(formatMoney(value), value.currency);
const size = (value: Money): Money => moneyOf(value.currency, Math.abs(value.minor));
const Sum = ({ value, signed }: { value: Money; signed?: boolean }) => (
  <Amount amount={formatMoney(value)} currency={value.currency} signed={signed ?? false} />
);

function Card({
  title,
  link,
  children,
}: {
  title: string;
  link?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className={"mon-panel"} aria-label={title}>
      <div className="mon-panel-heading">
        <h2>{title}</h2>
        {link && (
          <Link className="mon-more-link" href={link.href}>
            {link.label}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function AccountList({ closed = false }: { closed?: boolean }) {
  const money = useMoney();
  const incomplete = useIncompleteFigures();
  const accounts = money.accounts.filter((account) => isOpen(account) !== closed);
  if (!accounts.length) return <p className="mon-hint">All your accounts are closed.</p>;
  return (
    <ul className="mon-account-list">
      {accounts.map((account) => {
        const Icon = ACCOUNT_ICONS[account.type as keyof typeof ACCOUNT_ICONS] ?? Landmark;
        return (
          <li key={account.id}>
            <span className="mon-account-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <div>
              <Link href={`/money/a/${encodeRef(account.id)}`}>{account.label}</Link>
              <p>
                {account.closed
                  ? closedText(account)
                  : account.type.charAt(0).toUpperCase() + account.type.slice(1)}
              </p>
            </div>
            {incomplete.balances ? (
              <WithheldBalance />
            ) : (
              <Amount amount={account.currentBalance} currency={account.currency} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Worth({ currency }: { currency: string }) {
  const money = useMoney();
  const incomplete = useIncompleteFigures().balances;
  const total = overview(
    money.accounts,
    money.transactions,
    money.categories,
    money.today,
  ).totals.find((row) => row.currency === currency);
  const history = useMemo(() => {
    try {
      return worthHistory(money.accounts, money.transactions, currency, money.today);
    } catch {
      // Without exact amounts there is no line to draw; the total above still stands.
      return undefined;
    }
  }, [money.accounts, money.transactions, currency, money.today]);
  if (!total) return null;
  const first = history?.points[0];
  const last = history?.points.at(-1);
  const change =
    first && last && last.total.minor !== first.total.minor
      ? moneyOf(currency, last.total.minor - first.total.minor)
      : undefined;
  return (
    <>
      <p className="mon-big">{incomplete ? <WithheldBalance /> : <Amount {...total} />}</p>
      {!incomplete && history && history.points.length > 1 && (
        <>
          {change && first && (
            <p className="mon-hint">
              {change.minor > 0 ? "Up" : "Down"} {text(size(change))} since{" "}
              {dayText(first.date, money.today)}
            </p>
          )}
          <WorthChart history={history} currency={currency} today={money.today} />
          {history.joined.length > 0 && (
            <p className="mon-hint">
              {history.joined
                .map((row) => `${row.label} is counted from ${dayText(row.date, money.today)}`)
                .join(". ")}
              .
            </p>
          )}
          {(history.left ?? []).length > 0 && (
            <p className="mon-hint">
              {(history.left ?? [])
                .map(
                  (row) =>
                    `${row.label} is counted until it closed, ${dayText(row.date, money.today)}`,
                )
                .join(". ")}
              .
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Everything held and owed, in one currency at a time. */
export function WorthPanel({ currency }: { currency: string }) {
  const several = useMoney().accounts.some(
    (account) => isOpen(account) && account.currency !== currency,
  );
  return (
    <Card title={several ? `Net worth in ${currency}` : "Net worth"}>
      <Worth currency={currency} />
    </Card>
  );
}

function Spending({ currency }: { currency: string }) {
  const { transactions, categories, today } = useMoney();
  const month = today.slice(0, 7);
  const names = [monthName(month), monthName(shiftMonth(month, -1))] as const;
  const { pace, skipped } = useMemo(() => {
    const left: string[] = [];
    const rows = reportRows(transactions, categories, currency, false, left);
    const count = skippedIn(left, transactions, presetPeriods("month", today).current);
    try {
      return { pace: spendingPace(rows, currency, today), skipped: count };
    } catch {
      return { pace: undefined, skipped: count };
    }
  }, [transactions, categories, currency, today]);
  const change = pace?.change.minor ?? 0;
  return (
    <Card title={`Spent in ${names[0]}`} link={{ href: "/money/reports", label: "Reports" }}>
      {pace ? (
        <>
          <p className="mon-big">
            <Sum value={pace.spent} />
          </p>
          <p className="mon-hint">
            {pace.recorded !== "all"
              ? pace.since && pace.since < month
                ? recordsStartText(pace.recorded, pace.since, "the same days last month")
                : `Nothing recorded in ${names[1]} to compare with yet.`
              : change === 0
                ? `The same as this point in ${names[1]}`
                : `${text(size(pace.change))} ${change > 0 ? "more" : "less"} than this point in ${names[1]}`}
          </p>
          <SkippedNotice count={skipped} currency={currency} period="this month" />
          <PaceChart pace={pace} currency={currency} today={today} names={names} />
        </>
      ) : (
        <p className="mon-soft-empty">
          This month's spending couldn't be added up exactly, so it isn't shown.
        </p>
      )}
      <BudgetSummary currency={currency} />
    </Card>
  );
}

function Safe({ safe }: { safe: SafeToSpend | undefined }) {
  const { today } = useMoney();
  const withheld = useIncompleteFigures().balances;
  if (!safe) return null;
  const until = dayText(safe.until, today);
  return (
    <Card title="Safe to spend">
      {withheld ? (
        <p className="mon-big">
          <WithheldBalance />
        </p>
      ) : (
        <>
          <p className="mon-big">
            <Sum value={safe.safe.minor > 0 ? safe.safe : moneyOf(safe.safe.currency, 0)} />
          </p>
          <p className="mon-hint">
            {safe.safe.minor < 0
              ? `You're ${text(size(safe.safe))} short of what is due before ${until}.`
              : `${safe.payday ? `Until payday, ${until}` : `Until ${until}`}${
                  safe.daily.minor > 0
                    ? `. About ${text(safe.daily).replace(/\.0+$/, "")} a day.`
                    : "."
                }`}
          </p>
          <dl className="mon-sums">
            <div>
              <dt>In your current accounts</dt>
              <dd>
                <Sum value={safe.balance} />
              </dd>
            </div>
            {safe.cards.minor !== 0 && (
              <div>
                <dt>Owed on credit cards</dt>
                <dd>
                  <Sum value={moneyOf(safe.cards.currency, -safe.cards.minor)} />
                </dd>
              </div>
            )}
            {safe.bills.minor !== 0 && (
              <div>
                <dt>Bills due before then</dt>
                <dd>
                  <Sum value={moneyOf(safe.bills.currency, -safe.bills.minor)} />
                </dd>
              </div>
            )}
          </dl>
        </>
      )}
    </Card>
  );
}

function TopCategories({ currency }: { currency: string }) {
  const { transactions, categories, today } = useMoney();
  const month = today.slice(0, 7);
  const before = monthName(shiftMonth(month, -1));
  const { rows, comparable } = useMemo(() => {
    try {
      const all = reportRows(transactions, categories, currency, true);
      return {
        rows: categoryChanges(all, currency, today),
        comparable: recordedLastMonth(all, today).recorded === "all",
      };
    } catch {
      return {};
    }
  }, [transactions, categories, currency, today]);
  const largest = Math.max(1, ...(rows ?? []).map((row) => row.spent.minor));
  return (
    <Card title="Where it went">
      {!rows?.length ? (
        <p className="mon-soft-empty">No spending this month yet.</p>
      ) : (
        <ul className="mon-spend-list">
          {rows.slice(0, 5).map((row) => {
            const look = categoryLook(row.id, categories);
            const label = categories.find((c) => c.id === row.id)?.label ?? "Uncategorised";
            return (
              <li key={row.id ?? "none"} style={look.style}>
                <CategoryIcon look={look} />
                <div>
                  <div className="mon-spend-line">
                    <Link
                      href={`/money/transactions?period=${month}&category=${encodeURIComponent(row.id ?? "uncategorised")}`}
                    >
                      {label}
                    </Link>
                    <Sum value={row.spent} />
                  </div>
                  <div className="mon-bar-track" aria-hidden="true">
                    <span style={{ width: `${(row.spent.minor / largest) * 100}%` }} />
                  </div>
                  {comparable && (
                    <p className="mon-hint">
                      {row.change.minor === 0
                        ? `Same as this point in ${before}`
                        : row.previous.minor === 0
                          ? `None by this point in ${before}`
                          : `${text(size(row.change))} ${row.change.minor > 0 ? "more" : "less"} than this point in ${before}`}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function OverviewScreen() {
  const money = useMoney();
  const incomplete = useIncompleteFigures();
  const add = useAddTransaction();
  const currencies = reportCurrencies(money.accounts, money.transactions);
  const [chosen, setChosen] = useState<string>();
  const currency = chosen && currencies.includes(chosen) ? chosen : currencies[0];
  const recurring = useMemo(
    () => recurringPayments(inOpenAccounts(money.transactions, money.accounts), money.today),
    [money.transactions, money.accounts, money.today],
  );
  const known = new Set(money.accounts.map((account) => account.id));
  const recent = [...money.transactions]
    .filter(
      (row) =>
        row.postingTime.slice(0, 10) <= money.today &&
        // A transfer has a row in each account; here it is shown once.
        !(
          isTransfer(row) &&
          row.account === row.creditAccount &&
          row.debitAccount &&
          known.has(row.debitAccount)
        ),
    )
    .sort((a, b) => b.postingTime.localeCompare(a.postingTime) || b.id.localeCompare(a.id))
    .slice(0, 12);
  const calculate = <T,>(work: () => T): T | undefined => {
    try {
      return work();
    } catch {
      return undefined;
    }
  };
  const due =
    calculate(() =>
      upcomingPayments(
        recurring.filter((payment) => payment.currency === currency),
        money.today,
        shiftDays(money.today, 14),
      ),
    ) ?? [];
  const safe =
    currency &&
    calculate(() =>
      safeToSpend(money.accounts, recurring, money.transactions, currency, money.today),
    );
  return (
    <>
      <header className="mon-heading">
        <div>
          <h1>Overview</h1>
          <p className="mon-subtitle">{monthTitle(money.today.slice(0, 7))}</p>
        </div>
        <div className="mon-actions">
          {currencies.length > 1 && currency && (
            <div className="mon-currency">
              <MoneySelect
                label="Currency"
                value={currency}
                onChange={setChosen}
                options={currencies.map((code) => ({ value: code, label: code }))}
              />
            </div>
          )}
          {money.accounts.length > 0 && (
            <Button className="mon-head-add" onClick={() => add()}>
              <Plus size={16} aria-hidden="true" />
              Add transaction
            </Button>
          )}
        </div>
      </header>
      <IncompleteNotice figures="balances" spending />
      {!money.accounts.length || !currency ? (
        <NoAccounts />
      ) : (
        <div className="mon-overview">
          <div className="mon-stack">
            <Spending currency={currency} />
            <TopCategories currency={currency} />
          </div>
          <div className="mon-stack">
            <Safe safe={safe || undefined} />
            <Card title="Coming up" link={{ href: "/money/recurring", label: "All recurring" }}>
              {due.length ? (
                <ul className="mon-due">
                  {due.map((payment) => {
                    const row = money.transactions.find(
                      (item) =>
                        item.account === payment.accountId &&
                        item.description.includes(payment.payee),
                    );
                    return (
                      <li key={`${payment.key}-${payment.date}`}>
                        <CategoryIcon look={paymentLook(row, money.categories)} />
                        <div>
                          <p className="mon-due-name">{payment.payee}</p>
                          <p className="mon-hint">
                            {payment.late
                              ? `Expected ${dayText(payment.date, money.today)}, not seen yet`
                              : `${dayHeading(payment.date, money.today)}${
                                  untilText(payment.date, money.today).startsWith("in")
                                    ? `, ${untilText(payment.date, money.today)}`
                                    : ""
                                }`}
                          </p>
                          <PriceChange
                            payment={recurring.find(
                              ({ key }) => payment.key === `${key}@${payment.date}`,
                            )}
                          />
                        </div>
                        <Sum value={payment.amount} signed={payment.amount.minor > 0} />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mon-soft-empty">
                  {recurring.length
                    ? "Nothing regular is due in the next two weeks."
                    : "Bills show here once Money has seen them repeat three times."}
                </p>
              )}
            </Card>
          </div>
          <section className="mon-panel mon-recent" aria-label="Recent activity">
            <div className="mon-panel-heading">
              <h2>Recent activity</h2>
              <Link className="mon-more-link" href="/money/transactions">
                All transactions
              </Link>
            </div>
            {recent.length ? (
              <TransactionList rows={recent} showAccount />
            ) : (
              <EmptyState
                title="No transactions yet"
                body="Import a statement, or add what you spend as you go."
                primaryAction={
                  <Button variant="outline" asChild>
                    <Link href="/money/import">Import a statement</Link>
                  </Button>
                }
              />
            )}
          </section>
          <Card title="Accounts" link={{ href: "/money/accounts", label: "All accounts" }}>
            <AccountList />
            <div className="mon-worth-line">
              <h3>Net worth</h3>
              <Worth currency={currency} />
            </div>
          </Card>
        </div>
      )}
      {incomplete.reports && !incomplete.balances && <IncompleteNotice figures="reports" />}
    </>
  );
}

function NoAccounts() {
  const [add, setAdd] = useState(false);
  return (
    <section className="mon-panel">
      <h2>Get started</h2>
      <EmptyState
        title="No accounts yet"
        body="Add an account, then import a statement or enter what you spend as you go."
        icon={<Wallet aria-hidden="true" />}
        primaryAction={<Button onClick={() => setAdd(true)}>Add an account</Button>}
      />
      <AccountDialog open={add} onOpenChange={setAdd} />
    </section>
  );
}

export function AccountsScreen() {
  const money = useMoney();
  const [add, setAdd] = useState(false);
  const currencies = reportCurrencies(money.accounts.filter(isOpen), []);
  return (
    <>
      <header className="mon-heading">
        <h1>Accounts</h1>
        {money.accounts.length > 0 && (
          <div className="mon-actions">
            <Button variant="outline" asChild>
              <Link href="/money/import">
                <ArrowDownToLine size={16} aria-hidden="true" />
                Import statement
              </Link>
            </Button>
            <Button variant="outline" onClick={() => setAdd(true)}>
              <Plus size={16} aria-hidden="true" />
              Add account
            </Button>
          </div>
        )}
      </header>
      <IncompleteNotice figures="balances" />
      {money.accounts.length ? (
        <div className="mon-columns">
          <div className="mon-stack">
            <Card title="Your accounts">
              <AccountList />
            </Card>
            {money.accounts.some((account) => account.closed) && (
              <Card title="Closed">
                <AccountList closed />
              </Card>
            )}
          </div>
          <div className="mon-stack">
            {currencies.map((currency) => (
              <WorthPanel key={currency} currency={currency} />
            ))}
          </div>
        </div>
      ) : (
        <NoAccounts />
      )}
      <AccountDialog open={add} onOpenChange={setAdd} />
    </>
  );
}
