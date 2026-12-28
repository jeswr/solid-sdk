// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
} from "@jeswr/suite-ui";
import { DateTimeField } from "@jeswr/suite-ui/date-time";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { useDiscardQuestion } from "@/components/discard-question";
import { measurementTime } from "../lib/browser/measurement-time";
import { LogConflict, manualReadings } from "../lib/browser/pending";
import {
  CATALOGUE,
  canonicalValue,
  isImported,
  isUntimed,
  isUnusual,
  type MetricId,
  startsAsleep,
  valueIn,
} from "../lib/data/metrics";
import { changesTo, ReadingChangedError, type ReadingCopies } from "../lib/data/readings";
import { isToCome, shift } from "../lib/diary-time";
import { splitOf as sizeSplit, type Units, unitOf, units } from "../lib/display-units";
import { measuredNumber, readingText, wholeNumber } from "../lib/format";
import { METRICS, type Measurement, type MetricKind } from "../lib/model";
import { HealthPrivacyError } from "../lib/model/privacy";
import { DidNotKeep } from "../state/device-log";
import { useHealth } from "../state/health-context";
import { useUnsavedForm } from "./unsaved";

const typedValue = (metric: MetricId, text: string) =>
  metric === "steps" ? wholeNumber(text) : measuredNumber(text);
const duration = {
  first: "Hours",
  second: "Minutes",
  per: 60,
  unit: "min",
  short: ["h", "min"],
} as const;
const splitOf = (unit: string) => (unit === "h" ? duration : sizeSplit(unit));

/** Also accept a pasted clock duration or a decimal number of hours. Two minutes
 * amounts are ambiguous, so ask which one to use instead of silently dropping one. */
function sleepMinutes({ value, second }: { value: string; second: string }) {
  const hr = value.trim();
  const min = second.trim();
  const clock = /^(\d+):([0-5]\d)$/.exec(hr);
  const hours = clock ? Number(clock[1]) : hr ? measuredNumber(hr) : 0;
  if (!(hours >= 0) || !Number.isFinite(hours))
    return { field: "value", message: "Enter hours, or a duration like 7:30." } as const;
  if ((clock || !Number.isInteger(hours)) && min && measuredNumber(min) !== 0)
    return {
      field: "second",
      message: "Leave Minutes blank when Hours includes minutes.",
    } as const;
  const minutes = clock ? Number(clock[2]) : min ? wholeNumber(min) : 0;
  if (!(minutes >= 0 && minutes < 60))
    return { field: "second", message: "Enter whole minutes from 0 to 59." } as const;
  const total = hours * 60 + minutes;
  if (!(total > 0) || !Number.isFinite(total))
    return { field: "value", message: "Enter how long you slept." } as const;
  return { total };
}
/** `kept` is the time the reading being changed already has, which may stay as it is. */
const schema = (parts: number, kept: number | undefined) =>
  z
    .object({
      metric: z.enum(CATALOGUE.map(({ id }) => id)),
      value: z.string(),
      second: z.string(),
      pulse: z.string(),
      unit: z.string(),
      at: z
        .string()
        .refine((value) => Number.isFinite(Date.parse(value)), "Choose a date and time")
        .refine(
          (value) => Date.parse(value) === kept || !isToCome(new Date(value)),
          "Choose a time that has passed",
        ),
      note: z.string().max(2000, "Keep notes under 2,000 characters"),
    })
    .superRefine((value, context) => {
      if (value.metric === "sleep" && value.unit === "h") {
        const sleep = sleepMinutes(value);
        if (sleep.field)
          context.addIssue({ code: "custom", path: [sleep.field], message: sleep.message });
        return;
      }
      if (
        value.metric === "blood-pressure" &&
        value.pulse.trim() &&
        !(measuredNumber(value.pulse) > 0)
      )
        context.addIssue({
          code: "custom",
          path: ["pulse"],
          message: "Enter a positive pulse, or leave it blank.",
        });
      const split = splitOf(value.unit);
      const rest = split && value.second.trim() ? measuredNumber(value.second) : 0;
      const first = typedValue(value.metric, value.value);
      // A baby weighs 0 st 11 lb: of an amount in two parts, only the whole has to be above 0.
      const positive = split && rest > 0 ? first >= 0 : first > 0;
      if (!positive)
        context.addIssue({
          code: "custom",
          path: ["value"],
          message:
            value.metric === "steps" && measuredNumber(value.value) > 0
              ? "Enter a whole number of steps"
              : split && !value.value.trim()
                ? `Enter ${split.first.toLowerCase()}, or 0 for none`
                : "Enter a positive number",
        });
      if (
        value.metric === "blood-pressure" &&
        parts > 1 &&
        !(typedValue(value.metric, value.second) > 0)
      )
        context.addIssue({
          code: "custom",
          path: ["second"],
          message: "Enter a positive diastolic value",
        });
      if (split && !(rest >= 0 && rest < split.per))
        context.addIssue({
          code: "custom",
          path: ["second"],
          message: `Enter ${split.second.toLowerCase()} from 0 up to ${split.per}`,
        });
    });
type Fields = z.infer<ReturnType<typeof schema>>;
const UNITS: Record<MetricId, { code: string; label: string }[]> = {
  steps: [{ code: "1", label: "steps" }],
  heartRate: [{ code: "/min", label: "bpm" }],
  sleep: [
    { code: "h", label: "hours and minutes" },
    { code: "min", label: "minutes only" },
  ],
  weight: [
    { code: "kg", label: "kg" },
    { code: "lb", label: "lb" },
    { code: "st", label: "stones and pounds" },
  ],
  "blood-pressure": [{ code: "mmHg", label: "mmHg" }],
  glucose: [
    { code: "mmol/L", label: "mmol/L" },
    { code: "mg/dL", label: "mg/dL" },
  ],
  temperature: [
    { code: "Cel", label: "°C" },
    { code: "[degF]", label: "°F" },
  ],
  oxygen: [{ code: "%", label: "%" }],
  height: [
    { code: "cm", label: "cm" },
    { code: "ft", label: "feet and inches" },
  ],
};
const kindsOf = (metric: MetricId): readonly MetricKind[] =>
  (CATALOGUE.find(({ id }) => id === metric) as (typeof CATALOGUE)[number]).kinds;
const tenths = (value: number) => Math.round(value * 10) / 10;
type Amount = Pick<Measurement, "kind" | "value">;
/** A stored value as the form shows it, in one part or two. Saving it untouched keeps the exact one. */
export function shown({ kind, value }: Amount, unit: string): [first: string, second: string] {
  const split = splitOf(unit);
  if (!split) return [String(Math.round(valueIn(kind, value, unit) * 100) / 100), ""];
  const whole = unit === "h" ? Math.round(value / 60) : tenths(valueIn(kind, value, split.unit));
  const first = Math.floor(whole / split.per);
  return [String(first), String(tenths(whole - first * split.per))];
}
/** Whether the fields still say this amount, in the unit they are in. The second one is diastolic. */
function says(fields: Fields, amount: Amount, index = 0): boolean {
  const [first, rest] = shown(amount, fields.unit);
  return splitOf(fields.unit)
    ? fields.value === first && fields.second === rest
    : fields[index ? "second" : "value"] === first;
}
/**
 * The amount to convert when another unit is picked: what Health itself filled in, or one typed in
 * two parts, which nobody means as anything else. Null keeps a single typed number as it is, because
 * then its unit is what was wrong.
 */
function toConvert(fields: Fields, filled: Amount | undefined): Amount | null {
  const kind = kindsOf(fields.metric)[0] as MetricKind;
  if (filled?.kind === kind && says(fields, filled)) return filled;
  if (kind === "sleep") {
    const minutes = fields.unit === "h" ? sleepMinutes(fields).total : measuredNumber(fields.value);
    return minutes && minutes > 0 ? { kind, value: minutes * 60 } : null;
  }
  const split = splitOf(fields.unit);
  if (!split || !fields.value.trim() || !fields.second.trim()) return null;
  const whole = measuredNumber(fields.value) * split.per + measuredNumber(fields.second);
  return whole >= 0 ? { kind, value: canonicalValue(kind, whole, split.unit) } : null;
}
const unitFor = (metric: MetricId, shownIn: Units): string =>
  unitOf(metric as MetricKind, shownIn) ?? UNITS[metric][0]?.code ?? "";
/** The fields as they start out: empty, or what the reading being changed says. */
function initial(
  metric: MetricId,
  editing: readonly Measurement[] | undefined,
  shownIn: Units,
): Fields {
  const [first, other] = editing ?? [];
  // The form still says the metric before while it is given a reading of another one.
  const measured = CATALOGUE.find(({ kinds }) => kinds.some((kind) => kind === first?.kind));
  const unit = unitFor(measured?.id ?? metric, shownIn);
  const [value, rest] = first ? shown(first, unit) : ["", ""];
  return {
    metric,
    value,
    second: other ? shown(other, unit)[0] : rest,
    pulse: "",
    unit,
    at: (first?.at ?? new Date()).toISOString(),
    note: first?.note ?? "",
  };
}
/** The fields as the readings they make, in stored units. `same` ones still say what is stored. */
function typedReadings(values: Fields, editing: readonly Measurement[] | undefined) {
  const split = splitOf(values.unit);
  const kinds: readonly MetricKind[] = editing?.map(({ kind }) => kind) ?? kindsOf(values.metric);
  return kinds.map((kind, index) => {
    const from = editing?.[index];
    const fields = split ? (["value", "second"] as const) : ([index ? "second" : "value"] as const);
    const [first, rest] = fields.map((field) =>
      values[field].trim() ? typedValue(values.metric, values[field]) : 0,
    ) as [number, number?];
    return {
      kind,
      value:
        kind === "sleep" && values.unit === "h"
          ? canonicalValue(kind, sleepMinutes(values).total as number, "min")
          : split
            ? canonicalValue(kind, first * split.per + (rest as number), split.unit)
            : canonicalValue(kind, first, values.unit),
      same: from !== undefined && says(values, from, index),
    };
  });
}
/** Ask about likely typing slips without changing what the person typed. */
async function checkReading(
  { store, device, loadedWeights }: ReturnType<typeof useHealth>,
  values: Fields,
  editing?: readonly Measurement[],
) {
  const readings = typedReadings(values, editing);
  const [first, other] = readings;
  if (!first || readings.every(({ same }) => same)) return "";
  const swapped = first.kind === "systolic" && other && first.value <= other.value;
  const pulse =
    values.metric === "blood-pressure" && values.pulse.trim() ? measuredNumber(values.pulse) : null;
  const pulseWarning =
    pulse !== null && isUnusual("heartRate", pulse) ? `Pulse of ${pulse} bpm is unusual.` : "";
  if (swapped || pulseWarning)
    return [
      swapped ? "Are these the wrong way round? Check the top and bottom numbers." : "",
      pulseWarning,
    ]
      .filter(Boolean)
      .join(" ");
  if (readings.some(({ kind, value, same }) => !same && isUnusual(kind, value)))
    return "is unusual. Save anyway?";
  if (first.kind !== "weight") return "";
  const at = new Date(values.at);
  // Backdated entries should be compared with what preceded them. Editing only a note
  // bypasses this check, and a weight never supplies its own comparison.
  const start = shift(at, -30);
  const recent = device.offline
    ? loadedWeights()
    : await store.metric("weight", { start, end: new Date(at.getTime() + 1) }).catch(loadedWeights);
  const local = device.entries.flatMap((item) =>
    item.type === "reading" ? manualReadings(store, item) : [],
  );
  const previous = [...recent, ...local]
    .filter(
      (item) =>
        item.kind === "weight" &&
        item.at >= start &&
        item.at <= at &&
        item.iri !== editing?.[0]?.iri,
    )
    .sort((a, b) => Number(b.at) - Number(a.at))[0];
  if (!previous || Math.abs(first.value / previous.value - 1) <= 0.1 + Number.EPSILON) return "";
  return `Your last weight was ${readingText("weight", previous.value)}. Save anyway?`;
}
/** What the form would lose: what differs from the reading, or what was typed into a new one. */
const holdsMore = (
  now: Fields,
  editing: readonly Measurement[] | undefined,
  shownIn: Units,
  openedAt: string | undefined,
) => {
  if (!editing)
    return (
      (openedAt !== undefined && now.at !== openedAt) ||
      [now.value, now.second, now.pulse, now.note].some((text) => text.trim() !== "")
    );
  // Not filled in with this reading yet.
  if (!kindsOf(now.metric).includes(editing[0]?.kind as MetricKind)) return false;
  const start = initial(now.metric, editing, shownIn);
  return (
    now.at !== start.at ||
    now.note !== start.note ||
    // The same reading in another unit is no change.
    editing.some((from, index) => !says(now, from, index))
  );
};
/** What a sheet gives focus back to: for a menu item, the button of the menu, which outlives it. */
export function openedBy(): HTMLElement | null {
  const active = document.activeElement;
  const menu = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  const opener = menu ? document.getElementById(menu) : active;
  return opener instanceof HTMLElement && opener !== document.body ? opener : null;
}
const phoneSheet = () => matchMedia("(max-width: 767px)");
export function useSheetSide() {
  const [side, setSide] = useState<"bottom" | "right">("right");
  useEffect(() => {
    const media = phoneSheet();
    const update = () => setSide(media.matches ? "bottom" : "right");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return side;
}
export function MeasurementSheet({
  metric,
  chosen = false,
  editing,
  onClose,
}: {
  metric: MetricId | null;
  /** Whether what to measure was picked already, so that the value is what comes next. */
  chosen?: boolean | undefined;
  /** The saved reading to change; two for blood pressure, systolic first. */
  editing?: readonly Measurement[] | undefined;
  onClose(): void;
}) {
  const health = useHealth();
  const { add, editReading, store } = health;
  const side = useSheetSide();
  const trigger = useRef<HTMLElement | null>(null);
  const generation = useRef(0);
  const operationId = useRef("");
  // The units the form opened with, which stay its own when another choice arrives meanwhile.
  const shownIn = useRef(units());
  // The amount that Health last filled in, which is converted when another unit is picked.
  const filled = useRef<Amount>(undefined);
  // What an unfinished move to another month saved there, so a retry leaves nothing twice.
  const copies = useRef<ReadingCopies>(new Map());
  const parts = editing?.length ?? 2;
  const kept = editing?.[0]?.at.getTime();
  const resolver = useMemo(() => zodResolver(schema(parts, kept)), [parts, kept]);
  const form = useForm<Fields>({
    resolver,
    defaultValues: initial(metric ?? "weight", undefined, units()),
  });
  const selected = form.watch("metric");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Switching metrics resets the number fields but keeps the time and note.
  const [openedAt, setOpenedAt] = useState<string>();
  const fields = form.watch();
  const { close, question } = useUnsavedForm(
    metric !== null && holdsMore(fields, editing, shownIn.current, openedAt),
    editing ? "Discard your changes?" : "Discard this measurement?",
    onClose,
  );
  // The unusual reading that was asked about. Changing what it says takes the question away.
  const [asked, setAsked] = useState<{ key: string; message: string } | null>(null);
  const measured = JSON.stringify([
    fields.metric,
    fields.value,
    fields.second,
    fields.pulse,
    fields.unit,
    fields.at,
  ]);
  const asking = asked?.key === measured ? asked.message : "";
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (asking || error) notice.current?.scrollIntoView?.({ block: "center" });
  }, [asking, error]);
  const { reset, setValue } = form;
  // A second field can mean a pressure, pounds, inches or minutes. Never
  // silently reinterpret it, or lose a pulse hidden by switching metrics.
  const nextMetric = useRef(selected);
  const switchMetric = useDiscardQuestion(
    !!metric && [fields.value, fields.second, fields.pulse].some((text) => text.trim() !== ""),
    "Discard these numbers to change the metric?",
    () => {
      operationId.current = crypto.randomUUID();
      filled.current = undefined;
      reset({
        ...initial(nextMetric.current, undefined, shownIn.current),
        at: fields.at,
        note: fields.note,
      });
      setAsked(null);
      setError("");
    },
  );
  useEffect(() => {
    generation.current++;
    setSaving(false);
    if (metric) {
      operationId.current = crypto.randomUUID();
      copies.current = new Map();
      shownIn.current = units();
      filled.current = editing?.[0];
      const defaults = initial(metric, editing, shownIn.current);
      setOpenedAt(defaults.at);
      reset(defaults);
      setError("");
      setAsked(null);
    }
  }, [metric, editing, reset]);
  useEffect(() => {
    setValue("unit", unitFor(selected, shownIn.current));
  }, [selected, setValue]);
  const split = splitOf(fields.unit);
  const hasSecond = split !== null || (selected === "blood-pressure" && parts > 1);
  const imported = editing?.some(isImported) ?? false;
  const onlyDiastolic = editing?.length === 1 && editing[0]?.kind === "diastolic";
  const changeUnit = (unit: string) => {
    const amount = toConvert(fields, filled.current);
    if (!amount) {
      // Keep invalid or incomplete two-part amounts in view for correction.
      if (split && fields.second.trim()) {
        setValue("unit", fields.unit);
        void form.trigger(["value", "second"]);
      }
      return;
    }
    filled.current = amount;
    const [first, rest] = shown(amount, unit);
    const shouldValidate = form.formState.isSubmitted;
    setValue("value", first, { shouldValidate });
    setValue("second", rest, { shouldValidate });
  };
  const change = async (values: Fields, readings: readonly Measurement[]) => {
    const at = new Date(values.at);
    const typed = typedReadings(values, readings);
    const edits = readings.map((from, index) => {
      const { value, same } = typed[index] as (typeof typed)[number];
      return [from, { value: same ? from.value : value, at, note: values.note }] as const;
    });
    await editReading(changesTo(store, edits), copies.current);
  };
  return (
    <Sheet
      open={metric !== null}
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <SheetContent
        className="hlt-sheet"
        side={side}
        onOpenAutoFocus={(event) => {
          trigger.current = openedBy();
          // The phone keyboard can open on the number straight away, including
          // when the sheet first mounts before useSheetSide's effect.
          if (!chosen && !phoneSheet().matches && !matchMedia("(pointer: coarse)").matches) return;
          event.preventDefault();
          document.getElementById("hlt-value")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = trigger.current;
          (target?.isConnected ? target : document.getElementById("main-content"))?.focus();
        }}
      >
        <SheetTitle>{editing ? "Edit measurement" : "Add measurement"}</SheetTitle>
        <SheetDescription>
          {!editing
            ? "Save a reading to your private Health records."
            : imported
              ? "This reading was imported. If you correct it, importing the same file again keeps your correction."
              : "Correct this reading or its note."}
        </SheetDescription>
        <form
          className="hlt-form"
          onSubmit={form.handleSubmit(async (values) => {
            const request = generation.current;
            setSaving(true);
            setError("");
            try {
              if (!asking) {
                const message = await checkReading(health, values, editing);
                if (request !== generation.current) return;
                if (message) {
                  setAsked({ key: measured, message });
                  return;
                }
              }
              if (editing) await change(values, editing);
              else if (values.metric === "blood-pressure") {
                await add(
                  "blood-pressure",
                  typedValue(values.metric, values.value),
                  values.unit,
                  new Date(values.at),
                  values.note,
                  typedValue(values.metric, values.second),
                  operationId.current,
                  values.pulse.trim() ? measuredNumber(values.pulse) : undefined,
                );
              } else {
                const [typed] = typedReadings(values, undefined);
                await add(
                  values.metric,
                  (typed as { value: number }).value,
                  METRICS[values.metric].unitCode,
                  new Date(values.at),
                  values.note,
                  undefined,
                  operationId.current,
                );
              }
              if (request === generation.current) onClose();
            } catch (reason) {
              if (request !== generation.current) return;
              if (reason instanceof DidNotKeep) {
                setError("Your reading is still here. Try again when you're online.");
                return;
              }
              if (reason instanceof LogConflict || reason instanceof HealthPrivacyError) {
                setError(reason.message);
                return;
              }
              setError(
                reason instanceof ReadingChangedError
                  ? "This reading changed elsewhere. Check the saved readings before making more changes."
                  : copies.current.size
                    ? "The change wasn't finished, so this reading may be listed twice. Save again to finish it."
                    : editing
                      ? "Couldn't save this change. If the reading changed elsewhere, close this form and open it again. Otherwise check your connection and try again."
                      : "Couldn't save this measurement. Check your connection and try again. Your storage must allow private Health records.",
              );
            } finally {
              if (request === generation.current) setSaving(false);
            }
          })}
        >
          <fieldset className="hlt-form-fields" disabled={saving}>
            {!editing && (
              <>
                <label htmlFor="hlt-metric">Metric</label>
                <select
                  id="hlt-metric"
                  value={selected}
                  onChange={(event) => {
                    nextMetric.current = event.target.value as MetricId;
                    if (nextMetric.current !== selected) switchMetric.close();
                  }}
                >
                  {CATALOGUE.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </>
            )}
            <label htmlFor="hlt-value">
              {split
                ? split.first
                : onlyDiastolic
                  ? "Diastolic"
                  : selected === "blood-pressure"
                    ? "Systolic"
                    : "Value"}
            </label>
            <Input
              id="hlt-value"
              inputMode="decimal"
              {...form.register("value")}
              aria-invalid={!!form.formState.errors.value}
              aria-describedby={
                fields.unit === "h" ? "hlt-value-error hlt-hours-help" : "hlt-value-error"
              }
            />
            <p id="hlt-value-error" role="alert">
              {form.formState.errors.value?.message}
            </p>
            {fields.unit === "h" && (
              <p id="hlt-hours-help" className="hlt-muted hlt-small">
                Use both boxes or type 7:30 in Hours.
              </p>
            )}
            {hasSecond && (
              <>
                <label htmlFor="hlt-second">{split ? split.second : "Diastolic"}</label>
                <Input
                  id="hlt-second"
                  inputMode="decimal"
                  {...form.register("second")}
                  aria-invalid={!!form.formState.errors.second}
                  aria-describedby="hlt-second-error"
                />
                <p id="hlt-second-error" role="alert">
                  {form.formState.errors.second?.message}
                </p>
              </>
            )}
            {selected === "blood-pressure" && !editing && (
              <>
                <label htmlFor="hlt-pulse">Pulse (optional, bpm)</label>
                <Input
                  id="hlt-pulse"
                  inputMode="decimal"
                  {...form.register("pulse")}
                  aria-invalid={!!form.formState.errors.pulse}
                  aria-describedby="hlt-pulse-error hlt-pulse-hint"
                />
                <p id="hlt-pulse-error" role="alert">
                  {form.formState.errors.pulse?.message}
                </p>
                <p id="hlt-pulse-hint" className="hlt-muted hlt-small">
                  Also records your heart rate at this time.
                </p>
              </>
            )}
            <label htmlFor="hlt-unit">Unit</label>
            <select
              id="hlt-unit"
              {...form.register("unit", { onChange: (event) => changeUnit(event.target.value) })}
            >
              {UNITS[selected].map((unit) => (
                <option key={unit.code} value={unit.code}>
                  {unit.label}
                </option>
              ))}
            </select>
            <Controller
              control={form.control}
              name="at"
              render={({ field }) => (
                <DateTimeField
                  label={
                    selected !== "sleep"
                      ? "Date and time"
                      : editing?.some(startsAsleep)
                        ? "When you fell asleep"
                        : "When you woke up"
                  }
                  value={field.value ? { kind: "dateTime", dateTime: field.value } : null}
                  onChange={(value) => field.onChange(measurementTime(value))}
                  hint="Try yesterday 6pm or Mon 9am."
                />
              )}
            />
            {editing?.some(isUntimed) && (
              <p className="hlt-muted hlt-small">
                No time was recorded for this reading, so noon stands in for it. Choose a time if
                you know it.
              </p>
            )}
            <p className="hlt-muted hlt-small">
              A day without a time is saved as now for today, and as noon for any other day.
            </p>
            <p role="alert">{form.formState.errors.at?.message}</p>
            <label htmlFor="hlt-note">Note (optional)</label>
            <Textarea id="hlt-note" {...form.register("note")} aria-describedby="hlt-note-error" />
            <p id="hlt-note-error" role="alert">
              {form.formState.errors.note?.message}
            </p>
          </fieldset>
          {asking && (
            <p role="alert" ref={notice}>
              {fields.unit === "h"
                ? readingText("sleep", (sleepMinutes(fields).total ?? 0) * 60)
                : split
                  ? `${fields.value.trim()} ${split.short[0]} ${fields.second.trim() || 0} ${split.short[1]}`
                  : `${[fields.value, ...(hasSecond ? [fields.second] : [])]
                      .map((text) => text.trim())
                      .join(
                        " / ",
                      )} ${UNITS[selected].find(({ code }) => code === fields.unit)?.label}`}
              {asking.startsWith("is ") ? " " : ". "}
              {asking}
            </p>
          )}
          {error && (
            <p role="alert" ref={notice}>
              {error}
            </p>
          )}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting} aria-live="polite">
              {form.formState.isSubmitting
                ? "Saving…"
                : asking
                  ? "Save anyway"
                  : "Save measurement"}
            </Button>
          </div>
        </form>
        {question}
        {switchMetric.question}
      </SheetContent>
    </Sheet>
  );
}
