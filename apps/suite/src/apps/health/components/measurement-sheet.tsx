// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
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
import { measurementTime } from "../lib/browser/measurement-time";
import {
  CATALOGUE,
  canonicalValue,
  displayValue,
  isImported,
  isUntimed,
  isUnusual,
  type MetricId,
  startsAsleep,
} from "../lib/data/metrics";
import { changesTo } from "../lib/data/readings";
import { isToCome } from "../lib/diary-time";
import { measuredNumber, wholeNumber } from "../lib/format";
import type { Measurement, MetricKind } from "../lib/model";
import { useHealth } from "../state/health-context";
import { useUnsavedForm } from "./unsaved";

const typedValue = (metric: MetricId, text: string) =>
  metric === "steps" ? wholeNumber(text) : measuredNumber(text);
/** `kept` is the time the reading being changed already has, which may stay as it is. */
const schema = (parts: number, kept: number | undefined) =>
  z
    .object({
      metric: z.enum(["steps", "heartRate", "sleep", "weight", "blood-pressure"]),
      value: z.string(),
      second: z.string(),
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
      if (!(typedValue(value.metric, value.value) > 0))
        context.addIssue({
          code: "custom",
          path: ["value"],
          message:
            value.metric === "steps" && measuredNumber(value.value) > 0
              ? "Enter a whole number of steps"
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
    });
type Fields = z.infer<ReturnType<typeof schema>>;
const UNITS: Record<MetricId, { code: string; label: string }[]> = {
  steps: [{ code: "1", label: "steps" }],
  heartRate: [{ code: "/min", label: "bpm" }],
  sleep: [
    { code: "h", label: "hours" },
    { code: "min", label: "minutes" },
  ],
  weight: [
    { code: "kg", label: "kg" },
    { code: "lb", label: "lb" },
  ],
  "blood-pressure": [{ code: "mmHg", label: "mmHg" }],
};
/** A stored value as the form shows it. Saving it untouched keeps the exact one. */
const shown = ({ kind, value }: Measurement) =>
  String(Math.round(displayValue(kind, value) * 100) / 100);
/** The fields as they start out: empty, or what the reading being changed says. */
function initial(metric: MetricId, editing: readonly Measurement[] | undefined): Fields {
  const [first, second] = editing ?? [];
  return {
    metric,
    value: first ? shown(first) : "",
    second: second ? shown(second) : "",
    unit: UNITS[metric][0]?.code ?? "",
    at: (first?.at ?? new Date()).toISOString(),
    note: first?.note ?? "",
  };
}
const FIELDS = ["value", "second", "unit", "at", "note"] as const;
/** What the form would lose: what differs from the reading, or what was typed into a new one. */
const holdsMore = (now: Fields, editing: readonly Measurement[] | undefined) => {
  if (!editing) return [now.value, now.second, now.note].some((text) => text.trim() !== "");
  const start = initial(now.metric, editing);
  return FIELDS.some((field) => now[field] !== start[field]);
};
/** What a sheet gives focus back to: for a menu item, the button of the menu, which outlives it. */
export function openedBy(): HTMLElement | null {
  const active = document.activeElement;
  const menu = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  const opener = menu ? document.getElementById(menu) : active;
  return opener instanceof HTMLElement && opener !== document.body ? opener : null;
}
export function useSheetSide() {
  const [side, setSide] = useState<"bottom" | "right">("right");
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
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
  const { add, editReading, store } = useHealth();
  const side = useSheetSide();
  const trigger = useRef<HTMLElement | null>(null);
  const generation = useRef(0);
  const operationId = useRef("");
  // What an unfinished move to another month saved there, so a retry leaves nothing twice.
  const copies = useRef(new Set<string>());
  const parts = editing?.length ?? 2;
  const kept = editing?.[0]?.at.getTime();
  const resolver = useMemo(() => zodResolver(schema(parts, kept)), [parts, kept]);
  const form = useForm<Fields>({
    resolver,
    defaultValues: initial(metric ?? "weight", undefined),
  });
  const selected = form.watch("metric");
  const [error, setError] = useState("");
  const fields = form.watch();
  const { close, question } = useUnsavedForm(
    metric !== null && holdsMore(fields, editing),
    editing ? "Discard your changes?" : "Discard this measurement?",
    onClose,
  );
  // The unusual reading that was asked about. Changing what it says takes the question away.
  const [asked, setAsked] = useState("");
  const measured = JSON.stringify([fields.metric, fields.value, fields.second, fields.unit]);
  const asking = asked === measured;
  const { reset, setValue } = form;
  useEffect(() => {
    generation.current++;
    if (metric) {
      operationId.current = crypto.randomUUID();
      copies.current = new Set();
      reset(initial(metric, editing));
      setError("");
      setAsked("");
    }
  }, [metric, editing, reset]);
  useEffect(() => {
    setValue("unit", UNITS[selected][0]?.code ?? "");
  }, [selected, setValue]);
  const imported = editing?.some(isImported) ?? false;
  const onlyDiastolic = editing?.length === 1 && editing[0]?.kind === "diastolic";
  /** Whether something typed here is outside what such a reading usually says. */
  const unusual = (values: Fields) => {
    const start = initial(values.metric, editing);
    const pressure = values.metric === "blood-pressure";
    const typed = [
      [pressure ? (onlyDiastolic ? "diastolic" : "systolic") : values.metric, "value"],
      ...(pressure && parts > 1 ? [["diastolic", "second"]] : []),
    ] as [MetricKind, "value" | "second"][];
    return typed.some(
      ([kind, field]) =>
        // A stored value that stays as it is has nothing to ask about.
        !(editing && values[field] === start[field] && values.unit === start.unit) &&
        isUnusual(
          kind,
          canonicalValue(kind, typedValue(values.metric, values[field]), values.unit),
        ),
    );
  };
  const change = async (values: Fields, readings: readonly Measurement[]) => {
    const at = new Date(values.at);
    const start = initial(values.metric, readings);
    const edits = readings.map((from, index) => {
      const field = index ? "second" : "value";
      const same = values[field] === start[field] && values.unit === start.unit;
      const value = same
        ? from.value
        : canonicalValue(from.kind, typedValue(values.metric, values[field]), values.unit);
      return [from, { value, at, note: values.note }] as const;
    });
    await editReading(changesTo(store, edits), copies.current);
  };
  return (
    <Sheet
      open={metric !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        className="hlt-sheet"
        side={side}
        onOpenAutoFocus={(event) => {
          trigger.current = openedBy();
          if (!chosen) return;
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
            if (!asking && unusual(values)) {
              setAsked(measured);
              return;
            }
            const request = generation.current;
            setError("");
            try {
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
                );
              } else
                await add(
                  values.metric,
                  typedValue(values.metric, values.value),
                  values.unit,
                  new Date(values.at),
                  values.note,
                  undefined,
                  operationId.current,
                );
              if (request === generation.current) onClose();
            } catch {
              if (request !== generation.current) return;
              setError(
                copies.current.size
                  ? "The change wasn't finished, so this reading may be listed twice. Save again to finish it."
                  : editing
                    ? "Couldn't save this change. If the reading changed elsewhere, close this form and open it again. Otherwise check your connection and try again."
                    : "Couldn't save this measurement. Check your connection and try again. Your storage must allow private Health records.",
              );
            }
          })}
        >
          {!editing && (
            <>
              <label htmlFor="hlt-metric">Metric</label>
              <select id="hlt-metric" {...form.register("metric")}>
                {CATALOGUE.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </>
          )}
          <label htmlFor="hlt-value">
            {onlyDiastolic ? "Diastolic" : selected === "blood-pressure" ? "Systolic" : "Value"}
          </label>
          <Input
            id="hlt-value"
            inputMode="decimal"
            {...form.register("value")}
            aria-invalid={!!form.formState.errors.value}
            aria-describedby="hlt-value-error"
          />
          <p id="hlt-value-error" role="alert">
            {form.formState.errors.value?.message}
          </p>
          {selected === "blood-pressure" && parts > 1 && (
            <>
              <label htmlFor="hlt-second">Diastolic</label>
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
          <label htmlFor="hlt-unit">Unit</label>
          <select id="hlt-unit" {...form.register("unit")}>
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
              />
            )}
          />
          {editing?.some(isUntimed) && (
            <p className="hlt-muted hlt-small">
              No time was recorded for this reading, so noon stands in for it. Choose a time if you
              know it.
            </p>
          )}
          <p className="hlt-muted hlt-small">
            Type an earlier time as “yesterday 8am”. Dates without a time use your current local
            time for today, or local noon for other dates.
          </p>
          <p role="alert">{form.formState.errors.at?.message}</p>
          <label htmlFor="hlt-note">Note (optional)</label>
          <Textarea id="hlt-note" {...form.register("note")} aria-describedby="hlt-note-error" />
          <p id="hlt-note-error" role="alert">
            {form.formState.errors.note?.message}
          </p>
          {asking && (
            <p role="alert">
              {[
                fields.value,
                ...(selected === "blood-pressure" && parts > 1 ? [fields.second] : []),
              ]
                .map((text) => text.trim())
                .join(" / ")}{" "}
              {UNITS[selected].find(({ code }) => code === fields.unit)?.label} is unusual. Save
              anyway?
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting
                ? "Saving…"
                : asking
                  ? "Save anyway"
                  : "Save measurement"}
            </Button>
          </div>
        </form>
        {question}
      </SheetContent>
    </Sheet>
  );
}
