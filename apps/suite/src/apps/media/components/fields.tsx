// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { type MediaEntry, type MediaKind, MediaPrivacyError } from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";
import { Input, Label } from "@jeswr/suite-ui";
import { BookOpen, Clapperboard, Gamepad2, Tv } from "lucide-react";
import {
  type ChangeEvent,
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { progressUnitFor } from "../lib/progress";
import { creatorLabel, KIND_LABELS, SHELF_KINDS, type ShelfKind } from "../lib/view";

export const KIND_ICONS = { film: Clapperboard, tv: Tv, book: BookOpen, game: Gamepad2 };

export function Field({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & Omit<ComponentProps<typeof Input>, "id">) {
  const id = useId();
  const date = props.type === "date";
  const [empty, setEmpty] = useState(!props.defaultValue);
  return (
    <div
      className={date ? "media-field media-date" : "media-field"}
      data-empty={(date && empty) || undefined}
    >
      {date ? (
        <div className="media-date-label">
          <Label htmlFor={id}>{label}</Label>
          {empty && (
            <span className="media-small" aria-hidden="true">
              Not set
            </span>
          )}
        </div>
      ) : (
        <Label htmlFor={id}>{label}</Label>
      )}
      <Input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
        {...(date
          ? {
              onChange: (event: ChangeEvent<HTMLInputElement>) => {
                setEmpty(!event.target.value);
                props.onChange?.(event);
              },
            }
          : {})}
      />
      {hint && (
        <p id={`${id}-hint`} className="media-small">
          {hint}
        </p>
      )}
    </div>
  );
}
/**
 * A few choices side by side: arrow keys move between them, as in any set of radio buttons. With
 * `settle`, moving by keys only counts once the group is left or Enter is pressed, so that passing
 * a choice doesn't make it.
 */
export function Choices<T extends string>({
  legend,
  hideLegend = false,
  value,
  options,
  disabled = false,
  settle = false,
  stacked = false,
  onChange,
}: {
  legend: string;
  hideLegend?: boolean;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  disabled?: boolean;
  settle?: boolean;
  /** Icons above their labels, so that all choices fit in one row. */
  stacked?: boolean;
  onChange: (value: T) => void;
}) {
  const name = useId();
  const [passing, setPassing] = useState<T>();
  const byKeys = useRef(false);
  const make = () => {
    byKeys.current = false;
    if (passing === undefined) return;
    setPassing(undefined);
    if (passing !== value) onChange(passing);
  };
  const latest = useRef(make);
  latest.current = make;
  useEffect(() => () => latest.current(), []);
  return (
    <fieldset
      className="media-choices"
      data-stacked={stacked || undefined}
      disabled={disabled}
      onKeyDown={(event) => {
        if (event.key.startsWith("Arrow")) byKeys.current = settle;
        else if (event.key === "Enter") make();
      }}
      onPointerDown={() => {
        byKeys.current = false;
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) make();
      }}
    >
      <legend className={hideLegend ? "sr-only" : undefined}>{legend}</legend>
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === (passing ?? value)}
              onChange={() => {
                if (byKeys.current) return setPassing(option.value);
                setPassing(undefined);
                onChange(option.value);
              }}
            />
            <span>
              {option.icon}
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function KindChoices({
  value,
  disabled,
  onChange,
}: {
  value: MediaKind;
  disabled?: boolean;
  onChange: (kind: MediaKind) => void;
}) {
  return (
    <Choices<MediaKind>
      legend="Kind"
      stacked
      value={value}
      disabled={disabled ?? false}
      onChange={onChange}
      options={[
        ...SHELF_KINDS.map((kind: ShelfKind) => {
          const Icon = KIND_ICONS[kind];
          return {
            value: kind,
            label: KIND_LABELS[kind],
            icon: <Icon size={18} aria-hidden="true" />,
          };
        }),
        // Single episodes come from imports; nobody is asked to choose between the two.
        ...(value === "episode" ? [{ value, label: KIND_LABELS.episode }] : []),
      ]}
    />
  );
}
/** The optional facts of a work, read from the form when it is submitted. */
export function WorkFields({
  kind,
  data,
  onChange,
}: {
  kind: MediaKind;
  data?: MediaEntry | undefined;
  onChange?: () => void;
}) {
  return (
    <div className="media-field-pair">
      <Field
        label={creatorLabel(kind)}
        name="creator"
        defaultValue={data?.creator}
        maxLength={500}
        onChange={onChange}
      />
      <Field
        label="Year"
        name="year"
        type="number"
        inputMode="numeric"
        min={1000}
        max={9999}
        defaultValue={data?.year}
        onChange={onChange}
      />
    </div>
  );
}
/** How many pages a book has, or a season episodes. */
export function LengthField({
  kind,
  ...props
}: { kind: MediaKind } & Pick<
  ComponentProps<typeof Input>,
  "value" | "defaultValue" | "onChange"
>) {
  return (
    <Field
      label={kind === "book" ? "Number of pages" : "Episodes in the season"}
      name="progressTotal"
      type="number"
      inputMode="numeric"
      min={1}
      max={999999}
      {...props}
    />
  );
}
/** How long it is, and for a series which season that is about. */
export function CountFields({ kind, data }: { kind: MediaKind; data: MediaEntry }) {
  const unit = progressUnitFor(kind);
  if (!unit) return null;
  // Pages say nothing about episodes, so another kind starts without them.
  const same = unit === progressUnitFor(data.kind) ? data : undefined;
  return (
    <div className="media-field-pair" key={unit}>
      {kind === "tv" && (
        <Field
          label="Season"
          name="season"
          type="number"
          inputMode="numeric"
          min={0}
          max={9999}
          defaultValue={same?.season}
        />
      )}
      <LengthField kind={kind} defaultValue={same?.progressTotal} />
    </div>
  );
}
export function formReader(form: HTMLFormElement) {
  const values = new FormData(form);
  const text = (name: string) => String(values.get(name) ?? "").trim() || undefined;
  return {
    text,
    number: (name: string) => {
      const value = text(name);
      return value === undefined ? undefined : Number(value);
    },
  };
}
/** Fills in a field that the form itself keeps. */
export function fillField(form: HTMLFormElement | null, name: string, value: string | number) {
  const field = form?.elements.namedItem(name);
  if (field instanceof HTMLInputElement) field.value = String(value);
}
/** Explain access and space errors without asking people to reconnect. */
export function storageProblem(error: unknown): string | undefined {
  if (!(error instanceof StorageError)) return;
  if (error.code === "unauthenticated") return "Sign in again to open your Media folder.";
  if (error.code === "forbidden")
    return "You don’t have access. Check that you’re using the right account.";
  if (error.code === "insufficient-storage")
    return "Your pod is full. Free up some space and try again.";
}
export function saveError(error: unknown): string {
  if (error instanceof TypeError || error instanceof MediaPrivacyError) return error.message;
  if (error instanceof StorageError && error.code === "precondition-failed")
    return "This item was changed somewhere else. Your changes are still here. Save again to keep them.";
  const problem = storageProblem(error);
  if (error instanceof StorageError && error.committedUrl)
    return `Couldn't save this and confirm the result. ${problem ? `${problem} ` : ""}Check your shelf before trying again.`;
  return problem
    ? `Couldn't save this. ${problem} Your changes are still here.`
    : "Couldn't save this. Your changes are still here. Try again.";
}
