// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { detectExport, type ExportMatch } from "@jeswr/pod-connectors";
import type { BankCsvFormat } from "@jeswr/pod-connectors/adapters/bank-statements";
import { type Ref, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PodSession } from "../../../../lib/session/pod-session";
import { connectorErrorCopy, listCopy } from "../../lib/connect/copy";
import type {
  FiledPart,
  Statement,
  StatementAccount,
  StatementAnswers,
  StatementFiling,
  StatementHolder,
  StatementPart,
  StatementRow,
  StatementTarget,
} from "../../lib/connect/statement";
import { type OpenedFile, openMatched } from "./import-service";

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
/** The choice "same as another part of this download"; the rest is that part's id. */
const SAME = "same:";

interface PartChoice {
  readonly account: string;
  readonly key: string;
  readonly name: string;
  readonly balance: string;
  readonly currency: string;
  /** The person set something here, so a new suggestion never changes it. */
  readonly touched?: boolean;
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
const plainNumber = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
/** Money in is marked too: a sign the wrong way round has to be easy to see. */
function amountCopy(amount: string, currency: string | undefined) {
  const value = Math.abs(Number(amount));
  const text = currency
    ? new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value)
    : plainNumber.format(value);
  return `${amount.startsWith("-") ? "−" : "+"}${text}`;
}

type StatementLib = typeof import("../../lib/connect/statement");
interface ReadFile extends OpenedFile {
  /** Its place in the download, as a stable key. */
  readonly id: string;
  readonly csvFormat: BankCsvFormat | undefined;
  readonly answers: StatementAnswers;
  readonly statement?: Statement;
  /** Why there is no statement. */
  readonly problem?: string;
}
/** One account of one file, with an id that is unique in the whole download. */
interface Placed {
  readonly id: string;
  readonly file: number;
  readonly part: StatementPart;
  readonly holder: StatementHolder | undefined;
  /** What Money will file its transactions under. */
  readonly filed: FiledPart;
}
interface Ready {
  readonly state: "ready";
  readonly lib: StatementLib;
  readonly files: readonly ReadFile[];
  readonly placed: readonly Placed[];
  readonly accounts: readonly StatementAccount[];
  readonly filing: StatementFiling;
}
type Loaded =
  | { readonly state: "reading" }
  | { readonly state: "failed"; readonly message: string }
  | Ready;

async function readFile(
  lib: StatementLib,
  { id, name, file }: OpenedFile & Pick<ReadFile, "id">,
  csvFormat: BankCsvFormat | undefined,
  answers: StatementAnswers,
): Promise<ReadFile> {
  const read = { id, name, file, csvFormat, answers };
  try {
    return { ...read, statement: await lib.readStatement(file, csvFormat, answers) };
  } catch (error) {
    return { ...read, problem: connectorErrorCopy(error, "bank statement") };
  }
}
const placeParts = (
  lib: StatementLib,
  session: PodSession,
  files: readonly ReadFile[],
  filing: StatementFiling,
) =>
  Promise.all(
    files.flatMap(({ statement }, file) =>
      (statement?.parts ?? []).map(
        async (part): Promise<Placed> => ({
          id: `${file}:${part.key}`,
          file,
          part,
          holder: await lib.statementHolder(session, part.text),
          filed: lib.filedPart(part, filing),
        }),
      ),
    ),
  );

/** The first thing to put right can be far above the button, so take the person to it. */
function focusFirstProblem(form: HTMLFormElement) {
  const problem = [...form.querySelectorAll(".hm-connect-problem")].find((one) => one.textContent);
  problem?.closest("fieldset")?.querySelector<HTMLElement>("input, select")?.focus();
}

/** Shows what is in a download of bank statements and asks which Money accounts it belongs to. */
export function StatementPanel({
  session,
  file,
  match,
  disabled,
  headingRef,
  onAdd,
  onCancel,
}: {
  session: PodSession;
  file: File;
  match: ExportMatch;
  disabled: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onAdd: (targets: readonly StatementTarget[], skipped: number) => void;
  onCancel: () => void;
}) {
  const [bank, setBank] = useState<BankCsvFormat | "">(match.csvFormat ?? "");
  const [loaded, setLoaded] = useState<Loaded>({ state: "reading" });
  const [choices, setChoices] = useState<Readonly<Record<string, PartChoice>>>({});
  const [shown, setShown] = useState(false);
  const newest = useRef(0);
  const id = useId();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    newest.current++;
    setLoaded({ state: "reading" });
    void (async () => {
      try {
        const lib = await import("../../lib/connect/statement");
        const opened = await openMatched(file, match, signal);
        const files: ReadFile[] = [];
        for (const [index, one] of opened.entries()) {
          signal.throwIfAborted();
          // Each file of a ZIP can come from another bank, so each is recognised by itself.
          const found =
            opened.length > 1 && !bank ? await detectExport(one.file, signal) : undefined;
          const csvFormat =
            bank || (found?.kind === "recognised" ? found.match.csvFormat : undefined);
          files.push(await readFile(lib, { ...one, id: `${index}` }, csvFormat, {}));
        }
        if (files.every(({ statement }) => !statement)) {
          if (!signal.aborted) setLoaded({ state: "failed", message: files[0]?.problem as string });
          return;
        }
        const filing = await lib.statementFiling(session);
        const placed = await placeParts(lib, session, files, filing);
        const accounts = await lib.statementAccounts(
          session,
          new Date().toISOString().slice(0, 10),
        );
        if (signal.aborted) return;
        setChoices(firstChoices(placed, accounts));
        setLoaded({ state: "ready", lib, files, placed, accounts, filing });
      } catch (error) {
        if (!signal.aborted)
          setLoaded({ state: "failed", message: connectorErrorCopy(error, "bank statement") });
      }
    })();
    return () => controller.abort();
  }, [session, file, match, bank]);

  /** Read one file again with the person's answer. The page keeps its place and its focus. */
  async function answer(ready: Ready, index: number, change: StatementAnswers) {
    const turn = ++newest.current;
    const files = [...ready.files];
    const before = files[index] as ReadFile;
    const answers = { ...before.answers, ...change };
    // The control shows the answer at once.
    files[index] = { ...before, answers };
    setLoaded({ ...ready, files });
    files[index] = await readFile(ready.lib, before, before.csvFormat, answers);
    const placed = await placeParts(ready.lib, session, files, ready.filing).catch(() => undefined);
    if (turn !== newest.current) return;
    if (!placed)
      return setLoaded({
        state: "failed",
        message: connectorErrorCopy(undefined, "bank statement"),
      });
    setChoices((current) => ({
      ...firstChoices(placed, ready.accounts),
      ...Object.fromEntries(Object.entries(current).filter(([, { touched }]) => touched)),
    }));
    setLoaded({ ...ready, files, placed });
  }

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
  const title = (
    <h2 ref={headingRef} tabIndex={-1}>
      Your bank {(match.members?.length ?? 1) > 1 ? "statements" : "statement"}
    </h2>
  );
  // The same element in every state, so that the heading keeps the focus it was given: a page that
  // drops it sends somebody who listens to the page back to its top.
  if (loaded.state === "reading")
    return (
      <form className="hm-connect-result" noValidate>
        {title}
        <p role="status">Reading {file.name}…</p>
      </form>
    );
  if (loaded.state === "failed")
    return (
      <form className="hm-connect-result" noValidate>
        {title}
        <p role="alert">{loaded.message}</p>
        {bankSelect}
        <button type="button" className="hm-connect-button hm-connect-secondary" onClick={onCancel}>
          Choose another file
        </button>
      </form>
    );
  const { lib, files, placed, accounts } = loaded;
  const several = files.length > 1;
  const choiceOf = (one: Placed) => choices[one.id] as PartChoice;
  /** The part whose account this one shares, or the part itself. It only ever points backwards. */
  const ownerOf = (one: Placed): Placed => {
    const shared = placed.find((other) => SAME + other.id === choiceOf(one).account);
    return shared ? ownerOf(shared) : one;
  };
  const targetFor = (one: Placed): StatementTarget => {
    const owner = ownerOf(one);
    const choice = choiceOf(owner);
    const existing = accounts.find((account) => account.id === choice.account);
    return existing
      ? {
          part: one.part,
          currency: existing.currency,
          account: { kind: "existing", id: existing.id },
        }
      : {
          part: one.part,
          currency: owner.part.currency ?? choice.currency,
          account: {
            kind: "new",
            key: choice.key,
            name: choice.name,
            openingBalance: choice.balance,
          },
        };
  };
  const problemWith = (one: Placed) => {
    const { part } = one;
    const choice = choiceOf(one);
    const { currency } = targetFor(one);
    // Two files can be put together before either currency is known.
    if (part.currency && currency !== part.currency)
      return `This statement is in ${part.currency}. Choose an account in ${part.currency}.`;
    return choice.account === NEW
      ? lib.newAccountProblem(choice.name, choice.balance, part.currency ?? choice.currency)
      : undefined;
  };
  const labelOf = (one: Placed) => {
    const name = files[one.file]?.name as string;
    const alone = placed.filter(({ file: other }) => other === one.file).length === 1;
    return several ? (alone ? name : `${name}, ${one.part.suggestedName}`) : one.part.suggestedName;
  };
  const unanswered = files.some(({ statement }) => statement?.unanswered);
  const unread = files.filter(({ statement }) => !statement);
  const total = placed.reduce((sum, { part }) => sum + part.rows, 0);
  const skipped = files.reduce((sum, { statement }) => sum + (statement?.skipped ?? 0), 0);
  return (
    <form
      className="hm-connect-result"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        flushSync(() => setShown(true));
        if (disabled) return;
        if (unanswered || placed.some(problemWith)) return focusFirstProblem(event.currentTarget);
        if (placed.length)
          onAdd(
            lib.joinTargets(placed.map((one) => ({ file: one.file, target: targetFor(one) }))),
            skipped,
          );
      }}
    >
      {title}
      {total > 0 && (
        <p>
          {countCopy(total)}
          {several
            ? ` in ${files.length - unread.length} files`
            : placed.length > 1 && ` in ${placed.length} accounts`}
        </p>
      )}
      {unread.length > 0 && (
        <p>
          {listCopy(unread.map(({ name }) => name))} couldn't be read, so{" "}
          {unread.length === 1 ? "it isn't" : "they aren't"} included here.
        </p>
      )}
      {skipped > 0 && (
        <p>
          {skipped === 1 ? "1 row" : `${skipped.toLocaleString("en-GB")} rows`} without a readable
          date and amount, or still pending, will be left out.
        </p>
      )}
      {files.map((one, index) => (
        <Questions
          key={one.id}
          read={one}
          named={several}
          problem={shown}
          onAnswer={(change) => void answer(loaded, index, change)}
        />
      ))}
      {placed.map((one, index) => (
        <PartFields
          key={one.id}
          id={`${id}-${index}`}
          part={one.part}
          filed={one.filed}
          label={placed.length === 1 && !several ? undefined : labelOf(one)}
          choice={choiceOf(one)}
          accounts={accounts}
          sharing={placed
            .slice(0, index)
            .filter(
              (other) =>
                choiceOf(one).account === SAME + other.id ||
                (ownerOf(other) === other &&
                  (!one.part.currency ||
                    !other.part.currency ||
                    one.part.currency === other.part.currency)),
            )
            .map((other) => ({ value: SAME + other.id, label: `Same as ${labelOf(other)}` }))}
          held={heldCopy(one.holder, choiceOf(one).account, accounts)}
          currency={targetFor(one).currency}
          currencies={lib.STATEMENT_CURRENCIES}
          problem={shown ? problemWith(one) : undefined}
          onChange={(change) =>
            setChoices((current) => ({
              ...current,
              [one.id]: { ...(current[one.id] as PartChoice), ...change, touched: true },
            }))
          }
        />
      ))}
      <details>
        <summary>Does something look wrong?</summary>
        <p>Choose your bank if the dates, amounts or account don't match your statement.</p>
        {bankSelect}
        {files.map(
          ({ id: key, name, statement, answers }, index) =>
            statement?.questions && (
              <label key={key} className="hm-connect-check">
                <input
                  type="checkbox"
                  checked={answers.flip ?? false}
                  onChange={(event) => void answer(loaded, index, { flip: event.target.checked })}
                />
                Money in and money out are the wrong way round{several && ` in ${name}`}
              </label>
            ),
        )}
      </details>
      <div className="hm-connect-actions">
        <button type="submit" className="hm-connect-button" disabled={disabled}>
          Add {unanswered ? "transactions" : countCopy(total)}
        </button>
        <button type="button" className="hm-connect-button hm-connect-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const fitting = (part: StatementPart, accounts: readonly StatementAccount[]) =>
  accounts.filter(({ currency }) => !part.currency || currency === part.currency);

/**
 * Suggest the account that already has this statement, then the one with the same name, so the
 * next statement lands beside the last one. Statements of one account in one ZIP go together.
 */
function firstChoices(
  placed: readonly Placed[],
  accounts: readonly StatementAccount[],
): Record<string, PartChoice> {
  const choices: Record<string, PartChoice> = {};
  for (const { id, file, part, holder } of placed) {
    const fit = fitting(part, accounts);
    const known =
      fit.find((account) => account.id === holder?.account) ??
      fit.find(({ label }) => label === part.suggestedName);
    const earlier = placed.find(
      (other) =>
        other.file < file &&
        choices[other.id]?.account === NEW &&
        other.part.suggestedName === part.suggestedName &&
        other.part.currency === part.currency,
    );
    choices[id] = {
      account: known?.id ?? (earlier ? SAME + earlier.id : NEW),
      key: crypto.randomUUID(),
      name: part.suggestedName,
      balance: "",
      currency: "",
    };
  }
  return choices;
}

function heldCopy(
  holder: StatementHolder | undefined,
  chosen: string,
  accounts: readonly StatementAccount[],
) {
  const account = accounts.find(({ id }) => id === holder?.account);
  if (!holder || !account) return undefined;
  if (holder.status === "pending")
    return `This statement was started in ${account.label} and not finished. Add it to ${account.label} to finish it.`;
  return chosen === account.id
    ? `This statement is already in ${account.label}. Choose another account if it belongs there too.`
    : `This statement is already in ${account.label}. It will be added here as well, and stays there.`;
}

/** What the file itself cannot settle, each answer with what it would make of the person's rows. */
function Questions({
  read: { name, statement, answers },
  named,
  problem,
  onAnswer,
}: {
  read: ReadFile;
  /** Say which file is meant. */
  named: boolean;
  problem: boolean;
  onAnswer: (change: StatementAnswers) => void;
}) {
  const id = useId();
  const { dateOrder, decimal } = statement?.questions ?? {};
  const where = named ? ` in ${name}` : "";
  const missing = (answer: string | undefined) => problem && !answer;
  return (
    <>
      {dateOrder && (
        <fieldset className="hm-connect-scopes" aria-describedby={`${id}-date`}>
          <legend>Which is right for the dates{where}?</legend>
          {(["day-first", "month-first"] as const).map((order) => (
            <label key={order}>
              <input
                type="radio"
                name={`${id}-date`}
                checked={answers.dateOrder === order}
                onChange={() => onAnswer({ dateOrder: order })}
              />
              <span>
                {listCopy(
                  dateOrder.map(({ raw, readings }) => `${raw} is ${dayCopy(readings[order])}`),
                )}
              </span>
            </label>
          ))}
          <p id={`${id}-date`} className="hm-connect-problem" role="alert">
            {missing(answers.dateOrder) ? "Choose which dates are right." : ""}
          </p>
        </fieldset>
      )}
      {decimal && (
        <fieldset className="hm-connect-scopes" aria-describedby={`${id}-decimal`}>
          <legend>Which is right for the amounts{where}?</legend>
          {([".", ","] as const).map((mark) => (
            <label key={mark}>
              <input
                type="radio"
                name={`${id}-decimal`}
                checked={answers.decimal === mark}
                onChange={() => onAnswer({ decimal: mark })}
              />
              <span>
                {listCopy(
                  decimal.map(
                    ({ raw, readings }) =>
                      `“${raw}” is ${plainNumber.format(Number(readings[mark]))}`,
                  ),
                )}
              </span>
            </label>
          ))}
          <p id={`${id}-decimal`} className="hm-connect-problem" role="alert">
            {missing(answers.decimal) ? "Choose which amounts are right." : ""}
          </p>
        </fieldset>
      )}
    </>
  );
}

function PartFields({
  id,
  part,
  filed,
  label,
  choice,
  accounts,
  sharing,
  held,
  currency,
  currencies,
  problem,
  onChange,
}: {
  id: string;
  part: StatementPart;
  filed: FiledPart;
  /** Absent when this is all there is. */
  label: string | undefined;
  choice: PartChoice;
  accounts: readonly StatementAccount[];
  /** Earlier parts of the same download that this one can go with. */
  sharing: readonly { readonly value: string; readonly label: string }[];
  held: string | undefined;
  currency: string;
  currencies: readonly string[];
  problem: string | undefined;
  onChange: (change: Partial<PartChoice>) => void;
}) {
  const described = problem ? { "aria-describedby": `${id}-problem` } : {};
  return (
    <fieldset className="hm-connect-part">
      <legend>{label ?? "Where it goes"}</legend>
      <p>
        {label && `${countCopy(part.rows)}, `}
        {part.from === part.to
          ? dayCopy(part.from)
          : `${dayCopy(part.from)} to ${dayCopy(part.to)}`}
      </p>
      <Rows part={part} filed={filed} currency={currency} />
      {filed.suggested > 0 && (
        <p>
          {filed.suggested === 1
            ? "1 transaction gets a category guessed from its text."
            : `${filed.suggested.toLocaleString("en-GB")} transactions get a category guessed from their text.`}{" "}
          You can change it in Money.
        </p>
      )}
      <div className="hm-connect-field">
        <label htmlFor={`${id}-account`}>Account in Money</label>
        <select
          id={`${id}-account`}
          value={choice.account}
          onChange={(event) => onChange({ account: event.target.value })}
        >
          <option value={NEW}>New account</option>
          {sharing.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {fitting(part, accounts).map((account) => (
            <option key={account.id} value={account.id}>
              {account.label} ({account.currency})
            </option>
          ))}
        </select>
      </div>
      {held && <p>{held}</p>}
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

/** The first rows as they will be saved, so a wrong date or sign is seen before it is. */
function Rows({
  part,
  filed,
  currency,
}: {
  part: StatementPart;
  filed: FiledPart;
  currency: string;
}) {
  const keyed = part.sample.map((row, index): [string, StatementRow] => [`${index}`, row]);
  return (
    <table className="hm-connect-rows">
      <caption>
        {part.rows > part.sample.length
          ? `The first ${part.sample.length} transactions`
          : "What will be added"}
      </caption>
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Description</th>
          <th scope="col">Category</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {keyed.map(([key, { date, description, amount }], index) => (
          <tr key={key}>
            <td>{dayCopy(date)}</td>
            <td>{description}</td>
            <td>
              {filed.sample[index]?.category || "None"}
              {filed.sample[index]?.suggested && (
                <span className="hm-connect-suggested">Suggested</span>
              )}
            </td>
            <td>{amountCopy(amount, currency || undefined)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
