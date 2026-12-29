// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { encodeRef } from "@/lib/refs";
import { inOpenAccounts } from "../lib/data/accounts";
import { shiftDays, upcomingPayments } from "../lib/data/figures";
import {
  describeRecurrence,
  type RecurringPayment,
  recurringPayments,
} from "../lib/data/recurring";
import { formatMoney, type Money, money as moneyOf, subtractMoney } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { CategoryIcon, paymentLook } from "./category-look";
import { dayText } from "./format";
import { Amount, amountText } from "./money-forms";

/** A price that went up or down: "Up £2.00, from £9.99 to £11.99 on Thu 3 Dec". */
export function PriceChange({ payment }: { payment: RecurringPayment | undefined }) {
  const { today } = useMoney();
  if (!payment?.change) return null;
  const { from, to, up, by, date } = payment.change;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  const size = (amount: string) => amountText(amount.replace("-", ""), payment.currency);
  return (
    <span className="mon-price-change">
      <Icon size={16} aria-hidden="true" />
      <span>
        {up ? "Up" : "Down"} {size(by)}, from {size(from)} to {size(to)} on {dayText(date, today)}
        {payment.amount !== to && `. Counted as ${size(payment.amount)} until it repeats.`}
      </span>
    </span>
  );
}

function PaymentList({
  title,
  payments,
  accounts,
}: {
  title: string;
  payments: readonly RecurringPayment[];
  accounts: ReadonlyMap<string, string>;
}) {
  const { transactions, categories, today } = useMoney();
  const id = `mon-recurring-${title.toLowerCase()}`;
  return (
    <section className="mon-panel mon-recurring" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <ul>
        {payments.map((payment) => (
          <li key={payment.key} className="mon-recurring-row">
            <CategoryIcon
              look={paymentLook(
                transactions.find(
                  (row) =>
                    row.account === payment.accountId && row.description.includes(payment.payee),
                ),
                categories,
              )}
            />
            <span className="mon-recurring-main">
              <strong>
                <Link
                  href={`/money/transactions?q=${encodeURIComponent(payment.payee)}&account=${encodeURIComponent(payment.accountId)}`}
                >
                  {payment.payee}
                </Link>
              </strong>
              <span className="mon-recurring-meta">
                {describeRecurrence(payment.recurrence)}
                {accounts.get(payment.accountId) && (
                  <span className="mon-recurring-account">
                    <span aria-hidden="true"> · </span>
                    <Link href={`/money/a/${encodeRef(payment.accountId)}`}>
                      {accounts.get(payment.accountId)}
                    </Link>
                  </span>
                )}
              </span>
              <PriceChange payment={payment} />
            </span>
            <span className="mon-recurring-side">
              <Amount amount={payment.amount} currency={payment.currency} />
              <span className="mon-recurring-meta">
                {payment.late
                  ? `Expected ${dayText(payment.nextDate, today)}, not seen yet`
                  : `Next ${dayText(payment.nextDate, today)}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RecurringScreen() {
  const money = useMoney();
  const payments = useMemo(
    // Nothing more is expected in an account that is closed.
    () => recurringPayments(inOpenAccounts(money.transactions, money.accounts), money.today),
    [money.transactions, money.accounts, money.today],
  );
  const accounts = useMemo(
    () => new Map(money.accounts.map((account) => [account.id, account.label])),
    [money.accounts],
  );
  const bills = payments.filter((payment) => payment.amount.startsWith("-"));
  const risen = bills.filter((payment) => payment.change?.up).length;
  const income = payments.filter((payment) => !payment.amount.startsWith("-"));
  const due = useMemo(() => {
    const totals = new Map<string, Money>();
    try {
      for (const { amount } of upcomingPayments(payments, money.today, shiftDays(money.today, 30)))
        if (amount.minor < 0)
          totals.set(
            amount.currency,
            subtractMoney(totals.get(amount.currency) ?? moneyOf(amount.currency, 0), amount),
          );
    } catch {
      return [];
    }
    return [...totals];
  }, [payments, money.today]);
  return (
    <>
      <header className="mon-heading">
        <div>
          <h1>Recurring</h1>
          {payments.length > 0 && (
            <p className="mon-subtitle">
              {due.length
                ? `Bills in the next 30 days: ${due
                    .map(([currency, total]) => amountText(formatMoney(total), currency))
                    .join(" and ")}`
                : "No bills due in the next 30 days"}
              {risen > 0 && ` · ${risen === 1 ? "1 went up" : `${risen} went up`}`}
            </p>
          )}
        </div>
      </header>
      {!payments.length ? (
        <section className="mon-panel">
          <EmptyState
            title="No recurring payments yet"
            body="Import statements to find bills and income that repeat at least three times on a regular schedule."
            primaryAction={
              <Button asChild>
                <Link href="/money/import">Import a statement</Link>
              </Button>
            }
          />
        </section>
      ) : (
        <>
          {bills.length > 0 && <PaymentList title="Bills" payments={bills} accounts={accounts} />}
          {income.length > 0 && (
            <PaymentList title="Income" payments={income} accounts={accounts} />
          )}
          <p className="mon-hint">
            Found in your transactions once a payment repeats three times. One that is more than a
            week late drops off the list.
          </p>
        </>
      )}
    </>
  );
}
