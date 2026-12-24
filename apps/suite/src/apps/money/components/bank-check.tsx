// AUTHORED-BY Claude Opus 5.6
"use client";
import { addAmounts } from "@jeswr/solid-money";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { type AccountSummary, correctBalance } from "../lib/data/accounts";
import { useMoney } from "../state/money-context";
import { amountText, Modal, typedAmount } from "./money-forms";

const negated = (amount: string) => (amount.startsWith("-") ? amount.slice(1) : `-${amount}`);

/** Compares an account with what the bank says, and can put a wrong opening balance right. */
export function BankCheck({ account }: { account: AccountSummary }) {
  const money = useMoney();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const show = (amount: string) => amountText(amount, account.currency);
  const { value, message } = typed.trim()
    ? typedAmount(account.currency, typed, { anySign: true })
    : { value: undefined, message: undefined };
  const apart = value && addAmounts(value, negated(account.currentBalance));
  const opening = apart && addAmounts(account.balance.amount, apart);
  const close = () => {
    setOpen(false);
    setTyped("");
  };
  const correct = async (amount: string) => {
    const { balance } = account;
    if (!(await money.mutate(() => correctBalance(money.session, balance, amount)))) return;
    close();
    toast.success("Opening balance corrected", {
      duration: 8000,
      action: {
        label: "Undo",
        onClick: () =>
          void money.mutate(() =>
            correctBalance(money.session, { ...balance, amount }, balance.amount),
          ),
      },
    });
  };
  return (
    <>
      <Button variant="ghost" size="sm" className="mon-bank-check" onClick={() => setOpen(true)}>
        Compare with your bank
      </Button>
      <Modal
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
        title="Compare with your bank"
        description={`Money has ${show(account.currentBalance)} in ${account.label}, up to today.`}
      >
        <form className="mon-form" onSubmit={(event) => event.preventDefault()}>
          <label htmlFor={`${id}-bank`}>
            What your bank says, without pending payments ({account.currency})
            <Input
              id={`${id}-bank`}
              aria-describedby={`${id}-result`}
              aria-invalid={message !== undefined}
              inputMode="text"
              autoComplete="off"
              placeholder="0.00"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
          <div id={`${id}-result`} role="status">
            {message}
            {apart === "0" && "They match."}
            {apart && apart !== "0" && (
              <>
                <p>
                  Your bank has {show(apart.replace("-", ""))}{" "}
                  {apart.startsWith("-") ? "less" : "more"} than Money. Look for a payment that is
                  missing here, or here twice. In the list, the balance after each payment shows
                  where the two part.
                </p>
                <p className="mon-hint">
                  If the payments are all right, the opening balance was wrong. It would change from{" "}
                  {show(account.balance.amount)} to {show(opening as string)}.
                </p>
              </>
            )}
          </div>
          {apart && apart !== "0" && (
            <Button
              type="button"
              variant="outline"
              disabled={money.saving}
              onClick={() => void correct(opening as string)}
            >
              Correct the opening balance
            </Button>
          )}
        </form>
      </Modal>
    </>
  );
}
