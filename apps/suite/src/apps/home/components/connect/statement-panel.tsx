// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { BankCsvFormat } from "@jeswr/pod-connectors/adapters/bank-statements";
import { type Ref, useEffect, useId, useState } from "react";
import type { PodSession } from "../../../../lib/session/pod-session";
import { connectorErrorCopy } from "../../lib/connect/copy";
import type {
  Statement,
  StatementAccount,
  StatementPart,
  StatementTarget,
} from "../../lib/connect/statement";
import { fileWithSignal } from "./import-service";

/** The catalogue id whose files go into Money. */
export const BANK_STATEMENTS_ID = "bank-statements";

/** The four banks whose CSV layouts are known, and everything else. */
const BANKS: readonly { readonly value: BankCsvFormat | ""; readonly label: string }[] = [
  { value: "", label: "Another bank, or not sure" },
  { value: "hsbc-uk", label: "HSBC UK" },
  { value: "monzo", label: "Monzo" },
  { value: "revolut", label: "Revolut" },
  { value: "starling", label: "Starling" },
];
const NEW = "new";

interface PartChoice {
  readonly account: string;
  readonly key: string;
  readonly name: string;
  readonly balance: string;
  readonly currency: string;
}

const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayCopy = (date: string) => day.format(new Date(`${date}T00:00:00Z`));
const countCopy = (count: number) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? "transaction" : "transactions"}`;

type StatementLib = typeof import("../../lib/connect/statement");
type Loaded =
  | { readonly state: "reading" }
  | { readonly state: "failed"; readonly message: string }
  | {
      readonly state: "ready";
      readonly lib: StatementLib;
      readonly statement: Statement;
      readonly accounts: readonly StatementAccount[];
    };

/** Shows what is in a bank statement and asks which Money account it belongs to. */
export function StatementPanel({
  session,
  file,
  csvFormat,
  disabled,
  headingRef,
  onAdd,
  onCancel,
}: {
  session: PodSession;
  file: File;
  csvFormat?: BankCsvFormat | undefined;
  disabled: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onAdd: (targets: readonly StatementTarget[], skipped: number) => void;
  onCancel: () => void;
}) {
  const [bank, setBank] = useState<BankCsvFormat | "">(csvFormat ?? "");
  const [loaded, setLoaded] = useState<Loaded>({ state: "reading" });
  const [choices, setChoices] = useState<Readonly<Record<string, PartChoice>>>({});
  const [shown, setShown] = useState(false);
  const id = useId();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoaded({ state: "reading" });
    void (async () => {
      try {
        const lib = await import("../../lib/connect/statement");
        const statement = await lib.readStatement(fileWithSignal(file, signal), bank || undefined);
        const accounts = await lib.statementAccounts(
          session,
          new Date().toISOString().slice(0, 10),
        );
        if (signal.aborted) return;
        setChoices(
          Object.fromEntries(
            statement.parts.map((part) => [part.key, firstChoice(part, accounts)] as const),
          ),
        );
        setLoaded({ state: "ready", lib, statement, accounts });
      } catch (error) {
        if (!signal.aborted)
          setLoaded({ state: "failed", message: connectorErrorCopy(error, "bank statement") });
      }
    })();
    return () => controller.abort();
  }, [session, file, bank]);

  const bankSelect = (
    <div className="hm-connect-field">
      <label htmlFor={`${id}-bank`}>Bank</label>
      <select
        id={`${id}-bank`}
        value={bank}
        onChange={(event) =>
          setBank(BANKS.find(({ value }) => value === event.target.value)?.value ?? "")
        }
      >
        {BANKS.map(({ value, label }) => (
          <option key={label} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
  if (loaded.state === "reading")
    return (
      <div className="hm-connect-result">
        <h2 ref={headingRef} tabIndex={-1}>
          Your bank statement
        </h2>
        <p role="status">Reading {file.name}…</p>
      </div>
    );
  if (loaded.state === "failed")
    return (
      <div className="hm-connect-result">
        <h2 ref={headingRef} tabIndex={-1}>
          Your bank statement
        </h2>
        <p role="alert">{loaded.message}</p>
        {bankSelect}
        <button type="button" className="hm-connect-button hm-connect-secondary" onClick={onCancel}>
          Choose another file
        </button>
      </div>
    );
  const { lib, statement, accounts } = loaded;
  const { parts } = statement;
  const problemWith = (part: StatementPart) => {
    const choice = choices[part.key] as PartChoice;
    return choice.account === NEW
      ? lib.newAccountProblem(choice.name, choice.balance, part.currency ?? choice.currency)
      : undefined;
  };
  const total = parts.reduce((sum, part) => sum + part.rows, 0);
  return (
    <form
      className="hm-connect-result"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setShown(true);
        if (disabled || parts.some(problemWith)) return;
        onAdd(
          parts.map((part) => targetFor(part, choices[part.key] as PartChoice, accounts)),
          statement.skipped,
        );
      }}
    >
      <h2 ref={headingRef} tabIndex={-1}>
        Your bank statement
      </h2>
      <p>
        {countCopy(total)}
        {parts.length > 1 && ` in ${parts.length} accounts`}
      </p>
      {parts.map((part, index) => (
        <PartFields
          key={part.key}
          id={`${id}-${index}`}
          part={part}
          alone={parts.length === 1}
          choice={choices[part.key] as PartChoice}
          accounts={accounts}
          currencies={lib.STATEMENT_CURRENCIES}
          problem={shown ? problemWith(part) : undefined}
          onChange={(change) =>
            setChoices((current) => ({
              ...current,
              [part.key]: { ...(current[part.key] as PartChoice), ...change },
            }))
          }
        />
      ))}
      <details>
        <summary>Does something look wrong?</summary>
        <p>Choose your bank if the dates, amounts or account don't match your statement.</p>
        {bankSelect}
      </details>
      <div className="hm-connect-actions">
        <button type="submit" className="hm-connect-button" disabled={disabled}>
          Add {countCopy(total)}
        </button>
        <button type="button" className="hm-connect-button hm-connect-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Suggest the account with the same name, so the next statement lands beside the last one. */
function firstChoice(part: StatementPart, accounts: readonly StatementAccount[]): PartChoice {
  const same = fitting(part, accounts).find(({ label }) => label === part.suggestedName);
  return {
    account: same?.id ?? NEW,
    key: crypto.randomUUID(),
    name: part.suggestedName,
    balance: "",
    currency: "",
  };
}
const fitting = (part: StatementPart, accounts: readonly StatementAccount[]) =>
  accounts.filter(({ currency }) => !part.currency || currency === part.currency);

function targetFor(
  part: StatementPart,
  choice: PartChoice,
  accounts: readonly StatementAccount[],
): StatementTarget {
  const existing = accounts.find(({ id }) => id === choice.account);
  return existing
    ? { part, currency: existing.currency, account: { kind: "existing", id: existing.id } }
    : {
        part,
        currency: part.currency ?? choice.currency,
        account: {
          kind: "new",
          key: choice.key,
          name: choice.name,
          openingBalance: choice.balance,
        },
      };
}

function PartFields({
  id,
  part,
  alone,
  choice,
  accounts,
  currencies,
  problem,
  onChange,
}: {
  id: string;
  part: StatementPart;
  alone: boolean;
  choice: PartChoice;
  accounts: readonly StatementAccount[];
  currencies: readonly string[];
  problem: string | undefined;
  onChange: (change: Partial<PartChoice>) => void;
}) {
  const described = problem ? { "aria-describedby": `${id}-problem` } : {};
  return (
    <fieldset className="hm-connect-part">
      <legend>{alone ? "Where it goes" : part.suggestedName}</legend>
      <p>
        {!alone && `${countCopy(part.rows)}, `}
        {part.from === part.to
          ? dayCopy(part.from)
          : `${dayCopy(part.from)} to ${dayCopy(part.to)}`}
      </p>
      <div className="hm-connect-field">
        <label htmlFor={`${id}-account`}>Account in Money</label>
        <select
          id={`${id}-account`}
          value={choice.account}
          onChange={(event) => onChange({ account: event.target.value })}
        >
          <option value={NEW}>New account</option>
          {fitting(part, accounts).map((account) => (
            <option key={account.id} value={account.id}>
              {account.label} ({account.currency})
            </option>
          ))}
        </select>
      </div>
      {choice.account === NEW && (
        <>
          <div className="hm-connect-field">
            <label htmlFor={`${id}-name`}>Account name</label>
            <input
              id={`${id}-name`}
              value={choice.name}
              autoComplete="off"
              maxLength={80}
              {...described}
              onChange={(event) => onChange({ name: event.target.value })}
            />
          </div>
          {!part.currency && (
            <div className="hm-connect-field">
              <label htmlFor={`${id}-currency`}>Currency</label>
              <select
                id={`${id}-currency`}
                value={choice.currency}
                {...described}
                onChange={(event) => onChange({ currency: event.target.value })}
              >
                <option value="" disabled>
                  Choose a currency
                </option>
                {currencies.map((currency) => (
                  <option key={currency}>{currency}</option>
                ))}
              </select>
            </div>
          )}
          <div className="hm-connect-field">
            <label htmlFor={`${id}-balance`}>Balance before the first transaction (optional)</label>
            <input
              id={`${id}-balance`}
              inputMode="decimal"
              autoComplete="off"
              value={choice.balance}
              {...described}
              onChange={(event) => onChange({ balance: event.target.value })}
            />
          </div>
        </>
      )}
      <p id={`${id}-problem`} className="hm-connect-problem" role="alert">
        {problem ?? ""}
      </p>
    </fieldset>
  );
}
