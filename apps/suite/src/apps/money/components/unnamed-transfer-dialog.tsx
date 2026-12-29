// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Transaction } from "@jeswr/solid-money";
import { Button, toast } from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { nameOf } from "../lib/data/accounts";
import { titleOf } from "../lib/data/figures";
import { makePayment, nameTransfer, possibleSides } from "../lib/data/unnamed-transfers";
import { useMoney } from "../state/money-context";
import { dateText } from "./format";
import { amountText, FormActions, Modal, MoneySelect } from "./money-forms";

const ADD = "add";

/** Asks which accounts an old transfer was between; its record names only the one it is in. */
export function UnnamedTransferDialog({
  transaction,
  onOpenChange,
}: {
  transaction: Transaction;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const key = useRef(crypto.randomUUID());
  const [account, setAccount] = useState("");
  const [chosen, setChosen] = useState("");
  const [problem, setProblem] = useState("");
  const out = transaction.amount.startsWith("-");
  const size = amountText(transaction.amount.replace("-", ""), transaction.currency);
  const own = money.accounts.find((row) => row.id === transaction.account);
  const others = money.accounts.filter(
    (row) => row.id !== transaction.account && row.currency === transaction.currency,
  );
  const other = others.find((row) => row.id === account);
  const found = other ? possibleSides(money.transactions, transaction, other.id) : [];
  const unread = Boolean(money.incomplete?.transactions);
  // The payment that was chosen can change or go meanwhile. Adding one instead is a new question.
  const gone = Boolean(chosen) && chosen !== ADD && !found.some((row) => row.id === chosen);
  const side = gone ? "" : chosen || (found.length ? "" : ADD);
  const save = async () => {
    if (!other) return setProblem(out ? "Choose where it went" : "Choose where it came from");
    if (!side) return setProblem(`Choose which payment in ${other.label} belongs to it`);
    const match = found.find((row) => row.id === side) ?? key.current;
    if (await money.mutate(() => nameTransfer(money.session, transaction, other.id, match))) {
      onOpenChange(false);
      toast.success("Saved as a transfer");
    }
  };
  return (
    <Modal
      open
      onOpenChange={onOpenChange}
      unsaved={Boolean(account)}
      title="Transfer without its accounts"
      description="This was saved by an older app that didn't say which accounts the money moved between."
    >
      <form
        className="mon-form mon-entry"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p>
          {titleOf(transaction)}: {size} {out ? "left" : "arrived in"} {own?.label ?? "an account"}{" "}
          on {dateText(transaction.postingTime.slice(0, 10))}.
        </p>
        {unread ? (
          <p className="mon-hint">
            Money can&apos;t read all your transactions right now, so it can&apos;t look for the
            other side. Try again later.
          </p>
        ) : others.length ? (
          <MoneySelect
            label={out ? "To account" : "From account"}
            placeholder="Choose an account"
            value={account}
            onChange={(value) => {
              setAccount(value);
              // One that fits is the likely answer; between several, only the person can say.
              const [first, ...more] = possibleSides(money.transactions, transaction, value);
              setChosen(first && !more.length ? first.id : "");
              setProblem("");
            }}
            // It is an old transfer, so the account may have closed since.
            options={others.map((row) => ({ value: row.id, label: nameOf(row) }))}
          />
        ) : (
          <p className="mon-hint">
            Add another account in {transaction.currency} to say where it{" "}
            {out ? "went" : "came from"}.
          </p>
        )}
        {other && (found.length > 0 || gone) && (
          <MoneySelect
            label={`Its other side in ${other.label}`}
            placeholder="Choose a payment"
            value={side}
            onChange={(value) => {
              setChosen(value);
              setProblem("");
            }}
            options={[
              ...found.map((row) => ({
                value: row.id,
                label: `${titleOf(row)}, ${dateText(row.postingTime.slice(0, 10))}`,
              })),
              { value: ADD, label: "None of these" },
            ]}
          />
        )}
        {other && (
          <p className="mon-hint" role="status">
            {side === ADD
              ? `One is added to ${other.label}. ${
                  Date.parse(transaction.postingTime) > Date.parse(other.asOf)
                    ? `Its balance goes ${out ? "up" : "down"} by ${size}.`
                    : "It is from before that account's opening balance, so the balance stays the same."
                }`
              : side &&
                `The two become one transfer. No balance changes, and it stops counting as ${out ? "spending" : "money in"}.`}
          </p>
        )}
        <div role="alert">
          {gone && (
            <p>
              The payment you chose has changed or isn&apos;t there any more. Choose its other side
              again.
            </p>
          )}
          {problem && !gone && <p>{problem}</p>}
        </div>
        <FormActions>
          <Button type="submit" disabled={money.saving || unread || !others.length}>
            Save transfer
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={money.saving}
            onClick={async () => {
              if (await money.mutate(() => makePayment(money.session, transaction)))
                onOpenChange(false);
            }}
          >
            It isn&apos;t a transfer
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
