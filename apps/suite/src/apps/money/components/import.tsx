// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { addAmounts } from "@jeswr/solid-money";
import { Button, DropZoneOverlay, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Check, FileUp } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { isOpen } from "../lib/data/accounts";
import {
  type BankFile,
  directionHint,
  type Mapping,
  previewPart,
  readBankFile,
  type StatementAnswers,
  usualPart,
} from "../lib/data/bank-file";
import { type MoneyClient, readOnce } from "../lib/data/container";
import { accountNames } from "../lib/data/download";
import {
  columnAt,
  commitImport,
  detectFormat,
  directionMapping,
  type PreviewRow,
  previewImport,
  recoveryPreview,
} from "../lib/data/import";
import { matchesFilters } from "../lib/data/ledger";
import { importRules } from "../lib/data/rules";
import { type FinishedImport, type UndoneImport, undoImport } from "../lib/data/undo-import";
import {
  AmountFormatError,
  type CsvOptions,
  cellText,
  type DateFormat,
  DateFormatError,
} from "../lib/import";
import { MAX_STATEMENT_BYTES, readStatementText } from "../lib/import/statement-text";
import { MoneyIoError } from "../lib/model";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { BankCheck } from "./bank-check";
import {
  AccountDialog,
  Amount,
  CategorySelect,
  MoneySelect,
  useCategoryDrafts,
} from "./money-forms";

type Step = "choose" | "map" | "preview" | "import" | "done";
const STEPS: readonly { id: Step; label: string }[] = [
  { id: "choose", label: "Choose file" },
  { id: "map", label: "Map columns" },
  { id: "preview", label: "Preview" },
  { id: "import", label: "Import" },
  { id: "done", label: "Done" },
];
/** A row of the preview, with what the person has settled in it, which another reading keeps. */
type Row = PreviewRow & { readonly own?: { readonly include?: true; readonly category?: true } };

/** Only selected rows count. Keep the exact precision of the statement, including sub-penny amounts. */
function SelectedTotals({ rows, currency }: { rows: readonly Row[]; currency: string }) {
  const totals = useMemo(() => {
    let incoming = "0";
    let outgoing = "0";
    for (const { include, row } of rows) {
      if (!include) continue;
      if (row.amount.startsWith("-")) outgoing = addAmounts(outgoing, row.amount);
      else incoming = addAmounts(incoming, row.amount);
    }
    return [
      ["Money in", incoming],
      ["Money out", outgoing.replace(/^-/, "")],
      ["Net change", addAmounts(incoming, outgoing)],
    ] as const;
  }, [rows]);
  return (
    <section aria-label="Selected totals" aria-live="polite" aria-atomic="true">
      <dl className="mon-import-totals">
        {totals.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Amount amount={value} currency={currency} signed={label === "Net change"} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
/** What went wrong while a file was read, and whether the same file can work another time. */
const problemOf = (failure: unknown, fallback: string) =>
  failure instanceof TypeError || failure instanceof MoneyIoError
    ? { text: "Money couldn't reach your pod. Check your connection and try again.", again: true }
    : { text: failure instanceof Error ? failure.message : fallback, again: false };
const list = new Intl.ListFormat("en-GB");
const transactionsText = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "transaction" : "transactions"}`;
const dateQuestion = ({ unclear }: DateFormatError) =>
  unclear
    ? `Is ${unclear.written} ${formatDay(unclear.dayFirst)} or ${formatDay(unclear.monthFirst)}? Choose the format that is right.`
    : "These dates couldn't be read. Choose their format, or another date column.";
const amountQuestion = ({ unclear }: AmountFormatError) =>
  `Is ${unclear.written} ${unclear.point} or ${unclear.comma}? Choose the separator that is right.`;
export function ImportScreen() {
  const money = useMoney();
  const { balances } = useIncompleteFigures();
  const params = useSearchParams();
  const [accountId, setAccountId] = useState(
    params.get("account") ?? money.accounts.find(isOpen)?.id ?? "",
  );
  // A closed account takes nothing new.
  const accounts = money.accounts.filter(isOpen);
  const account = accounts.find((a) => a.id === accountId);
  const names = accountNames(money.accounts);
  const [step, setStep] = useState<Step>("choose");
  const drafts = useCategoryDrafts();
  useEffect(() => (drafts.editing ? warnBeforeLeaving() : undefined), [drafts.editing]);
  const [add, setAdd] = useState(false);
  const [file, setFile] = useState<{
    source: File;
    name: string;
    text: string;
    format: "csv" | "ofx";
  }>();
  /** What a bank's own layout held, when it was read without matching columns. */
  const [bank, setBank] = useState<Extract<BankFile, { kind: "bank" }>["statement"]>();
  const [answers, setAnswers] = useState<StatementAnswers>({});
  const [partKey, setPartKey] = useState<string>();
  /** The columns have to be matched, or somebody wants to look at them. */
  const [matching, setMatching] = useState(false);
  const [balanceColumn, setBalanceColumn] = useState("none");
  const [mapping, setMapping] = useState<Mapping>();
  /** A column of a bank's file that may say which way money went. */
  const [unclear, setUnclear] = useState<string>();
  /** What signs alone say of the file's directions, and what is settled about them. */
  const [signs, setSigns] = useState<Pick<BankFile, "bySign" | "minus">>({});
  const [direction, setDirection] = useState<"accepted" | "changed">();
  const [options, setOptions] = useState<CsvOptions>({
    columns: { date: 0, description: 1, amount: 2 },
  });
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState("");
  /** Does again what failed, when that can help; otherwise another file has to be chosen. */
  const [retry, setRetry] = useState<() => void>();
  const [dateProblem, setDateProblem] = useState("");
  const [amountProblem, setAmountProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [made, setMade] = useState<FinishedImport>();
  const [undone, setUndone] = useState<UndoneImport>();
  const [recover, setRecover] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    // The button that was pressed went with its step; its heading says which one is next.
    heading.current?.focus();
  }, [step]);
  const generation = useRef(0);
  const reviewed = useRef<number | null>(null);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  /** The file that is being read, for as long as it isn't shown. */
  const reading = useRef<File | undefined>(undefined);
  /** The pod as the preview read it, so that turning money round doesn't read it all again. */
  const looked = useRef<MoneyClient>(money.session);
  const invalidate = (keepRows = false) => {
    generation.current++;
    reviewed.current = null;
    reading.current = undefined;
    if (!keepRows) {
      setRows([]);
      setDirection(undefined);
    }
    setRecover(false);
    setError("");
    setRetry(undefined);
    setDateProblem("");
    setAmountProblem("");
    setBusy(false);
  };
  /** Of a file with several accounts, the rows for this one, when the file names it. */
  const rowsOf = (next: CsvOptions, from: Mapping | undefined, id: string): CsvOptions => {
    const { only: _only, ...rest } = next;
    const name = names.get(id);
    return from && name && from.fileAccounts.length > 1 && from.fileAccounts.includes(name)
      ? { ...rest, only: { column: from.accountColumn, value: name } }
      : rest;
  };
  const part =
    bank &&
    account &&
    (bank.parts.find(({ key }) => key === partKey) ??
      usualPart(bank.parts, {
        label: names.get(account.id) ?? account.label,
        currency: account.currency,
      }));
  const text = part?.text ?? file?.text ?? "";
  /** Works out what a file is; what it leaves open is asked on this step or at the columns. */
  const identify = async (source: File, contents: string, id: string, given: StatementAnswers) => {
    const found = await readBankFile(
      money.session,
      source,
      contents,
      id,
      money.transactions,
      given,
    );
    return () => {
      setAnswers(given);
      setSigns({ bySign: found.bySign ?? false, minus: found.minus });
      if (found.kind === "bank") {
        setBank(found.statement);
        setUnclear(found.unclear);
        setMapping(undefined);
        setMatching(false);
        setOptions(found.options);
        return;
      }
      const { mapping: suggested, sure } = found;
      const next = rowsOf(suggested.options, suggested, id);
      setBank(undefined);
      setUnclear(suggested.unclear);
      setMapping(suggested);
      setOptions(next);
      setMatching(!sure || (suggested.fileAccounts.length > 1 && !next.only));
      setBalanceColumn(suggested.balanceColumn >= 0 ? String(suggested.balanceColumn) : "none");
    };
  };
  const cantRead = (failure: unknown, source: File, id: string) => {
    const { text: problem, again } = problemOf(failure, "Couldn't read this statement");
    setError(problem);
    setRetry(again ? () => () => void readFile(source, id) : undefined);
    // Choosing the same file once more has to count as a choice.
    if (fileInput.current) fileInput.current.value = "";
  };
  /** Reads the chosen file again, for another account or with an answer it needed. */
  const reread = async (id: string, given: StatementAnswers) => {
    if (file?.format !== "csv") return;
    const request = generation.current;
    setBusy(true);
    try {
      const show = await identify(file.source, file.text, id, given);
      if (request === generation.current) show();
    } catch (failure) {
      if (request !== generation.current) return;
      // What was read for the account before says nothing about this one.
      setFile(undefined);
      setMapping(undefined);
      setBank(undefined);
      setUnclear(undefined);
      setSigns({});
      cantRead(failure, file.source, id);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const chooseAccount = (id: string) => {
    const unread = reading.current;
    invalidate();
    setAccountId(id);
    setPartKey(undefined);
    if (unread) void readFile(unread, id);
    else void reread(id, answers);
  };
  const answer = (change: StatementAnswers) => {
    invalidate();
    void reread(accountId, { ...answers, ...change });
  };
  const changeOptions = (next: CsvOptions) => {
    invalidate();
    setOptions(next);
  };
  const back = (next: Step) => {
    invalidate();
    setStep(next);
  };
  const readFile = async (chosen: File | undefined, id = accountId) => {
    if (!chosen) return;
    invalidate();
    reading.current = chosen;
    const request = generation.current;
    setStep("choose");
    setFile(undefined);
    setMapping(undefined);
    setBank(undefined);
    setUnclear(undefined);
    setSigns({});
    setPartKey(undefined);
    setMatching(false);
    setBusy(true);
    try {
      if (chosen.size > MAX_STATEMENT_BYTES)
        throw new Error("Choose a statement smaller than 10 MiB.");
      const text = await readStatementText(chosen);
      if (request !== generation.current) return;
      const format = detectFormat(chosen.name, text);
      const show = format === "csv" && (await identify(chosen, text, id, {}));
      if (request !== generation.current) return;
      reading.current = undefined;
      setRecover(false);
      setFile({ source: chosen, name: chosen.name, text, format });
      if (show) show();
    } catch (failure) {
      if (request !== generation.current) return;
      setFile(undefined);
      cantRead(failure, chosen, id);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const preview = async (chosen: CsvOptions = options, keep = false) => {
    if (!account || !file || (bank && !part)) return;
    if (part?.currency && part.currency !== account.currency) {
      setError(
        `These payments are in ${part.currency} and ${account.label} is in ${account.currency}. Choose or create an account in ${part.currency}.`,
      );
      return;
    }
    invalidate(keep);
    const request = generation.current;
    setBusy(true);
    if (!keep) looked.current = readOnce(money.session);
    const client = looked.current;
    try {
      const rules = importRules(money.rules, money.categories);
      const saved = await recoveryPreview(
        client,
        account.id,
        account.currency,
        text,
        file.format,
        chosen.only,
      );
      if (request !== generation.current) return;
      const result =
        saved ??
        (part
          ? await previewPart(client, account.id, account.currency, part, chosen, rules)
          : await previewImport(
              client,
              account.id,
              account.currency,
              text,
              file.format,
              chosen,
              rules,
            ));
      if (request !== generation.current) return;
      setRecover(saved !== undefined);
      if (!result.length)
        throw new Error("This statement has no transactions. Choose another file.");
      // What was settled while this was worked out counts too.
      setRows((current) =>
        result.map((row, index) => {
          const { own, include, category } = (keep && current[index]) || {};
          return {
            ...row,
            ...(own && { own }),
            ...(own?.include && include !== undefined && { include }),
            ...(own?.category && { category, suggested: false }),
          };
        }),
      );
      reviewed.current = request;
      setStep("preview");
    } catch (failure) {
      if (request !== generation.current) return;
      // Trying again can't answer this one, so it is asked where it can be answered.
      if (failure instanceof DateFormatError || failure instanceof AmountFormatError) {
        setMatching(true);
        setStep("map");
        if (failure instanceof DateFormatError) setDateProblem(dateQuestion(failure));
        else setAmountProblem(amountQuestion(failure));
      } else {
        const { text: problem, again } = problemOf(failure, "Couldn't parse this statement");
        setError(problem);
        setRetry(again ? () => () => void preview(chosen, keep) : undefined);
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const mappedRows = (options.hasHeader === false ? mapping?.rows : mapping?.rows.slice(1))?.filter(
    (row) => !options.only || cellText(row[options.only.column] ?? "") === options.only.value,
  );
  const transferColumn = options.hasHeader === false ? -1 : (mapping?.transferColumn ?? -1);
  const transfers = mappedRows?.filter((row) => Boolean(row[transferColumn]?.trim())).length ?? 0;
  const transferHint = transfers > 0 && (
    <p className="mon-hint">
      {transfers === 1 ? "1 row is one side" : `${transfers.toLocaleString()} rows are sides`} of
      transfers between your accounts. They come in as ordinary payments, so they count as spending
      or money in.
    </p>
  );
  const signHint = unclear !== undefined && (
    <p className="mon-hint">
      {unclear ? `“${unclear}”` : "A column without a name"} may say which payments are money in and
      which are money out. Check that they come in the right way round.
    </p>
  );
  const received = rows.filter(({ row }) => !row.amount.startsWith("-")).length;
  const paidOut = rows.length - received;
  const doubted =
    unclear === undefined
      ? directionHint(
          rows.map(({ row }) => row),
          signs,
          options,
        )
      : undefined;
  // Card statements often count spending as positive, and nothing in the file tells.
  const cardHint = doubted && (
    <p className="mon-hint">
      {doubted === "received"
        ? `${received === 1 ? "1 row comes" : `${received.toLocaleString()} rows come`} in as money received. Did you spend it instead?`
        : `${paidOut === 1 ? "1 row comes" : `${paidOut.toLocaleString()} rows come`} in as money out. Was it paid into this account, for example to pay off a card?`}
    </p>
  );
  const checkDirection =
    file?.format === "csv" &&
    !recover &&
    direction !== "changed" &&
    (unclear !== undefined || doubted !== undefined);
  const unsorted = rows.filter((row) => row.include && !row.category).length;
  /** What was just imported and still has no category, as the ledger has it now. */
  const imported = new Set(made?.transactions.map((row) => row.id));
  const toSort = undone
    ? 0
    : money.transactions.filter(
        (row) =>
          imported.has(row.id) &&
          matchesFilters(row, { category: "uncategorised" }, money.categories),
      ).length;
  const steps = STEPS.filter(({ id }) => id !== "map" || matching);
  const active = steps.findIndex(({ id }) => id === step);
  /** The names of the columns that were found, to say what was read. */
  const readFrom =
    file?.format === "csv" && !bank && mapping && options.hasHeader !== false
      ? [
          ...new Set(
            [
              options.columns.date,
              options.columns.description,
              options.columns.amount,
              options.columns.marker,
              options.columns.debit,
              options.columns.credit,
            ].flatMap((column) =>
              column === undefined
                ? []
                : [mapping.headers[columnAt(mapping.headers, column)]?.trim() ?? ""],
            ),
          ),
        ].filter(Boolean)
      : [];
  const flip = (turned: boolean) => {
    const { flip: _flip, ...rest } = options;
    const next = turned ? { ...rest, flip: true } : rest;
    setDirection("changed");
    setOptions(next);
    void preview(next, true);
  };
  const columnOptions = (optional: boolean) => [
    ...(optional ? [{ value: "none", label: "Not mapped" }] : []),
    ...(mapping?.headers ?? []).map((label, index) => ({
      value: String(index),
      label: options.hasHeader === false ? `Column ${index + 1}` : label,
    })),
  ];
  const mapColumn = (key: keyof CsvOptions["columns"], value: string) => {
    const { unmarked: _unmarked, ...rest } = options;
    const columns = { ...options.columns };
    if (value === "none") delete columns[key];
    else columns[key] = Number(value);
    if (key === "amount" && value !== "none") {
      delete columns.debit;
      delete columns.credit;
      if (mapping) {
        const checked = directionMapping(mapping.rows, { ...rest, columns });
        const marker = checked.options.columns.marker;
        setUnclear(
          checked.doubted ??
            (marker === undefined ? undefined : mapping.headers[columnAt(mapping.headers, marker)]),
        );
        setSigns({ bySign: marker === undefined });
        // Keep an explicit choice made in the column picker.
        if (columns.marker === undefined && !options.unmarked)
          return changeOptions(checked.options);
      }
    }
    if (key === "amount" && value === "none") delete columns.marker;
    if ((key === "debit" || key === "credit") && value !== "none") {
      delete columns.amount;
      delete columns.marker;
      setUnclear(undefined);
      setSigns({});
    }
    // Without the column that was found for it, next month's file is read the same way.
    const unmarked = key === "marker" ? value === "none" : options.unmarked;
    changeOptions({ ...rest, columns, ...(unmarked && { unmarked }) });
  };
  return (
    <>
      <header className="mon-heading">
        <div>
          <h1>Import a statement</h1>
          <p className="mon-subtitle">Bring in a CSV, OFX or QFX file from your bank.</p>
        </div>
      </header>
      {money.rulesProblem && (
        <p className="mon-rules-warning" role="status">
          Your rules couldn&apos;t be {money.rulesProblem === "invalid" ? "read" : "loaded"}, so
          this import files transactions by category name instead. Check the preview, or{" "}
          <Link href="/money/rules">review your rules</Link> first.
        </p>
      )}
      <ol className="mon-steps" aria-label="Import steps">
        {steps.map(({ label }, index) => (
          <li key={label} aria-current={active === index ? "step" : undefined}>
            <span>{index < active ? <Check size={16} aria-hidden="true" /> : index + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <section className="mon-panel mon-import-panel">
        <h2 ref={heading} tabIndex={-1}>
          {steps[active]?.label}
        </h2>
        {error && (
          <div role="alert" className="mon-inline-error">
            <p>{error}</p>
            <Button
              variant="outline"
              disabled={drafts.editing}
              onClick={() => {
                setError("");
                if (retry) retry();
                else if (step === "map" || step === "preview") void preview();
                else fileInput.current?.click();
              }}
            >
              {retry || step !== "choose" ? "Retry" : "Choose another file"}
            </Button>
          </div>
        )}
        {step === "choose" && !accounts.length ? (
          <EmptyState
            title="No account to import into yet"
            body="Create an account to bring its transactions into Money from a statement."
            primaryAction={<Button onClick={() => setAdd(true)}>Create an account</Button>}
          />
        ) : (
          step === "choose" && (
            <>
              <div className="mon-filter-row">
                <MoneySelect
                  label="Import into account"
                  value={accountId}
                  onChange={chooseAccount}
                  options={accounts.map((a) => ({
                    value: a.id,
                    // As in a file downloaded from here, so that two of one name can be told apart.
                    label: `${names.get(a.id)} · ${a.currency}`,
                  }))}
                />
                <Button variant="outline" onClick={() => setAdd(true)}>
                  Create an account
                </Button>
              </div>
              <DropZoneOverlay
                folderName="Money"
                onFiles={(files) => {
                  if (files.files.length !== 1) {
                    setError("Choose one statement at a time.");
                    return;
                  }
                  return readFile(files.files[0]?.file);
                }}
              >
                <div className="mon-drop">
                  <FileUp size={36} aria-hidden="true" />
                  <p>Drop a statement here</p>
                  <span className="mon-hint">CSV, OFX or QFX · up to 10 MiB</span>
                  <label className="mon-file-picker">
                    <input
                      ref={fileInput}
                      aria-label="Statement file"
                      type="file"
                      accept=".csv,.tsv,.ofx,.qfx,.pdf,text/csv"
                      onChange={(event) => void readFile(event.target.files?.[0])}
                    />
                  </label>
                </div>
              </DropZoneOverlay>
              {file && (
                <p role="status">
                  {file.name} · {file.format.toUpperCase()} ready
                </p>
              )}
              {bank?.questions?.dateOrder && (
                <MoneySelect
                  label="How are the dates written?"
                  placeholder="Choose what is right"
                  value={answers.dateOrder ?? ""}
                  onChange={(value) =>
                    answer({ dateOrder: value as NonNullable<StatementAnswers["dateOrder"]> })
                  }
                  options={(["day-first", "month-first"] as const).map((order) => ({
                    value: order,
                    label: `${bank.questions?.dateOrder?.[0]?.raw} is ${formatDay(bank.questions?.dateOrder?.[0]?.readings[order] as string)}`,
                  }))}
                />
              )}
              {bank?.questions?.decimal && (
                <MoneySelect
                  label="How are the amounts written?"
                  placeholder="Choose what is right"
                  value={answers.decimal ?? ""}
                  onChange={(value) =>
                    answer({ decimal: value as NonNullable<StatementAnswers["decimal"]> })
                  }
                  options={([".", ","] as const).map((mark) => ({
                    value: mark,
                    label: `${bank.questions?.decimal?.[0]?.raw} is ${bank.questions?.decimal?.[0]?.readings[mark]}`,
                  }))}
                />
              )}
              {bank && bank.parts.length > 1 && (
                <>
                  <MoneySelect
                    label="Rows to import"
                    value={part?.key ?? ""}
                    placeholder="Choose the account"
                    onChange={(key) => {
                      invalidate();
                      setPartKey(key);
                    }}
                    options={bank.parts.map(
                      ({ key, account: own, suggestedName, rows: count }) => ({
                        value: key,
                        label: `${own ?? suggestedName} · ${transactionsText(count)}`,
                      }),
                    )}
                  />
                  <p className="mon-hint">
                    This file covers {bank.parts.length} accounts. Import it again for each of the
                    others.
                  </p>
                </>
              )}
              {busy && <LoadingSkeleton preset="list" label="Reading statement" />}
              <div className="mon-wizard-actions">
                <Button
                  disabled={!file || !account || busy || Boolean(bank && !part)}
                  onClick={() => {
                    if (matching) setStep("map");
                    else void preview();
                  }}
                >
                  Continue
                </Button>
              </div>
            </>
          )
        )}
        {step === "map" && mapping && (
          <>
            <p className="mon-hint">
              Match the columns in {file?.name}. Use either a signed amount, or debit and credit
              columns.
            </p>
            <label className="mon-checkbox-label">
              <input
                type="checkbox"
                checked={options.hasHeader !== false}
                onChange={(e) => changeOptions({ ...options, hasHeader: e.target.checked })}
              />
              First row contains column names
            </label>
            <div className="mon-mapping-grid">
              {(
                ["date", "description", "amount", "marker", "debit", "credit", "currency"] as const
              ).map((key) => (
                <MoneySelect
                  key={key}
                  label={
                    {
                      date: "Date column",
                      description: "Description / payee column",
                      amount: "Amount column",
                      marker: "Column that says debit or credit",
                      debit: "Debit column",
                      credit: "Credit column",
                      currency: "Currency column",
                    }[key]
                  }
                  value={options.columns[key] === undefined ? "none" : String(options.columns[key])}
                  onChange={(value) => mapColumn(key, value)}
                  options={columnOptions(key !== "date" && key !== "description")}
                />
              ))}
              <MoneySelect
                label="Balance column (optional)"
                value={balanceColumn}
                onChange={(value) => {
                  invalidate();
                  setBalanceColumn(value);
                }}
                options={columnOptions(true)}
              />
              <MoneySelect
                label="Date format"
                error={dateProblem}
                value={options.dateFormat ?? "auto"}
                onChange={(value) =>
                  changeOptions({
                    ...(({ dateFormat: _dateFormat, ...rest }) => rest)(options),
                    ...(value === "auto" ? {} : { dateFormat: value as DateFormat }),
                  })
                }
                options={[
                  { value: "auto", label: "Detect automatically" },
                  { value: "YYYY-MM-DD", label: "YYYY-MM-DD" },
                  { value: "DD/MM/YYYY", label: "DD/MM/YYYY" },
                  { value: "MM/DD/YYYY", label: "MM/DD/YYYY" },
                ]}
              />
              <MoneySelect
                label="Decimal separator"
                error={amountProblem}
                value={options.decimalSeparator ?? "auto"}
                onChange={(value) =>
                  changeOptions({
                    ...(({ decimalSeparator: _separator, ...rest }) => rest)(options),
                    ...(value === "auto" ? {} : { decimalSeparator: value as "." | "," }),
                  })
                }
                options={[
                  { value: "auto", label: "Detect automatically" },
                  { value: ".", label: "Point (12.50)" },
                  { value: ",", label: "Comma (12,50)" },
                ]}
              />
            </div>
            {mapping.fileAccounts.length > 1 && options.hasHeader !== false && (
              <>
                <MoneySelect
                  label="Rows to import"
                  value={options.only ? `=${options.only.value}` : "all"}
                  onChange={(value) => {
                    const { only: _only, ...rest } = options;
                    changeOptions(
                      value === "all"
                        ? rest
                        : {
                            ...rest,
                            only: { column: mapping.accountColumn, value: value.slice(1) },
                          },
                    );
                  }}
                  options={[
                    { value: "all", label: "All rows" },
                    ...mapping.fileAccounts.map((name) => ({
                      value: `=${name}`,
                      label: `Only ${name}`,
                    })),
                  ]}
                />
                <p className="mon-hint">
                  This file covers {mapping.fileAccounts.length} accounts. What you import now all
                  goes into {account?.label}; import the file again for another account.
                </p>
              </>
            )}
            {transferHint}
            {signHint}
            <h3>Sample preview</h3>
            {balanceColumn !== "none" && (
              <p className="mon-hint">
                Source balances are shown for reference. The ledger calculates running balances from
                your opening balance.
              </p>
            )}
            <table className="mon-simple-table mon-map-sample">
              <caption className="sr-only">Mapped sample rows</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Payee / description</th>
                  <th>Amount / debit</th>
                  <th>Credit</th>
                  {balanceColumn !== "none" && <th>Source balance</th>}
                </tr>
              </thead>
              <tbody>
                {mappedRows?.slice(0, 3).map((row, index) => (
                  <tr key={String(index)}>
                    <td>{row[Number(options.columns.date)]}</td>
                    <td>{row[Number(options.columns.description)]}</td>
                    <td>{row[Number(options.columns.amount ?? options.columns.debit)]}</td>
                    <td>
                      {options.columns.credit === undefined
                        ? "—"
                        : row[Number(options.columns.credit)]}
                    </td>
                    {balanceColumn !== "none" && <td>{row[Number(balanceColumn)]}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mon-wizard-actions">
              <Button variant="outline" onClick={() => back("choose")}>
                Back
              </Button>
              <Button onClick={() => void preview()} disabled={busy}>
                {busy ? "Preparing preview…" : "Preview transactions"}
              </Button>
            </div>
          </>
        )}
        {step === "preview" && (
          <>
            <p role="status">
              {rows.filter((row) => row.include).length} of {rows.length} transactions selected ·{" "}
              {rows.filter((row) => row.duplicate).length} possible duplicates
            </p>
            {account && <SelectedTotals rows={rows} currency={account.currency} />}
            <p className="mon-hint">
              {rows.some((row) => row.duplicate) && "Possible duplicates are excluded by default. "}
              Review categories before importing into {account?.label}.
            </p>
            {readFrom.length > 0 && !recover && (
              <p className="mon-hint mon-read-from">
                Read from the {readFrom.length === 1 ? "column" : "columns"} {list.format(readFrom)}
                {options.only && `, only the rows of ${options.only.value}`}.{" "}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={drafts.editing}
                  onClick={() => {
                    setMatching(true);
                    back("map");
                  }}
                >
                  Change columns
                </Button>
              </p>
            )}
            {!recover && transferHint}
            {!recover && signHint}
            {checkDirection && cardHint}
            {bank && bank.skipped > 0 && (
              <p className="mon-hint">
                {bank.skipped === 1 ? "1 line was" : `${bank.skipped.toLocaleString()} lines were`}{" "}
                left out: pending, or without a date or an amount.
              </p>
            )}
            {file?.format === "csv" && !recover && (
              <label className="mon-checkbox-label">
                <input
                  type="checkbox"
                  checked={options.flip ?? false}
                  disabled={drafts.editing}
                  aria-disabled={busy || drafts.editing}
                  onChange={(event) => {
                    // Not disabled meanwhile, as that would leave the keyboard nowhere.
                    if (!busy) flip(event.target.checked);
                  }}
                />
                Money in and money out are the wrong way round
              </label>
            )}
            {rows.some((row) => row.include && row.suggested) && (
              <p className="mon-hint">
                Categories marked Suggested are guesses from the payment&apos;s text. Change any
                that are wrong.
              </p>
            )}
            {unsorted > 0 && !recover && (
              <p className="mon-hint">
                {transactionsText(unsorted)} will come in without a category. Choose one here, or
                sort them after the import.
              </p>
            )}
            {recover && (
              <p role="status" className="mon-hint">
                Resume uses your original mapping and row selection. Rows already saved stay
                unchanged.
              </p>
            )}
            <section
              className="mon-preview-list"
              aria-label="Statement preview, scroll to review all columns and rows"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need access to the scroll region.
              tabIndex={0}
            >
              <table className="mon-simple-table">
                <caption className="sr-only">Statement preview</caption>
                <thead>
                  <tr>
                    <th>Include</th>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((entry, index) => (
                    <tr key={entry.index} className={entry.duplicate ? "mon-duplicate" : ""}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Include ${entry.row.description}, row ${index + 1}`}
                          checked={entry.include}
                          disabled={recover}
                          onChange={(e) =>
                            setRows((current) =>
                              current.map((row, i) =>
                                i === index
                                  ? {
                                      ...row,
                                      include: e.target.checked,
                                      own: { ...row.own, include: true },
                                    }
                                  : row,
                              ),
                            )
                          }
                        />
                      </td>
                      <td>{formatDay(entry.row.date)}</td>
                      <td>
                        {entry.row.description}
                        {entry.duplicate && (
                          <span className="mon-duplicate-label">Possible duplicate</span>
                        )}
                      </td>
                      <td>
                        <CategorySelect
                          label={`Category for ${entry.row.description}, row ${index + 1}`}
                          value={entry.category}
                          drafts={recover ? undefined : drafts}
                          disabled={recover}
                          onChange={(value) =>
                            setRows((current) =>
                              current.map((row, i) =>
                                i === index
                                  ? {
                                      ...row,
                                      category: value,
                                      suggested: false,
                                      own: { ...row.own, category: true },
                                    }
                                  : row,
                              ),
                            )
                          }
                        />
                        {entry.suggested && <span className="mon-suggested-label">Suggested</span>}
                      </td>
                      <td>
                        <Amount
                          amount={entry.row.amount}
                          currency={account?.currency ?? "GBP"}
                          signed
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            {checkDirection && (
              <label className="mon-checkbox-label">
                <input
                  type="checkbox"
                  checked={direction === "accepted"}
                  onChange={(event) => setDirection(event.target.checked ? "accepted" : undefined)}
                />
                Money in and out look right
              </label>
            )}
            <div className="mon-wizard-actions">
              <Button
                variant="outline"
                disabled={drafts.editing}
                onClick={() => back(matching ? "map" : "choose")}
              >
                Back
              </Button>
              <Button
                disabled={
                  drafts.editing ||
                  (checkDirection && !direction) ||
                  (!recover && !rows.some((row) => row.include)) ||
                  money.saving ||
                  busy
                }
                onClick={async () => {
                  if (!file || !account || reviewed.current !== generation.current) return;
                  setStep("import");
                  setError("");
                  const saved = await money.mutate(async () => {
                    const result = await commitImport(
                      money.session,
                      account.id,
                      account.currency,
                      text,
                      file.format,
                      options,
                      rows,
                      (done, total) => setProgress({ done, total }),
                      recover,
                    );
                    setMade(result);
                    setUndone(undefined);
                  });
                  if (saved) setStep("done");
                  else {
                    setRecover(true);
                    setError(
                      "The import did not finish. Resume import to restore missing rows using the original mapping and selection. Transactions already saved will be kept. Completed statements cannot be imported again.",
                    );
                    setStep("preview");
                  }
                }}
              >
                {recover
                  ? "Resume import"
                  : `Import ${transactionsText(rows.filter((row) => row.include).length)}`}
              </Button>
            </div>
          </>
        )}
        {step === "import" && (
          <div
            className="mon-import-progress"
            role="status"
            aria-label="Saving statement"
            aria-live="polite"
          >
            <p>Saving statement and transactions…</p>
            <progress
              value={progress.done}
              max={Math.max(1, progress.total)}
              aria-label="Statement import progress"
            />
            <p>
              {progress.done} of {progress.total} months saved
            </p>
          </div>
        )}
        {step === "done" && (
          <div className="mon-import-done">
            <Check size={36} aria-hidden="true" />
            <h3>{undone ? "Import undone" : "Statement imported"}</h3>
            <p role="status">
              {undone
                ? `${transactionsText(undone.removed)} removed from ${account?.label}.`
                : `${transactionsText(made?.transactions.length ?? 0)} added to ${account?.label}.`}
              {!!undone?.kept &&
                ` ${transactionsText(undone.kept)} changed since the import, so ${undone.kept === 1 ? "it is" : "they are"} still there.`}
            </p>
            {!undone && <p className="mon-hint">The statement is saved with these transactions.</p>}
            {account && !undone && !balances && (
              <div className="mon-import-balance">
                <p>
                  Money now has{" "}
                  <Amount amount={account.currentBalance} currency={account.currency} /> in{" "}
                  {account.label}. Is that what your bank says?
                </p>
                <BankCheck account={account} />
              </div>
            )}
            <div className="mon-wizard-actions">
              {toSort > 0 && (
                <Button asChild>
                  <Link
                    href={`/money/transactions?category=uncategorised&account=${encodeURIComponent(accountId)}`}
                  >
                    Sort {toSort.toLocaleString()} without a category
                  </Link>
                </Button>
              )}
              <Button asChild variant={toSort > 0 ? "outline" : "default"}>
                <Link href={`/money/a/${encodeRef(accountId)}`}>View ledger</Link>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  back("choose");
                  setFile(undefined);
                  setBank(undefined);
                  setRows([]);
                }}
              >
                Import another statement
              </Button>
              {made && !undone && (
                <Button
                  variant="ghost"
                  disabled={money.saving}
                  onClick={() =>
                    void money.mutate(async () => {
                      setUndone(await undoImport(money.session, made));
                    })
                  }
                >
                  Undo this import
                </Button>
              )}
            </div>
          </div>
        )}
      </section>
      <AccountDialog open={add} onOpenChange={setAdd} onCreated={chooseAccount} />
    </>
  );
}
