// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState } from "@jeswr/suite-ui";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  Download,
  Minus,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { csvFileName, reportCsv } from "../lib/data/download";
import { type MonthTotals, monthlyTotals } from "../lib/data/figures";
import {
  buildReport,
  type CategoryBar,
  type MoneyReport,
  REPORT_PRESETS,
  type Recorded,
  type ReportChange,
  type ReportPreset,
  reportCurrencies,
  reportRows,
  type SpentBefore,
} from "../lib/data/reports";
import { formatMoney, money as moneyOf } from "../lib/reports";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { CategoryIcon, categoryLook } from "./category-look";
import { MonthBars } from "./charts";
import { saveCsv } from "./download";
import { dateText } from "./format";
import { Amount, amountText } from "./money-forms";
import { focusMoneyHeading, IncompleteNotice, SkippedNotice } from "./money-states";
import { WorthPanel } from "./overview";

/** Whole percent, but never "0%" for a share that isn't zero. */
function shareLabel(share: number) {
  const value = Math.round(share * 100);
  return value === 0 && share > 0 ? "<1%" : `${value}%`;
}
export function ReportsScreen() {
  const money = useMoney();
  const { reports: incomplete } = useIncompleteFigures();
  const [preset, setPreset] = useState<ReportPreset>("month");
  const currencies = reportCurrencies(money.accounts, money.transactions);
  const [chosen, setChosen] = useState<string>();
  const currency = chosen && currencies.includes(chosen) ? chosen : currencies[0];
  const versus = REPORT_PRESETS.find((item) => item.id === preset)?.versus ?? "";
  if (!currency)
    return (
      <>
        <Heading />
        <section className="mon-panel">
          <EmptyState
            title="Nothing to report yet"
            body="Add an account or import a statement to see where your money goes."
            icon={<BarChart3 aria-hidden="true" />}
            primaryAction={
              <Button asChild>
                <Link href="/money/import">Import a statement</Link>
              </Button>
            }
          />
        </section>
      </>
    );
  let report: MoneyReport | undefined;
  let detail: MoneyReport | undefined;
  let months: MonthTotals[] = [];
  try {
    const build = (rollUp: boolean) =>
      buildReport(money.transactions, money.categories, currency, preset, money.today, { rollUp });
    report = build(true);
    detail = build(false);
    months = monthlyTotals(
      reportRows(money.transactions, money.categories, currency),
      currency,
      money.today,
    );
  } catch {
    // Totals beyond safe integers or other data the exact library rejects.
    report = undefined;
  }
  const table = report && detail;
  const download = () => {
    if (!detail) return;
    const { start, end } = detail.current;
    void saveCsv(
      reportCsv(detail, months, money.categories, money.today),
      csvFileName("report", currency, start, "to", end),
      incomplete || detail.skipped > 0,
    );
  };
  return (
    <>
      <Heading>
        {table && (
          <div className="mon-actions">
            <Button variant="outline" onClick={download}>
              <Download size={16} aria-hidden="true" />
              Download
            </Button>
          </div>
        )}
      </Heading>
      <IncompleteNotice figures="reports" />
      <div className="mon-report-controls">
        <fieldset className="mon-segmented">
          <legend className="sr-only">Period</legend>
          {REPORT_PRESETS.map((item) => (
            <label key={item.id}>
              <input
                type="radio"
                name="mon-report-period"
                value={item.id}
                checked={preset === item.id}
                onChange={() => setPreset(item.id)}
              />
              <span>{item.label}</span>
            </label>
          ))}
        </fieldset>
        {currencies.length > 1 && (
          <label className="mon-field mon-report-currency">
            <span>Currency</span>
            <select value={currency} onChange={(event) => setChosen(event.target.value)}>
              {currencies.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!report || !detail ? (
        <section className="mon-panel">
          <h2>Couldn't calculate this report</h2>
          <ErrorState error="unknown">
            <p>{`Your ${currency} transactions couldn't be added up exactly.${currencies.length > 1 ? " Try another currency or retry." : " Retry to read them again."}`}</p>
            <Button
              onClick={async () => {
                await money.refresh();
                focusMoneyHeading();
              }}
            >
              Retry
            </Button>
          </ErrorState>
        </section>
      ) : (
        <ReportBody report={report} detail={detail} months={months} versus={versus} />
      )}
    </>
  );
}

function ReportBody({
  report,
  detail,
  months,
  versus,
}: {
  report: MoneyReport;
  /** The same period with every category on its own line. */
  detail: MoneyReport;
  months: readonly MonthTotals[];
  versus: string;
}) {
  const { currency, current } = report;
  return (
    <>
      <p className="mon-hint mon-report-period">
        {dateText(current.start)} to {dateText(current.end)}, compared with {versus}. Transfers
        between your accounts are left out, and refunds count as money in.
      </p>
      {report.since && report.recorded !== "all" && (
        <p className="mon-hint mon-report-period">
          {report.recorded === "none"
            ? `Money has no records from ${versus}. They start on ${dateText(report.since)}.`
            : `Money's records start on ${dateText(report.since)}, partway through ${versus}.`}
        </p>
      )}
      <SkippedNotice count={report.skipped} currency={currency} period="in this period" />
      <div className="mon-worth-grid mon-report-totals">
        <Total
          title="Money in"
          value={report.income}
          currency={currency}
          recorded={report.recorded}
        />
        <Total
          title="Spending"
          value={report.expense}
          currency={currency}
          recorded={report.recorded}
        />
        <Total
          title="Left over"
          value={report.net}
          currency={currency}
          recorded={report.recorded}
          signed
        />
      </div>
      <MonthBars
        months={months}
        currency={currency}
        marked={(month) => month >= current.start.slice(0, 7) && month <= current.end.slice(0, 7)}
      />
      <div className="mon-columns">
        <Categories report={report} detail={detail} versus={versus} />
        <WorthPanel currency={currency} />
      </div>
    </>
  );
}

function Heading({ children }: { children?: React.ReactNode }) {
  return (
    <header className="mon-heading">
      <h1>Reports</h1>
      {children}
    </header>
  );
}

function Total({
  title,
  value,
  currency,
  recorded,
  signed = false,
}: {
  title: string;
  value: ReportChange;
  currency: string;
  /** How much of the time before there are records of: only all of it can be compared with. */
  recorded: Recorded;
  signed?: boolean;
}) {
  const direction = value.change.startsWith("-")
    ? "down"
    : /^0(\.0+)?$/.test(value.change)
      ? "same"
      : "up";
  const Icon = direction === "down" ? ArrowDownRight : direction === "up" ? ArrowUpRight : Minus;
  const size = value.percent === null ? null : Math.abs(value.percent);
  return (
    <section className="mon-worth" aria-label={title}>
      <h2>{title}</h2>
      <p className="mon-big">
        <Amount amount={value.amount} currency={currency} signed={signed} />
      </p>
      {recorded === "all" && (
        <p className="mon-report-change">
          <Icon size={16} aria-hidden="true" />
          {direction === "same" ? (
            "No change"
          ) : /^-?0(\.0+)?$/.test(value.previous) ? (
            "No previous figure"
          ) : (
            <span>
              {direction === "up" ? "Up" : "Down"}{" "}
              {size !== null && `${size === 0 ? "<1" : size}%, `}
              by {amountText(value.change.replace("-", ""), currency)}
            </span>
          )}
        </p>
      )}
      <p className="mon-report-was">
        {recorded === "none"
          ? "Nothing to compare with yet"
          : `Was ${amountText(value.previous, currency)}${recorded === "part" ? " in the part with records" : ""}`}
      </p>
    </section>
  );
}

/** Spending by top-level category; one with categories under it opens to show them. */
function Categories({
  report,
  detail,
  versus,
}: {
  report: MoneyReport;
  detail: MoneyReport;
  versus: string;
}) {
  const { categories } = useMoney();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const largest = Math.max(1, ...report.categories.map((row) => row.minor));
  const { start, end } = report.current;
  const topOf = (id: string | null) => {
    const seen = new Set<string>();
    let current = categories.find((row) => row.id === id);
    while (current?.parent && !seen.has(current.id)) {
      seen.add(current.id);
      const parent = categories.find((row) => row.id === current?.parent);
      if (!parent) break;
      current = parent;
    }
    return current?.id;
  };
  const link = (id: string | null) =>
    `/money/transactions?period=custom&from=${start}&to=${end}&category=${encodeURIComponent(id ?? "uncategorised")}`;
  const line = (row: CategoryBar, label = row.label) => (
    <div className="mon-spend-line">
      <Link href={link(row.id)}>{label}</Link>
      <span className="mon-report-share">
        <span className="mon-hint">{shareLabel(row.share)}</span>
        <Amount amount={row.amount} currency={report.currency} />
      </span>
    </div>
  );
  const change = (row: CategoryBar, before: SpentBefore) => {
    if (report.recorded !== "all") return null;
    const was = before.get(row.id)?.minor ?? 0;
    const by = moneyOf(report.currency, Math.abs(row.minor - was));
    return (
      <p className="mon-hint">
        {by.minor === 0
          ? `Same as ${versus}`
          : was === 0
            ? `None in ${versus}`
            : `${amountText(formatMoney(by), by.currency)} ${row.minor > was ? "more" : "less"} than ${versus}`}
      </p>
    );
  };
  return (
    <section className="mon-panel" aria-labelledby="mon-report-categories">
      <h2 id="mon-report-categories">Spending by category</h2>
      {!report.categories.length ? (
        <p className="mon-soft-empty">No spending in this period.</p>
      ) : (
        <ul className="mon-spend-list">
          {report.categories.map((row) => {
            const look = categoryLook(row.id, categories);
            const parts = detail.categories.filter((part) => row.id && topOf(part.id) === row.id);
            const split = parts.length > 1 || (parts[0] && parts[0].id !== row.id);
            const shown = row.id !== null && open.has(row.id);
            return (
              <li key={row.id ?? "none"} style={look.style}>
                <CategoryIcon look={look} />
                <div>
                  {line(row)}
                  <div className="mon-bar-track" aria-hidden="true">
                    <span style={{ width: `${(row.minor / largest) * 100}%` }} />
                  </div>
                  {change(row, report.before)}
                  {split && row.id && (
                    <button
                      type="button"
                      className="mon-split"
                      aria-expanded={shown}
                      aria-label={`${shown ? "Hide" : "Show"} what is in ${row.label}`}
                      onClick={() => {
                        const next = new Set(open);
                        if (!next.delete(row.id as string)) next.add(row.id as string);
                        setOpen(next);
                      }}
                    >
                      {shown
                        ? "Hide"
                        : parts.length === 1
                          ? "1 category"
                          : `${parts.length} categories`}
                      <ChevronDown size={14} aria-hidden="true" />
                    </button>
                  )}
                  {shown && (
                    <ul className="mon-spend-parts">
                      {parts.map((part) => (
                        <li key={part.id}>
                          {line(part, part.id === row.id ? `${row.label} itself` : part.label)}
                          {change(part, detail.before)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
