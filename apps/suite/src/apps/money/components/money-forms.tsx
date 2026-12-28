// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useDiscardQuestion } from "@/components/discard-question";
import { readNumber, whichNumber } from "@/lib/amounts";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { accountTypes, createAccount } from "../lib/data/accounts";
import { resolveCategory } from "../lib/data/categories";
import { supportedCurrency } from "../lib/data/reports";
import { minorUnits } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { CategoryIcon, type CategoryLook, categoryLook } from "./category-look";
import { localToday } from "./format";
import { useNewCategories } from "./new-categories";
export function MoneySelect({
  label,
  value,
  onChange,
  options,
  disabled = false,
  placeholder = "",
  error,
  id: given,
  invalid = false,
}: {
  label: string;
  /** For a form that moves focus to it. */
  id?: string | undefined;
  /** The choice has to change; the form says why. */
  invalid?: boolean | undefined;
  /** What is wrong with the choice. The field takes focus when this appears. */
  error?: string | undefined;
  /** Shown while nothing is chosen. */
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string; look?: CategoryLook }[];
  disabled?: boolean | undefined;
}) {
  const own = useId();
  const id = given ?? own;
  useEffect(() => {
    if (error) document.getElementById(id)?.focus();
  }, [error, id]);
  return (
    <div className="mon-field">
      <label htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          id={id}
          aria-label={label}
          {...(invalid && { "aria-invalid": true })}
          {...(error && { "aria-invalid": true, "aria-describedby": `${id}-error` })}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.look && <CategoryIcon look={option.look} small />}
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && (
        <p id={`${id}-error`} className="mon-rules-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
const NEW = "new";
/** A split or a statement can have several unfinished names. Don't let the
 * surrounding form save the old categories while any of them is still open. */
export function useCategoryDrafts() {
  const [count, setCount] = useState(0);
  const start = useCallback(() => {
    setCount((n) => n + 1);
    return () => setCount((n) => n - 1);
  }, []);
  return { start, editing: count > 0 };
}
export function CategorySelect({
  value,
  onChange,
  label = "Category",
  none = "Uncategorised",
  disabled,
  id,
  invalid,
  drafts,
}: {
  id?: string | undefined;
  invalid?: boolean | undefined;
  value?: string | undefined;
  onChange: (value: string | undefined) => void;
  label?: string;
  /** What having no category is called. */
  none?: string;
  disabled?: boolean | undefined;
  /** Offers to make one that is missing, without leaving what is being filled in. */
  drafts?: ReturnType<typeof useCategoryDrafts> | undefined;
}) {
  const { categories } = useMoney();
  const own = useId();
  const [adding, setAdding] = useState(false);
  const control = id ?? own;
  // A new one is saved first, and the form may have changed by then.
  const latest = useRef(onChange);
  latest.current = onChange;
  // The field that had the focus goes, so the list that comes back in its place takes it.
  const was = useRef(adding);
  useEffect(() => {
    if (was.current && !adding) document.getElementById(control)?.focus();
    was.current = adding;
  }, [adding, control]);
  if (adding && drafts)
    return (
      <NewCategory
        start={drafts.start}
        label={label}
        onDone={(made) => {
          setAdding(false);
          if (made) latest.current(made);
        }}
      />
    );
  return (
    <MoneySelect
      id={control}
      invalid={invalid}
      label={label}
      value={resolveCategory(value, categories) ?? "none"}
      onChange={(value) =>
        value === NEW ? setAdding(true) : onChange(value === "none" ? undefined : value)
      }
      disabled={disabled}
      options={[
        { value: "none", label: none },
        ...categories.map((c) => ({
          value: c.id,
          label: c.label,
          look: categoryLook(c.id, categories),
        })),
        ...(drafts ? [{ value: NEW, label: "New category…" }] : []),
      ]}
    />
  );
}
/** The name of a category that is missing, in the place of the list it was missing from. */
function NewCategory({
  label,
  onDone,
  start,
}: {
  label: string;
  start: () => () => void;
  /** With the new category's id, or that of one that has this name already; or without any. */
  onDone: (id?: string) => void;
}) {
  const { categories } = useMoney();
  const { create } = useNewCategories();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(start, [start]);
  useEffect(() => {
    // After the list it was chosen from has let go of the focus.
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const add = async () => {
    const wanted = name.trim();
    if (!wanted || busy) return;
    const same = categories.find((row) => row.label.trim().toLowerCase() === wanted.toLowerCase());
    if (same) return onDone(same.id);
    setBusy(true);
    const made = await create(wanted);
    // Not saved is said already; the name stays, to try again.
    if (made) onDone(made);
    else setBusy(false);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape in any of its controls gives it up.
    <div
      className="mon-field mon-new-category"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        // One that is being saved can't be taken back any more.
        if (!busy) onDone();
      }}
    >
      <label htmlFor={id}>
        <span className="sr-only">{label}: </span>New category
      </label>
      <div>
        <Input
          ref={input}
          id={id}
          aria-describedby={`${id}-hint`}
          value={name}
          readOnly={busy}
          placeholder="Such as Pets"
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // Not the form around it, which isn't finished.
              event.preventDefault();
              void add();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!name.trim()}
          // Not disabled while it saves, as that would leave the keyboard nowhere.
          aria-disabled={busy}
          onClick={() => void add()}
        >
          Add
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => onDone()}>
          Cancel
        </Button>
      </div>
      <span className="mon-hint" id={`${id}-hint`}>
        Add or cancel this category to continue.
      </span>
    </div>
  );
}
/** Keep Save above the keyboard even on a long form. */
export function FormActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="mon-entry-actions" data-form-actions="">
      {children}
    </div>
  );
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  initialFocus,
  unsaved = false,
  discard = "Discard your changes?",
  returnFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The id of the control to start on, when it is not the first. */
  initialFocus?: string | undefined;
  /** Something has been typed that closing would lose, so closing asks first. */
  unsaved?: boolean;
  /** The question it asks. */
  discard?: string;
  /** Where to go on closing when what opened it is gone. */
  returnFocus?: (() => HTMLElement | null | undefined) | undefined;
  children: React.ReactNode;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  const losing = open && unsaved;
  const { close, question } = useDiscardQuestion(losing, discard, () => onOpenChange(false));
  useEffect(() => (losing ? warnBeforeLeaving() : undefined), [losing]);
  return (
    // A shortcut may have opened this sheet without a press on the page. Once there is a
    // draft, Back must ask in the sheet just as Escape does, including on that first visit.
    <Dialog
      open={open}
      backLayer={losing || undefined}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <DialogContent
        className="mon-dialog"
        onOpenAutoFocus={(event) => {
          trigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const first = initialFocus && document.getElementById(initialFocus);
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onEscapeKeyDown={(event) => {
          // Escape closes an open list of suggestions or a new category first, then the sheet.
          if (
            document.activeElement?.matches(
              '[role="combobox"][aria-expanded="true"], .mon-new-category *',
            )
          )
            event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (trigger.current?.isConnected
            ? trigger.current
            : (returnFocus?.() ?? document.getElementById("main-content"))
          )?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {question}
      </DialogContent>
    </Dialog>
  );
}
/** An amount as it was typed. What it means depends on the currency, so see `typedAmount`. */
export const amountField = z.string().trim().min(1, "Enter an amount, such as 12.50");
/**
 * Reads an amount a person typed or pasted, exactly, or says what to put right. `known` is what
 * the form filled in itself, which is not in doubt however it looks.
 */
export function typedAmount(
  currency: string,
  typed: string,
  { known, anySign = false }: { known?: string | undefined; anySign?: boolean } = {},
): { value: string; message?: undefined } | { value?: undefined; message: string } {
  if (!supportedCurrency(currency))
    return {
      message: `Money doesn't know the currency ${currency}, so it can't save amounts in it.`,
    };
  const digits = minorUnits(currency);
  const read =
    typed === known
      ? ({ kind: "number", value: typed } as const)
      : readNumber(typed, { currency, digits });
  if (read.kind === "unclear") return { message: whichNumber(read) };
  if (read.kind === "unreadable")
    return {
      message: digits
        ? `Enter an amount in ${currency}, such as 12.50`
        : `Enter an amount in ${currency}, such as 1250`,
    };
  const { value } = read;
  // Nothing can store an amount that is more exact than its currency.
  if ((value.split(".")[1] ?? "").length > digits)
    return {
      message: digits
        ? `Enter an amount in ${currency} with ${digits} decimal places at most`
        : `Enter an amount in ${currency} without decimals`,
    };
  if (!anySign && !(Number(value) > 0)) return { message: "Enter an amount above zero" };
  return { value };
}
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
    "Choose a valid date",
  );
const accountSchema = z
  .object({
    name: z.string().trim().min(1, "Enter an account name"),
    type: z.enum(accountTypes),
    currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency"),
    openingBalance: amountField,
    date: date.refine(
      (value) => value <= localToday(),
      "Choose today or an earlier day as the opening date",
    ),
  })
  .superRefine((input, context) => {
    const problem = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message });
    if (!supportedCurrency(input.currency))
      return problem("currency", "Money doesn't know this currency. Choose one from the list.");
    const { message } = typedAmount(input.currency, input.openingBalance, { anySign: true });
    if (message !== undefined) problem("openingBalance", message);
  });
export function AccountDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (id: string) => void;
}) {
  const money = useMoney();
  const operation = useRef<string | null>(null);
  const generation = useRef(0);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<z.infer<typeof accountSchema>>({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      name: "",
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: money.today,
    },
  });
  useEffect(() => {
    ++generation.current;
    if (open) {
      operation.current = null;
      // The date changing at midnight mustn't reset the rest of an open draft.
      reset({
        name: "",
        type: "current",
        currency: "GBP",
        openingBalance: "0",
        date: localToday(),
      });
    }
    return () => {
      ++generation.current;
    };
  }, [open, reset]);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      unsaved={isDirty}
      discard="Discard this account?"
      title="Add account"
      description="Enter what your bank says you have on the opening date. Statements you import can go further back."
    >
      <form
        className="mon-form"
        onSubmit={handleSubmit(async (input) => {
          const request = generation.current;
          operation.current ??= crypto.randomUUID();
          const key = operation.current;
          let id = "";
          const saved = await money.mutate(async () => {
            const { value } = typedAmount(input.currency, input.openingBalance, { anySign: true });
            id = (
              await createAccount(money.session, key, { ...input, openingBalance: value as string })
            ).id;
          });
          if (saved && request === generation.current) {
            onCreated?.(id);
            onOpenChange(false);
          }
        })}
      >
        <label htmlFor="mon-money-forms-field-0">
          Account name
          <Input
            id="mon-money-forms-field-0"
            readOnly={isSubmitting}
            aria-describedby="mon-account-errors"
            {...register("name")}
            aria-invalid={Boolean(errors.name)}
          />
        </label>
        <MoneySelect
          label="Account type"
          value={watch("type")}
          disabled={isSubmitting}
          onChange={(value) =>
            setValue("type", value as (typeof accountTypes)[number], { shouldDirty: true })
          }
          options={accountTypes.map((value) => ({
            value,
            label: value.charAt(0).toUpperCase() + value.slice(1),
          }))}
        />
        <label htmlFor="mon-money-forms-field-1">
          Currency
          <Input
            id="mon-money-forms-field-1"
            readOnly={isSubmitting}
            aria-describedby="mon-account-errors"
            {...register("currency")}
            maxLength={3}
            list="mon-currencies"
          />
        </label>
        <datalist id="mon-currencies">
          {["GBP", "EUR", "USD", "JPY", "CHF", "CAD", "AUD"].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </datalist>
        <label htmlFor="mon-money-forms-field-2">
          Opening balance
          <Input
            id="mon-money-forms-field-2"
            readOnly={isSubmitting}
            aria-describedby="mon-account-errors"
            {...register("openingBalance")}
            inputMode="decimal"
          />
        </label>
        <label htmlFor="mon-money-forms-field-3">
          Opening date
          <Input
            id="mon-money-forms-field-3"
            readOnly={isSubmitting}
            aria-describedby="mon-account-errors"
            {...register("date")}
            type="date"
          />
        </label>
        <FormErrors errors={errors} id="mon-account-errors" />
        <p className="mon-hint">
          Balances are kept separately for each currency. No exchange rates are applied.
        </p>
        <FormActions>
          <Button type="submit" disabled={isSubmitting}>
            Add account
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
export function FormErrors({
  errors,
  id,
}: {
  errors: Record<string, { message?: string }>;
  id: string;
}) {
  return (
    <div role="alert" id={id}>
      {Object.entries(errors).map(([key, error]) => (
        <p key={key}>{error.message}</p>
      ))}
    </div>
  );
}
/** An exact amount as text, for names and places that take no markup. */
export function amountText(amount: string, currency: string) {
  // Format the integer with Intl, then substitute the exact decimal fraction.
  // Passing the complete amount through Number would round large balances.
  const [whole, fraction = ""] = amount.split(".");
  const defaults = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
  }).resolvedOptions();
  const minimum = Math.max(defaults.minimumFractionDigits ?? 0, fraction ? 1 : 0);
  const formatter = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: minimum,
    maximumFractionDigits: Math.max(defaults.maximumFractionDigits ?? 0, minimum),
  });
  const value = whole === "-0" ? -0 : BigInt(whole as string);
  return formatter
    .formatToParts(value)
    .map((part) => (part.type === "fraction" ? fraction.padEnd(minimum, "0") : part.value))
    .join("");
}
export function Amount({
  amount,
  currency,
  signed = false,
}: {
  amount: string;
  currency: string;
  signed?: boolean;
}) {
  const positive = signed && !amount.startsWith("-") && /[1-9]/.test(amount);
  return (
    <span dir="ltr" className={`mon-amount ${positive ? "mon-positive" : ""}`}>
      {positive ? "+" : ""}
      {amountText(amount, currency)}
    </span>
  );
}
