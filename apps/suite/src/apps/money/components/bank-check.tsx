// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { addAmounts } from "@jeswr/solid-money";
import { Button, Input, toast } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { type AccountSummary, correctBalance } from "../lib/data/accounts";
import { supportedCurrency } from "../lib/data/reports";
import { parseMoney } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { amountText, FormActions, Modal, typedAmount } from "./money-forms";

const isZero = (amount: string) => !/[1-9]/.test(amount);
const negated = (amount: string) =>
  isZero(amount) ? "0" : amount.startsWith("-") ? amount.slice(1) : `-${amount}`;
/** Statements of these say what is owed as a plain number; Money keeps it below zero. */
const isDebt = (type: string) => /credit card|loan|mortgage/i.test(type);
function isExact(currency: string, amount: string) {
  try {
    parseMoney(currency, amount);
    return true;
  } catch {
    return false;
  }
}

/** Compares an account with what the bank says, and can put a wrong opening balance right. */
export function BankCheck({ account }: { account: AccountSummary }) {
  const money = useMoney();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [inCredit, setInCredit] = useState(false);
  const { currency, currentBalance } = account;
  const debt = isDebt(account.type);
  const known = supportedCurrency(currency);
  const show = (amount: string) => amountText(amount, currency);
  const size = (amount: string) => show(amount.replace("-", ""));
  /** A debt in words, because the sign is where Money and a statement differ. */
  const standing = (amount: string) =>
    !debt || isZero(amount)
      ? show(amount)
      : `${size(amount)} ${amount.startsWith("-") ? "owed" : "in credit"}`;
  const read = known && typed.trim() ? typedAmount(currency, typed, { anySign: true }) : undefined;
  const signed = debt && read?.value?.startsWith("-");
  const message = signed
    ? "Leave out the minus sign, and choose “I owe this” or “In credit”."
    : read?.message;
  const value =
    signed || !read?.value ? undefined : debt && !inCredit ? negated(read.value) : read.value;
  const apart = value && addAmounts(value, negated(currentBalance));
  const differs = apart !== undefined && !isZero(apart);
  // Most likely an overdraft that the bank writes without a sign.
  const unsigned =
    differs && !debt && currentBalance.startsWith("-") && value === negated(currentBalance);
  const opening = differs && !unsigned ? addAmounts(account.balance.amount, apart) : undefined;
  const correctable = opening !== undefined && isExact(currency, opening);
  const close = () => {
    setOpen(false);
    setTyped("");
    setInCredit(false);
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
        unsaved={Boolean(typed) && (apart === undefined || differs)}
        discard="Discard this comparison?"
        title="Compare with your bank"
        description={`Money has ${standing(currentBalance)} in ${account.label}, up to today.`}
      >
        {known ? (
          <form className="mon-form" onSubmit={(event) => event.preventDefault()}>
            <label htmlFor={`${id}-bank`}>
              {debt ? "What you owe" : "What your bank says"}, with pending payments ({currency})
              <Input
                id={`${id}-bank`}
                aria-describedby={`${id}-result`}
                aria-invalid={message !== undefined}
                inputMode={debt ? "decimal" : "text"}
                autoComplete="off"
                placeholder="0.00"
                value={typed}
                readOnly={money.saving}
                onChange={(event) => setTyped(event.target.value)}
              />
            </label>
            {debt && (
              <fieldset className="mon-segmented" disabled={money.saving}>
                <legend className="sr-only">Which way</legend>
                {[false, true].map((credit) => (
                  <label key={String(credit)}>
                    <input
                      type="radio"
                      name={`${id}-way`}
                      checked={inCredit === credit}
                      onChange={() => setInCredit(credit)}
                    />
                    <span>{credit ? "In credit" : "I owe this"}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div id={`${id}-result`} role="status">
              {message}
              {debt && value !== undefined && (
                <p>
                  {isZero(value)
                    ? "You owe nothing."
                    : inCredit
                      ? `You are ${size(value)} in credit.`
                      : `You owe ${size(value)}.`}
                </p>
              )}
              {apart !== undefined && !differs && "They match."}
              {unsigned && (
                <p>
                  Money has you {size(currentBalance)} below zero. If your bank does too, put a
                  minus sign before the amount.
                </p>
              )}
              {opening !== undefined && apart !== undefined && (
                <>
                  <p>
                    {debt
                      ? `That is ${size(apart)} ${apart.startsWith("-") ? "more" : "less"} owed than in Money.`
                      : `Your bank has ${size(apart)} ${apart.startsWith("-") ? "less" : "more"} than Money.`}{" "}
                    Look for a payment that is missing here, or here twice. One that your bank still
                    has as pending may not be in its figure yet. In the list, the balance after each
                    payment shows where the two part.
                  </p>
                  <p className="mon-hint">
                    {correctable
                      ? `If the payments are all right, the opening balance was wrong. It would change from ${standing(account.balance.amount)} to ${standing(opening)}.`
                      : `An amount in this account has more decimals than ${currency} has, so Money can't correct the opening balance here.`}
                  </p>
                </>
              )}
            </div>
            {correctable && (
              <FormActions>
                <Button
                  type="button"
                  variant="outline"
                  disabled={money.saving}
                  onClick={() => void correct(opening)}
                >
                  Correct the opening balance
                </Button>
              </FormActions>
            )}
          </form>
        ) : (
          <p>
            Money doesn&apos;t know the currency {currency}, so it can&apos;t compare this account.
          </p>
        )}
      </Modal>
    </>
  );
}
