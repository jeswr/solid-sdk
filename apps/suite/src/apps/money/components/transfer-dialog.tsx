// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Transaction } from "@jeswr/solid-money";
import { Button, Input } from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { isOpen } from "../lib/data/accounts";
import { restoreRecords } from "../lib/data/ledger";
import {
  canSeparate,
  deleteTransfer,
  editedTransfer,
  findTransfer,
  fixedAccounts,
  rejoinTransfer,
  separateTransfer,
  transferDay,
  transferNote,
  updateTransfer,
} from "../lib/data/transfers";
import { useMoney } from "../state/money-context";
import { dateText } from "./format";
import {
  amountField,
  amountText,
  date,
  FormActions,
  FormErrors,
  Modal,
  MoneySelect,
  typedAmount,
} from "./money-forms";
import { useUndoable } from "./undoable";

const schema = z.object({
  amount: amountField,
  from: z.string(),
  to: z.string().min(1, "Choose where it went"),
  date,
  note: z.string(),
});
const size = (row: Transaction) => amountText(row.amount.replace("-", ""), row.currency);

/** Edits or deletes a transfer, opened from either of its sides. */
export function TransferDialog({
  transaction,
  onOpenChange,
}: {
  transaction: Transaction;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const undoable = useUndoable();
  // Kept as opened: a save compares them with what is stored, and a second try needs them too.
  const [{ debit, credit, unclear }] = useState(() =>
    findTransfer(money.transactions, transaction),
  );
  const [unread] = useState(Boolean(money.incomplete?.transactions));
  const [unsaved, setUnsaved] = useState(false);
  const name = (id: string | undefined) =>
    money.accounts.find((account) => account.id === id)?.label ?? "Another account";
  const title = `${name(transaction.debitAccount)} to ${name(transaction.creditAccount)}`;
  const sides = [debit, credit].filter((side) => side !== undefined);
  const others = (rows: Transaction[]) =>
    rows.filter((row) => !sides.some((side) => side.id === row.id));
  const restored = (rows: Transaction[]) => [...others(rows), ...sides];
  const remove = () => {
    onOpenChange(false);
    void undoable({
      message: `Deleted “${title}”`,
      write: () => deleteTransfer(money.session, sides),
      after: others,
      undo: (deleted) => restoreRecords(money.session, deleted),
      before: restored,
    });
  };
  const separate = () => {
    onOpenChange(false);
    void undoable({
      message: sides.length > 1 ? "Now two separate transactions" : "Now a transaction of its own",
      write: () => separateTransfer(money.session, sides),
      after: (rows) => [
        ...others(rows),
        ...sides.map(({ debitAccount: _debit, creditAccount: _credit, ...row }) => row),
      ],
      undo: (plain) => rejoinTransfer(money.session, plain, sides),
      before: restored,
    });
  };
  const actions = (disabled = false) => (
    <>
      {canSeparate(sides) && (
        <Button type="button" variant="ghost" disabled={disabled} onClick={separate}>
          {sides.length > 1 ? "Keep as two transactions" : "Keep as a transaction"}
        </Button>
      )}
      <Button type="button" variant="ghost" disabled={disabled} onClick={remove}>
        Delete
      </Button>
    </>
  );
  if (debit && credit)
    return (
      <Modal
        open
        onOpenChange={onOpenChange}
        unsaved={unsaved}
        title="Edit transfer"
        description={`${title}. Both sides change together.`}
      >
        <TransferForm
          debit={debit}
          credit={credit}
          name={name}
          onUnsaved={setUnsaved}
          onSaved={() => onOpenChange(false)}
          actions={actions}
        />
      </Modal>
    );
  return (
    <Modal
      open
      onOpenChange={onOpenChange}
      title="Transfer"
      description={
        unread
          ? "Money can't read all your transactions right now, so this transfer can't be changed. Try again later."
          : unclear
            ? "More than one transaction could be the other side of this transfer, so Money can't change it."
            : "Money can't find the other side of this transfer, so only this side can be deleted."
      }
    >
      <p>
        {size(transaction)} from {name(transaction.debitAccount)} to{" "}
        {name(transaction.creditAccount)}, {dateText(transferDay(transaction))}.
      </p>
      <FormActions>
        <Button onClick={() => onOpenChange(false)}>Done</Button>
        {!unread && !unclear && actions()}
      </FormActions>
    </Modal>
  );
}

function TransferForm({
  debit,
  credit,
  name,
  onUnsaved,
  onSaved,
  actions,
}: {
  debit: Transaction;
  credit: Transaction;
  name: (id: string) => string;
  onUnsaved: (unsaved: boolean) => void;
  onSaved: () => void;
  actions: (disabled: boolean) => React.ReactNode;
}) {
  const money = useMoney();
  const id = useId();
  const errorId = `${id}-errors`;
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      amount: debit.amount.replace("-", ""),
      from: debit.account,
      to: credit.account,
      date: transferDay(debit),
      note: transferNote(debit, credit),
    },
  });
  const typed = JSON.stringify(watch());
  const [asOpened] = useState(typed);
  useEffect(() => onUnsaved(typed !== asOpened), [onUnsaved, typed, asOpened]);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const fixed = fixedAccounts(debit, credit);
  // The accounts it already has stay on offer, also when one is closed or can't be read right now.
  const inUse = money.accounts.filter(isOpen);
  const accounts = [
    ...inUse,
    ...[debit, credit]
      .filter((side) => !inUse.some((account) => account.id === side.account))
      .map((side) => ({
        id: side.account,
        currency: side.currency,
        label: name(side.account),
      })),
  ];
  const from = accounts.find((account) => account.id === watch("from"));
  const targets = accounts.filter(
    (account) => account.id !== from?.id && account.currency === from?.currency,
  );
  const to = targets.find((account) => account.id === watch("to"));
  // What each try stored, so that a second one can finish it, whatever it says by then.
  const tried = useRef(new Map<string, Transaction[]>());
  const submit = async (input: z.infer<typeof schema>) => {
    if (!from || !to) return setError("to", { message: "Choose where it went" });
    const { value: amount, message } = typedAmount(from.currency, input.amount, {
      known: debit.amount.replace("-", ""),
    });
    if (message !== undefined) return setError("amount", { message }, { shouldFocus: true });
    const edit = { from, to, date: input.date, amount, note: input.note };
    const saved = await money.mutate(
      () => updateTransfer(money.session, debit, credit, edit, tried.current),
      (snapshot) => {
        const [out, arrived] = editedTransfer(debit, credit, edit);
        return {
          ...snapshot,
          transactions: snapshot.transactions.map((row) =>
            row.id === out.id ? out : row.id === arrived.id ? arrived : row,
          ),
        };
      },
    );
    if (saved && open.current) onSaved();
  };
  const hints = [
    size(debit) !== size(credit) &&
      `The two sides don't match: ${size(debit)} left and ${size(credit)} arrived. Saving makes both the same.`,
    transferDay(debit) !== transferDay(credit) &&
      `It left on ${dateText(transferDay(debit))} and arrived on ${dateText(transferDay(credit))}. A new date applies to both.`,
    debit.derivedFrom && credit.derivedFrom
      ? "Both sides came from statements, so their accounts can't change."
      : debit.derivedFrom || credit.derivedFrom
        ? "One side came from a statement, so its account can't change."
        : fixed.from && "The sides are stored in different months, so their accounts can't change.",
  ].filter((hint) => typeof hint === "string");
  return (
    <form className="mon-form mon-entry" onSubmit={handleSubmit(submit)}>
      <label htmlFor={`${id}-amount`} className="mon-entry-amount">
        Amount ({from?.currency ?? debit.currency})
        <Input
          id={`${id}-amount`}
          readOnly={isSubmitting}
          aria-describedby={errorId}
          aria-invalid={Boolean(errors.amount)}
          inputMode="decimal"
          autoComplete="off"
          {...register("amount")}
        />
      </label>
      <MoneySelect
        label="From account"
        value={watch("from")}
        disabled={fixed.from || isSubmitting}
        onChange={(value) => {
          setValue("from", value);
          const next = accounts.find((account) => account.id === value);
          if (!fixed.to && (value === to?.id || next?.currency !== to?.currency))
            setValue("to", "");
        }}
        options={accounts
          // With the other side fixed, money can only come from an account like it.
          .filter(
            (account) =>
              !fixed.to || (account.id !== credit.account && account.currency === credit.currency),
          )
          .map((account) => ({ value: account.id, label: account.label }))}
      />
      <MoneySelect
        label="To account"
        placeholder="Choose an account"
        value={watch("to")}
        disabled={fixed.to || isSubmitting}
        onChange={(value) => setValue("to", value, { shouldValidate: Boolean(errors.to) })}
        options={targets.map((account) => ({ value: account.id, label: account.label }))}
      />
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
      <label htmlFor={`${id}-note`}>
        Note (optional)
        <Input id={`${id}-note`} readOnly={isSubmitting} {...register("note")} />
      </label>
      {hints.map((hint) => (
        <p key={hint} className="mon-hint">
          {hint}
        </p>
      ))}
      <FormErrors errors={errors} id={errorId} />
      <FormActions>
        <Button type="submit" disabled={isSubmitting}>
          Save changes
        </Button>
        {actions(isSubmitting)}
      </FormActions>
    </form>
  );
}
