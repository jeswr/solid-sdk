// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { compareAmounts, type Transaction } from "@jeswr/solid-money";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { Split } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { PodSession } from "@/lib/session/pod-session";
import { type AccountSummary, isOpen } from "../lib/data/accounts";
import {
  isTransfer,
  matchMerchants,
  merchants,
  noteOf,
  QUICK_EXPENSE,
  titleOf,
  unnamedExpense,
} from "../lib/data/figures";
import {
  addTransaction,
  createTransfer,
  deleteTransaction,
  restoreRecords,
  updateTransaction,
} from "../lib/data/ledger";
import { supportedCurrency } from "../lib/data/reports";
import { filedAsWhole, withParts } from "../lib/data/splits";
import { parseMoney } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { useAlwaysFile } from "./always-file";
import { CategoryIcon, categoryLook } from "./category-look";
import {
  amountField,
  amountText,
  CategorySelect,
  date,
  FormActions,
  FormErrors,
  Modal,
  MoneySelect,
  typedAmount,
  useCategoryDrafts,
} from "./money-forms";
import { linesOf, newLines, readSplit, SplitEditor, type SplitLine } from "./split-editor";
import { TransferDialog } from "./transfer-dialog";
import { useUndoable } from "./undoable";
import { UnnamedTransferDialog } from "./unnamed-transfer-dialog";

export type EntryKind = "out" | "in" | "transfer";
const KINDS: readonly { id: EntryKind; label: string }[] = [
  { id: "out", label: "Spent" },
  { id: "in", label: "Received" },
  { id: "transfer", label: "Transfer" },
];
/** `readAmount` reads an amount in the chosen account's currency, when that is known. */
const entrySchema = (
  readAmount: (typed: string, account: string) => { message?: string | undefined },
  optionalPayee: boolean,
) =>
  z
    .object({
      kind: z.enum(["out", "in", "transfer"]),
      amount: amountField,
      description: z.string().trim(),
      category: z.string(),
      account: z.string().min(1, "Choose an account"),
      to: z.string(),
      date,
      note: z.string(),
    })
    .superRefine((input, context) => {
      const { message } = readAmount(input.amount, input.account);
      if (message !== undefined) context.addIssue({ code: "custom", path: ["amount"], message });
      if (input.kind === "transfer") {
        if (!input.to)
          context.addIssue({ code: "custom", path: ["to"], message: "Choose where it went" });
      } else if (!input.description && (input.kind === "in" || !optionalPayee))
        context.addIssue({
          code: "custom",
          path: ["description"],
          message: input.kind === "out" ? "Enter who you paid" : "Enter who it came from",
        });
    });
type Entry = z.infer<ReturnType<typeof entrySchema>>;

/** An edit starts with the amount as it is stored, which is not in doubt however it looks. */
const readAmount = (currency: string, typed: string, transaction: Transaction | undefined) =>
  typedAmount(currency, typed, { known: transaction?.amount.replace("-", "") });

/** The account last added to while the app is open, kept for each session and stored nowhere. */
const lastAccount = new WeakMap<PodSession, string>();
function usualAccount(money: ReturnType<typeof useMoney>) {
  const last = lastAccount.get(money.session);
  const accounts = money.accounts.filter(isOpen);
  if (accounts.some((account) => account.id === last)) return last as string;
  const newest = money.transactions
    .filter((row) => !isTransfer(row) && accounts.some((a) => a.id === row.account))
    .reduce<Transaction | undefined>(
      (latest, row) => (!latest || row.postingTime > latest.postingTime ? row : latest),
      undefined,
    );
  return newest?.account ?? accounts[0]?.id ?? "";
}

/** One sheet to add or edit a payment, or to move money between two accounts. */
export function TransactionDialog({
  account,
  open,
  onOpenChange,
  transaction,
  kind: startKind = "out",
}: {
  /** The account to start with; otherwise the one used last. */
  account?: AccountSummary | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transaction?: Transaction | undefined;
  kind?: EntryKind;
  /** Opened directly by a shortcut, including Home’s Expense action. */
}) {
  const money = useMoney();
  const optionalPayee = !transaction || unnamedExpense(transaction);
  const id = useId();
  const operation = useRef<string | null>(null);
  const generation = useRef(0);
  const chosenCategory = useRef(false);
  const drafts = useCategoryDrafts();
  const another = useRef(false);
  const [pickedAccount, setPickedAccount] = useState(false);
  const asOpened = useRef<Entry | null>(null);
  const [split, setSplit] = useState<SplitLine[]>();
  const splitAsOpened = useRef<SplitLine[] | undefined>(undefined);
  /** Why the parts couldn't be saved, until they change. */
  const [splitError, setSplitError] = useState("");
  const latest = useRef(money);
  latest.current = money;
  const known = useMemo(
    () => (open ? merchants(money.transactions, money.categories) : []),
    [open, money.transactions, money.categories],
  );
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setFocus,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Entry>({
    resolver: useMemo(
      () =>
        zodResolver(
          entrySchema((typed, id) => {
            const currency =
              transaction?.currency ??
              latest.current.accounts.find((row) => row.id === id)?.currency;
            return currency ? readAmount(currency, typed, transaction) : {};
          }, optionalPayee),
        ),
      [transaction, optionalPayee],
    ),
  });
  const undoable = useUndoable();
  const alwaysFile = useAlwaysFile();
  const accountId = account?.id;
  useEffect(() => {
    ++generation.current;
    if (open) {
      operation.current = null;
      setPickedAccount(false);
      chosenCategory.current = Boolean(transaction?.category);
      another.current = false;
      const start: Entry = {
        kind: transaction ? (transaction.amount.startsWith("-") ? "out" : "in") : startKind,
        date: transaction?.postingTime.slice(0, 10) ?? latest.current.today,
        description: transaction && !unnamedExpense(transaction) ? titleOf(transaction) : "",
        note: transaction ? noteOf(transaction) : "",
        amount: transaction?.amount.replace("-", "") ?? "",
        category: transaction?.category ?? "",
        account: transaction?.account ?? accountId ?? usualAccount(latest.current),
        to: "",
      };
      asOpened.current = start;
      splitAsOpened.current = linesOf(transaction);
      setSplit(splitAsOpened.current);
      setSplitError("");
      reset(start);
    }
    return () => {
      ++generation.current;
    };
  }, [open, transaction, accountId, startKind, reset]);
  const kind = watch("kind") ?? startKind;
  const from = money.accounts.find((row) => row.id === watch("account"));
  const inUse = money.accounts.filter(isOpen);
  const others = inUse.filter((row) => row.id !== from?.id && row.currency === from?.currency);
  // A payment moves only between accounts in its own currency. A bank wrote an imported one down
  // for its account, where the next statement would bring it back.
  const accounts = !transaction
    ? inUse
    : transaction.derivedFrom || !money.accounts.some((row) => row.id === transaction.account)
      ? []
      : money.accounts.filter(
          (row) =>
            row.currency === transaction.currency &&
            (isOpen(row) || row.id === transaction.account),
        );
  // A refresh can leave a single alternative. Never silently assign it, and keep the
  // picker mounted after a choice so keyboard focus has somewhere to return to.
  const stranded = !transaction && (!from || !isOpen(from));
  const showAccount = accounts.length > 1 || (accounts.length === 1 && (stranded || pickedAccount));
  const describe = (name: string) => {
    setValue("description", name, { shouldValidate: Boolean(errors.description) });
    // A name used before brings its category, until the person picks one.
    if (chosenCategory.current) return;
    const match = known.find(
      (merchant) => merchant.name.toLowerCase() === name.trim().toLowerCase(),
    );
    setValue("category", match?.category ?? "");
  };
  // Mounted afresh each time, so it holds both sides as they were when it was opened.
  // It may have become a transfer since, such as by a save whose answer was lost.
  const stored = transaction && money.transactions.find((row) => row.id === transaction.id);
  const transfer = [transaction, stored].find((row) => row && isTransfer(row));
  if (transfer)
    return open ? <TransferDialog transaction={transfer} onOpenChange={onOpenChange} /> : null;
  if (transaction && money.unnamedTransfers?.includes(transaction.id))
    return open ? (
      <UnnamedTransferDialog transaction={transaction} onOpenChange={onOpenChange} />
    ) : null;
  const remove = (row: Transaction) => {
    const others = (rows: Transaction[]) => rows.filter((other) => other.id !== row.id);
    return undoable({
      message: `Deleted “${titleOf(row)}”`,
      write: async () => {
        const deleted = await deleteTransaction(money.session, row);
        return deleted && [{ rows: [deleted.row], ...deleted }];
      },
      after: (rows) => others(rows),
      // The same record comes back, so a link to it works again.
      undo: (deleted) => restoreRecords(money.session, deleted),
      before: (rows) => [...others(rows), row],
    });
  };
  const submit = async (input: Entry) => {
    if (drafts.editing) return;
    const chosen = money.accounts.find((row) => row.id === input.account);
    // An edit keeps its currency, and its account unless another was chosen, also when that
    // account can't be read.
    const own = transaction ? { id: input.account, currency: transaction.currency } : chosen;
    if (!own)
      return setError("account", {
        message: "Money can't read that account right now. Choose another one, or try again later.",
      });
    const { value: amount, message } = readAmount(own.currency, input.amount, transaction);
    if (message !== undefined) return setError("amount", { message }, { shouldFocus: true });
    const signed = (value: string) => (input.kind === "out" ? `-${value}` : value);
    let parts: Transaction["parts"];
    // A split that nobody touched stays as it is stored, also with a part without a category, or
    // filed as a whole by another app. Sound parts of another amount are worked out again.
    const kept =
      transaction !== undefined &&
      split !== undefined &&
      split === splitAsOpened.current &&
      (filedAsWhole(transaction) !== undefined ||
        (transaction.parts !== undefined &&
          compareAmounts(signed(amount), transaction.amount) === 0));
    if (split && !kept && input.kind !== "transfer") {
      const reading = readSplit(split, amount, own.currency);
      if (!reading.parts) {
        setSplitError(reading.problem?.message ?? "");
        const { line = split.length - 1, field } = reading.problem ?? {};
        document.getElementById(`${id}-part-${line}${field ? `-${field}` : ""}`)?.focus();
        return;
      }
      parts = reading.parts.map((part) => ({ ...part, amount: signed(part.amount) }));
    }
    const request = generation.current;
    operation.current ??= crypto.randomUUID();
    const key = operation.current;
    const again = another.current;
    const description = input.description || QUICK_EXPENSE;
    let saved: boolean;
    if (input.kind === "transfer") {
      const to = others.find((row) => row.id === input.to);
      if (!chosen || !to) return setError("to", { message: "Choose where it went" });
      saved = await money.mutate(() =>
        createTransfer(money.session, key, chosen, to, input.date, amount, input.note),
      );
    } else {
      const value = {
        account: own.id,
        postingTime:
          transaction && input.date === transaction.postingTime.slice(0, 10)
            ? transaction.postingTime
            : input.date,
        description: input.note.trim() ? `${description}\n${input.note.trim()}` : description,
        amount: signed(amount),
        currency: own.currency,
      };
      const filed = <T extends Omit<Transaction, "id">>(row: T) =>
        kept ? row : withParts(row as T & { id: string }, parts, input.category || undefined);
      saved = await money.mutate(
        () => {
          parseMoney(own.currency, amount);
          return transaction
            ? updateTransaction(money.session, transaction, filed({ ...transaction, ...value }))
            : addTransaction(money.session, key, filed(value));
        },
        transaction
          ? (snapshot) => ({
              ...snapshot,
              transactions: snapshot.transactions.map((row) =>
                row.id === transaction.id ? filed({ ...row, ...value }) : row,
              ),
            })
          : undefined,
      );
    }
    if (request !== generation.current) return;
    if (!saved)
      return setError("root", {
        message: "Couldn't confirm the save. Your changes are still here.",
      });
    if (transaction) {
      // It may be gone from the list it was opened in.
      if (own.id !== transaction.account && chosen) toast.success(`Moved to ${chosen.label}`);
      if (input.category && !split) alwaysFile(transaction, input.category);
    } else {
      lastAccount.set(money.session, own.id);
      toast(
        input.kind === "transfer"
          ? `Moved ${amountText(amount, own.currency)}`
          : `Added ${amountText(amount, own.currency)} · ${description}`,
      );
    }
    if (!again) return onOpenChange(false);
    operation.current = null;
    another.current = false;
    chosenCategory.current = false;
    setSplit(undefined);
    setSplitError("");
    const next = { ...input, amount: "", description: "", category: "", note: "" };
    asOpened.current = next;
    reset(next);
    // reset replaces the registered controls. Focus the fresh amount once it exists.
    requestAnimationFrame(() => {
      if (request === generation.current) setFocus("amount");
    });
  };
  const errorId = `${id}-errors`;
  const typed = watch();
  const currency = transaction?.currency ?? from?.currency;
  const whole =
    currency && typed.amount ? readAmount(currency, typed.amount, transaction).value : undefined;
  // An amount in a currency that Money doesn't know can be shown, but not worked with.
  const exact = currency !== undefined && supportedCurrency(currency);
  const reading = split && exact ? readSplit(split, whole, currency) : undefined;
  const editSplit = (lines: SplitLine[] | undefined) => {
    setSplitError("");
    setSplit(lines);
  };
  const formErrors = (
    <FormErrors
      errors={{
        ...errors,
        ...(errors.amount &&
          !typed.amount &&
          kind === "out" &&
          optionalPayee &&
          !typed.description && {
            payeeHint: { message: "Enter who you paid now or add a name later." },
          }),
        ...(splitError && { split: { message: splitError } }),
      }}
      id={errorId}
    />
  );
  // A new one has nothing to lose until something is typed: the rest is chosen again in a moment.
  const unsaved = transaction
    ? split !== splitAsOpened.current ||
      Object.entries(asOpened.current ?? {}).some(
        ([key, value]) => typed[key as keyof Entry] !== value,
      )
    : Boolean(
        typed.amount ||
          typed.description ||
          typed.note ||
          split ||
          (typed.date !== undefined && typed.date !== asOpened.current?.date),
      );
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      unsaved={unsaved || drafts.editing}
      discard={transaction ? "Discard your changes?" : "Discard this transaction?"}
      title={transaction ? "Edit transaction" : "Add transaction"}
      description={
        transaction
          ? `In ${money.accounts.find((row) => row.id === transaction.account)?.label ?? "your account"}.`
          : "Money you spent, received or moved."
      }
      initialFocus={transaction ? undefined : `${id}-amount`}
    >
      <form className="mon-form mon-entry" onSubmit={handleSubmit(submit)}>
        <fieldset
          className="mon-segmented mon-entry-kind"
          disabled={drafts.editing || isSubmitting}
        >
          <legend className="sr-only">Kind</legend>
          {KINDS.filter((item) => !transaction || item.id !== "transfer").map((item) => (
            <label key={item.id}>
              <input
                type="radio"
                value={item.id}
                checked={kind === item.id}
                name={`${id}-kind`}
                onChange={() => {
                  setValue("kind", item.id);
                  // Money is usually moved out of a current account, not off a card.
                  const usual = inUse.find((row) => row.type === "current");
                  if (item.id === "transfer" && !accountId && usual) setValue("account", usual.id);
                }}
              />
              <span>{item.label}</span>
            </label>
          ))}
        </fieldset>
        <label htmlFor={`${id}-amount`} className="mon-entry-amount">
          Amount ({transaction?.currency ?? from?.currency ?? "GBP"})
          <Input
            id={`${id}-amount`}
            readOnly={isSubmitting}
            aria-describedby={errorId}
            aria-invalid={Boolean(errors.amount)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            {...register("amount")}
          />
        </label>
        {errors.amount && formErrors}
        {kind === "transfer" ? (
          <>
            <MoneySelect
              label="From account"
              disabled={isSubmitting}
              value={watch("account") ?? ""}
              onChange={(value) => {
                setValue("account", value);
                setValue("to", "");
              }}
              options={inUse.map((row) => ({ value: row.id, label: row.label }))}
            />
            <MoneySelect
              label="To account"
              disabled={isSubmitting}
              placeholder="Choose an account"
              value={watch("to") ?? ""}
              onChange={(value) => setValue("to", value, { shouldValidate: Boolean(errors.to) })}
              options={others.map((row) => ({ value: row.id, label: row.label }))}
            />
            {from && !others.length && (
              <p>Add another account in {from.currency} to move money between them.</p>
            )}
          </>
        ) : (
          <>
            <MerchantField
              id={`${id}-description`}
              label={kind === "in" ? "Received from" : "Paid to"}
              optional={kind === "out" && optionalPayee}
              readOnly={isSubmitting}
              value={watch("description") ?? ""}
              onChange={describe}
              suggestions={matchMerchants(known, watch("description") ?? "", kind)}
              errorId={errorId}
              invalid={Boolean(errors.description)}
            />
            {!errors.amount && errors.description && formErrors}
            {split && reading && currency ? (
              <SplitEditor
                id={id}
                drafts={drafts}
                saving={isSubmitting && money.saving}
                lines={split}
                onChange={editSplit}
                onWhole={(category) => {
                  editSplit(undefined);
                  chosenCategory.current = Boolean(category);
                  setValue("category", category);
                  requestAnimationFrame(() => document.getElementById(`${id}-split`)?.focus());
                }}
                reading={reading}
                total={whole}
                currency={currency}
                stored={transaction}
                touched={split !== splitAsOpened.current}
                invalid={Boolean(splitError)}
              />
            ) : split && currency ? (
              <p className="mon-hint">
                This payment is split, but Money doesn&apos;t know the currency {currency}, so it
                can&apos;t change the parts.
              </p>
            ) : (
              <div className="mon-entry-category">
                <CategorySelect
                  drafts={drafts}
                  disabled={isSubmitting}
                  value={watch("category")}
                  onChange={(value) => {
                    chosenCategory.current = true;
                    setValue("category", value ?? "");
                  }}
                />
                {exact && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    id={`${id}-split`}
                    disabled={drafts.editing || isSubmitting}
                    onClick={() => {
                      editSplit(newLines(typed.category));
                      requestAnimationFrame(() => document.getElementById(`${id}-part-0`)?.focus());
                    }}
                  >
                    <Split size={16} aria-hidden="true" />
                    Split between categories
                  </Button>
                )}
              </div>
            )}
          </>
        )}
        <div className="mon-two-fields">
          {kind !== "transfer" && showAccount && (
            <MoneySelect
              label="Account"
              disabled={drafts.editing || isSubmitting}
              placeholder="Choose an account"
              value={stranded ? "" : (watch("account") ?? "")}
              invalid={Boolean(errors.account)}
              onChange={(value) => {
                setPickedAccount(true);
                setValue("account", value, { shouldValidate: Boolean(errors.account) });
              }}
              options={accounts.map((row) => ({ value: row.id, label: row.label }))}
            />
          )}
          <label htmlFor={`${id}-date`}>
            Date
            <Input
              id={`${id}-date`}
              aria-describedby={errorId}
              readOnly={isSubmitting}
              type="date"
              {...register("date")}
            />
          </label>
        </div>
        <label htmlFor={`${id}-note`}>
          Note (optional)
          <Input id={`${id}-note`} readOnly={isSubmitting} {...register("note")} />
        </label>
        {transaction?.derivedFrom && (
          <p className="mon-hint">This came from a statement, so its account can&apos;t change.</p>
        )}
        {!errors.amount && !errors.description && formErrors}
        <FormActions>
          <Button
            type="submit"
            disabled={isSubmitting || drafts.editing || (kind === "transfer" && !others.length)}
            onClick={() => {
              another.current = false;
            }}
          >
            {isSubmitting
              ? "Saving…"
              : transaction
                ? "Save changes"
                : kind === "transfer"
                  ? "Move money"
                  : "Add transaction"}
          </Button>
          {!transaction && kind !== "transfer" && (
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting || drafts.editing}
              onClick={(event) => {
                another.current = true;
                event.currentTarget.form?.requestSubmit();
              }}
            >
              Save and add another
            </Button>
          )}
          {transaction && (
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting || drafts.editing}
              onClick={() => {
                onOpenChange(false);
                void remove(transaction);
              }}
            >
              Delete
            </Button>
          )}
        </FormActions>
      </form>
    </Modal>
  );
}

/** A text field that offers people and shops used before, with the category each one had. */
function MerchantField({
  id,
  label,
  readOnly,
  optional,
  value,
  onChange,
  suggestions,
  errorId,
  invalid,
}: {
  id: string;
  label: string;
  readOnly: boolean;
  optional: boolean;
  value: string;
  onChange: (value: string) => void;
  suggestions: ReturnType<typeof matchMerchants>;
  errorId: string;
  invalid: boolean;
}) {
  const { categories } = useMoney();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const exact =
    suggestions.length === 1 && suggestions[0]?.name.toLowerCase() === value.trim().toLowerCase();
  const shown = open && !exact && !readOnly ? suggestions : [];
  const choose = (name: string) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!suggestions.length) return;
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" && shown[active]) {
      event.preventDefault();
      choose(shown[active].name);
    } else if (event.key === "Escape" && shown.length) {
      setOpen(false);
    }
  };
  return (
    <div className="mon-field mon-merchant">
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        role="combobox"
        readOnly={readOnly}
        aria-expanded={shown.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
        aria-describedby={errorId}
        aria-invalid={invalid}
        placeholder={optional ? "Optional" : undefined}
        aria-required={!optional}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={keyDown}
      />
      <div id={`${id}-list`} role="listbox" aria-label="Used before" hidden={!shown.length}>
        {shown.map((merchant, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the field keeps focus and handles the keys.
          <div
            key={merchant.name}
            id={`${id}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            // Keep focus in the field, so the list is still there for the click.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => choose(merchant.name)}
          >
            <CategoryIcon look={categoryLook(merchant.category, categories)} small />
            <span>{merchant.name}</span>
            <span className="mon-hint">
              {categories.find((row) => row.id === merchant.category)?.label ?? "No category"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
