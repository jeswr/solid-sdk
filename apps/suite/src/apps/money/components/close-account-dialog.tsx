// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useEffect, useId, useState } from "react";
import {
  type AccountSummary,
  closingProblem,
  datedAfter,
  lastRecordIn,
} from "../lib/data/accounts";
import { useMoney } from "../state/money-context";
import { amountText, date as dateField, FormActions, Modal } from "./money-forms";

/** Asks when an account closed, and points out money that would leave the totals with it. */
export function CloseAccountDialog({
  account,
  open,
  onOpenChange,
  onClose,
}: {
  account: AccountSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolves true when it was saved. */
  onClose: (date: string) => Promise<boolean>;
}) {
  const { transactions, today, saving } = useMoney();
  const id = useId();
  const [edited, setEdited] = useState<string>();
  const [problem, setProblem] = useState("");
  // Most people close an account some time after they last used it.
  const last = lastRecordIn(account.id, transactions, today) ?? today;
  const date = edited ?? last;
  useEffect(() => {
    if (!open) return;
    setEdited(undefined);
    setProblem("");
  }, [open]);
  const coming = datedAfter(account.id, transactions, today);
  const { currentBalance, currency } = account;
  const size = amountText(currentBalance.replace("-", ""), currency);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      unsaved={date !== last}
      title={`Close ${account.label}`}
      description="It leaves your lists, your totals and what you can add to. Its transactions stay in your history and reports, and you can reopen it."
      returnFocus={() => document.querySelector<HTMLElement>(".mon-account-title button")}
    >
      <form
        className="mon-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          const read = dateField.safeParse(date);
          const wrong = read.success
            ? closingProblem(account.id, transactions, date, today)
            : read.error.issues[0]?.message;
          setProblem(wrong ?? "");
          if (wrong) return document.getElementById(`${id}-date`)?.focus();
          if (await onClose(date)) onOpenChange(false);
        }}
      >
        {/[1-9]/.test(currentBalance) && (
          <p className="mon-close-warning">
            {currentBalance.startsWith("-")
              ? `This account is still ${size} below zero. What you owe leaves your net worth when you close it. If you paid it off, add that first.`
              : `This account still has ${size}. That money leaves your net worth when you close it. If you moved it to another account, add that transfer first.`}
          </p>
        )}
        {coming > 0 && (
          <p className="mon-close-warning">
            {coming === 1 ? "1 transaction is" : `${coming.toLocaleString()} transactions are`}{" "}
            dated after today, so the last balance will still change.
          </p>
        )}
        <label htmlFor={`${id}-date`}>
          Closing date
          <Input
            id={`${id}-date`}
            type="date"
            readOnly={saving}
            max={today}
            value={date}
            aria-describedby={`${id}-problem`}
            aria-invalid={Boolean(problem)}
            onChange={(event) => {
              setEdited(event.target.value);
              setProblem("");
            }}
          />
        </label>
        <p role="alert" id={`${id}-problem`}>
          {problem}
        </p>
        <FormActions>
          <Button type="submit" disabled={saving}>
            Close account
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
