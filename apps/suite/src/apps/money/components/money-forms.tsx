// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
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
import { useEffect, useId, useRef } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { accountTypes, createAccount } from "../lib/data/accounts";
import { resolveCategory } from "../lib/data/categories";
import { minorUnits, parseMoney } from "../lib/reports";
import { useMoney } from "../state/money-context";
import { CategoryIcon, type CategoryLook, categoryLook } from "./category-look";
export function MoneySelect({
  label,
  value,
  onChange,
  options,
  disabled = false,
  placeholder = "",
  error,
}: {
  label: string;
  /** What is wrong with the choice. The field takes focus when this appears. */
  error?: string | undefined;
  /** Shown while nothing is chosen. */
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string; look?: CategoryLook }[];
  disabled?: boolean | undefined;
}) {
  const id = useId();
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
export function CategorySelect({
  value,
  onChange,
  label = "Category",
  disabled,
}: {
  value?: string | undefined;
  onChange: (value: string | undefined) => void;
  label?: string;
  disabled?: boolean | undefined;
}) {
  const { categories } = useMoney();
  return (
    <MoneySelect
      label={label}
      value={resolveCategory(value, categories) ?? "none"}
      onChange={(value) => onChange(value === "none" ? undefined : value)}
      disabled={disabled}
      options={[
        { value: "none", label: "Uncategorised" },
        ...categories.map((c) => ({
          value: c.id,
          label: c.label,
          look: categoryLook(c.id, categories),
        })),
      ]}
    />
  );
}
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  initialFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The id of the control to start on, when it is not the first. */
  initialFocus?: string | undefined;
  children: React.ReactNode;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
          // Escape closes an open list of suggestions first, then the sheet.
          if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))
            event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (trigger.current?.isConnected
            ? trigger.current
            : document.getElementById("main-content")
          )?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export const decimal = z
  .string()
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/, "Enter a decimal amount, such as 12.50");
export const positiveDecimal = decimal.refine(
  (value) => !value.startsWith("-") && Number(value) > 0,
  "Enter an amount above zero",
);
/** Says when an amount is more exact than its currency, which nothing can store. */
export function amountProblem(currency: string, amount: string): { message: string } | undefined {
  const digits = minorUnits(currency);
  if ((amount.split(".")[1] ?? "").length <= digits) return undefined;
  return {
    message: digits
      ? `Enter an amount in ${currency} with ${digits} decimal places at most`
      : `Enter an amount in ${currency} without decimals`,
  };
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
    openingBalance: decimal,
    date,
  })
  .superRefine((input, context) => {
    try {
      parseMoney(input.currency, input.openingBalance);
    } catch {
      context.addIssue({
        code: "custom",
        path: ["openingBalance"],
        message: "Choose a supported currency and an amount with the correct decimal places.",
      });
    }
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
    formState: { errors, isSubmitting },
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
      reset({ name: "", type: "current", currency: "GBP", openingBalance: "0", date: money.today });
    }
    return () => {
      ++generation.current;
    };
  }, [open, reset, money.today]);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Add account"
      description="Start with the balance on your opening date."
    >
      <form
        className="mon-form"
        onSubmit={handleSubmit(async (input) => {
          const request = generation.current;
          operation.current ??= crypto.randomUUID();
          const key = operation.current;
          let id = "";
          const saved = await money.mutate(async () => {
            id = (await createAccount(money.session, key, input)).id;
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
            aria-describedby="mon-account-errors"
            {...register("name")}
            aria-invalid={Boolean(errors.name)}
          />
        </label>
        <MoneySelect
          label="Account type"
          value={watch("type")}
          onChange={(value) => setValue("type", value as (typeof accountTypes)[number])}
          options={accountTypes.map((value) => ({
            value,
            label: value.charAt(0).toUpperCase() + value.slice(1),
          }))}
        />
        <label htmlFor="mon-money-forms-field-1">
          Currency
          <Input
            id="mon-money-forms-field-1"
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
            aria-describedby="mon-account-errors"
            {...register("openingBalance")}
            inputMode="decimal"
          />
        </label>
        <label htmlFor="mon-money-forms-field-3">
          Opening date
          <Input
            id="mon-money-forms-field-3"
            aria-describedby="mon-account-errors"
            {...register("date")}
            type="date"
          />
        </label>
        <FormErrors errors={errors} id="mon-account-errors" />
        <p className="mon-hint">
          Balances are kept separately for each currency. No exchange rates are applied.
        </p>
        <Button type="submit" disabled={isSubmitting}>
          Add account
        </Button>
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
    <span className={`mon-amount ${positive ? "mon-positive" : ""}`}>
      {positive ? "+" : ""}
      {amountText(amount, currency)}
    </span>
  );
}
