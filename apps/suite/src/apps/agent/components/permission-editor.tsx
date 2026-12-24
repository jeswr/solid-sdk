// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account } from "@jeswr/agent-model";
import { Button, Input, Label } from "@jeswr/suite-ui";
import type { FormEventHandler, ReactNode } from "react";
import type { UseFormReturn } from "react-hook-form";
import { accountBinding, providerName } from "../lib/accounts";
import { MEMORY_CATEGORIES } from "../lib/mandate-rules";
import type { EditorValues } from "../lib/mandates";

/** The two answers to one question, side by side. */
function Choice({ legend, help, children }: { legend: string; help: string; children: ReactNode }) {
  return (
    <fieldset className="agent-choice">
      <legend>{legend}</legend>
      <p className="agent-muted">{help}</p>
      <div className="agent-segments">{children}</div>
    </fieldset>
  );
}

export function PermissionEditor({
  form,
  accounts,
  bindings,
  note,
  disabled,
  onSubmit,
  onCancel,
}: {
  form: UseFormReturn<EditorValues>;
  accounts: readonly Account[];
  bindings: readonly string[];
  note: string;
  disabled: boolean;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onCancel(): void;
}) {
  const { register, setValue, watch, formState } = form;
  const transfer = watch("transfer");
  const currency = watch("currency");
  const confirm =
    transfer ||
    (watch("spend") > 0 &&
      [watch("SendMessage"), watch("BookAppointment"), watch("Remember")].includes("auto"));
  const problem = (name: keyof EditorValues) =>
    formState.errors[name] && <p role="alert">{formState.errors[name]?.message}</p>;
  return (
    <form
      className="agent-card agent-permissions-form"
      aria-labelledby="agent-edit-permissions"
      onSubmit={onSubmit}
    >
      <div>
        <h2 id="agent-edit-permissions">Choose what it may do</h2>
        <p className="agent-muted">
          {note || "Anything you leave out, your agent asks you about first."}
        </p>
      </div>
      <fieldset>
        <legend>Accounts it may use</legend>
        {bindings.map((binding) => (
          <label className="agent-check" key={binding}>
            <input type="checkbox" value={binding} {...register("bindings")} />
            {new Intl.ListFormat("en-GB").format(
              accounts
                .filter((a) => accountBinding(a) === binding)
                .map((a) => a.label ?? providerName(a.provider)),
            )}
          </label>
        ))}
        {problem("bindings")}
      </fieldset>
      <fieldset>
        <legend>Who it may write to</legend>
        <p className="agent-muted">Your own accounts. It never writes to anyone else.</p>
        {accounts
          .filter((a) => a.channelHandleHash)
          .map((a) => (
            <label className="agent-check" key={a.id}>
              <input type="checkbox" value={a.channelHandleHash} {...register("recipients")} />
              {a.label ?? providerName(a.provider)}
            </label>
          ))}
        {problem("recipients")}
      </fieldset>
      {(
        [
          ["SendMessage", "Send messages", "To the accounts you ticked above."],
          ["BookAppointment", "Book appointments", "Up to the daily spending limit below."],
          ["Remember", "Remember things about you", "So you don't have to say them twice."],
        ] as const
      ).map(([action, label, help]) => (
        <Choice key={action} legend={label} help={help}>
          <label>
            <input type="radio" value="ask" {...register(action)} />
            Ask me first
          </label>
          <label>
            <input type="radio" value="auto" {...register(action)} />
            Do it by itself
          </label>
        </Choice>
      ))}
      <Choice legend="Move money" help="It can never do this by itself.">
        <label>
          <input
            type="radio"
            name="transfer"
            checked={!transfer}
            onChange={() => setValue("transfer", false, { shouldDirty: true })}
          />
          Never
        </label>
        <label>
          <input
            type="radio"
            name="transfer"
            checked={transfer}
            onChange={() => setValue("transfer", true, { shouldDirty: true })}
          />
          Ask me first
        </label>
      </Choice>
      <fieldset>
        <legend>Limits</legend>
        <div className="agent-fields">
          <div>
            <Label htmlFor="daily-sends">Messages a day</Label>
            <Input
              id="daily-sends"
              type="number"
              min={0}
              {...register("sends", { valueAsNumber: true })}
            />
            {problem("sends")}
          </div>
          <div>
            <Label htmlFor="recipient-limit">To the same person</Label>
            <Input
              id="recipient-limit"
              type="number"
              min={0}
              {...register("perRecipient", { valueAsNumber: true })}
            />
            {problem("perRecipient")}
          </div>
          <div>
            <Label htmlFor="spend-cap">
              Spending a day ({currency === "GBP" ? "£" : currency})
            </Label>
            <Input
              id="spend-cap"
              type="number"
              min={0}
              step="0.01"
              {...register("spend", { valueAsNumber: true })}
            />
            {problem("spend")}
          </div>
          <div>
            <Label htmlFor="valid-until">Last day</Label>
            <Input
              id="valid-until"
              type="date"
              required
              min={new Date().toISOString().slice(0, 10)}
              max={new Date(Date.now() + 364 * 86400000).toISOString().slice(0, 10)}
              {...register("until")}
            />
            {problem("until")}
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>What it may use about you</legend>
        <p className="agent-muted">
          What you have approved it to remember, by kind. It uses only the kinds ticked here, now
          and for anything you approve later. Untick everything to turn this off.
        </p>
        {MEMORY_CATEGORIES.map((category) => (
          <label className="agent-check" key={category.id}>
            <input type="checkbox" value={category.id} {...register("memoryScope")} />
            {category.label}
          </label>
        ))}
      </fieldset>
      {confirm && (
        <div className="agent-notice agent-confirm" data-tone="warn">
          <p>
            {transfer
              ? "You are letting your agent ask to move money."
              : "You are letting your agent spend money without asking you each time."}
          </p>
          <Label htmlFor="permission-confirm">Type CONFIRM to allow this</Label>
          <Input id="permission-confirm" autoComplete="off" {...register("confirm")} />
          {formState.errors.confirm && <p role="alert">Type CONFIRM to go on.</p>}
        </div>
      )}
      <div className="agent-card-foot">
        <Button type="submit" disabled={disabled}>
          Review permissions
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
