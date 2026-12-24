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
  type MetricId,
} from "../lib/data/metrics";
import { changesTo } from "../lib/data/readings";
import type { Measurement } from "../lib/model";
import { useHealth } from "../state/health-context";

const schema = (parts: number) =>
  z
    .object({
      metric: z.enum(["steps", "heartRate", "sleep", "weight", "blood-pressure"]),
      value: z
        .string()
        .refine(
          (value) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) > 0,
          "Enter a positive number",
        ),
      second: z.string(),
      unit: z.string(),
      at: z
        .string()
        .refine((value) => Number.isFinite(Date.parse(value)), "Choose a date and time"),
      note: z.string().max(2000, "Keep notes under 2,000 characters"),
    })
    .superRefine((value, context) => {
      if (value.metric === "steps" && !Number.isInteger(Number(value.value)))
        context.addIssue({
          code: "custom",
          path: ["value"],
          message: "Enter a whole number of steps",
        });
      if (
        value.metric === "blood-pressure" &&
        parts > 1 &&
        (!value.second.trim() ||
          !Number.isFinite(Number(value.second)) ||
          Number(value.second) <= 0)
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
/** What a sheet gives focus back to: for a menu item, the button of the menu, which outlives it. */
export function openedBy(): HTMLElement | null {
  const active = document.activeElement;
  const menu = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  const opener = menu ? document.getElementById(menu) : active;
  return opener instanceof HTMLElement ? opener : null;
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
  editing,
  onClose,
}: {
  metric: MetricId | null;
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
  const resolver = useMemo(() => zodResolver(schema(parts)), [parts]);
  const form = useForm<Fields>({
    resolver,
    defaultValues: initial(metric ?? "weight", undefined),
  });
  const selected = form.watch("metric");
  const [error, setError] = useState("");
  const { reset, setValue } = form;
  useEffect(() => {
    generation.current++;
    if (metric) {
      operationId.current = crypto.randomUUID();
      copies.current = new Set();
      reset(initial(metric, editing));
      setError("");
    }
  }, [metric, editing, reset]);
  useEffect(() => {
    setValue("unit", UNITS[selected][0]?.code ?? "");
  }, [selected, setValue]);
  const imported = editing?.some(isImported) ?? false;
  const change = async (values: Fields, readings: readonly Measurement[]) => {
    const at = new Date(values.at);
    const start = initial(values.metric, readings);
    const edits = readings.map((from, index) => {
      const field = index ? "second" : "value";
      const same = values[field] === start[field] && values.unit === start.unit;
      const value = same
        ? from.value
        : canonicalValue(from.kind, Number(values[field]), values.unit);
      return [from, { value, at, note: values.note }] as const;
    });
    await editReading(changesTo(store, edits), copies.current);
  };
  const onlyDiastolic = editing?.length === 1 && editing[0]?.kind === "diastolic";
  return (
    <Sheet
      open={metric !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        className="hlt-sheet"
        side={side}
        onOpenAutoFocus={() => {
          trigger.current = openedBy();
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
              ? "This reading was imported. Importing the same file again puts back what it said, as a second reading if you moved this one to another month."
              : "Correct this reading or its note."}
        </SheetDescription>
        <form
          className="hlt-form"
          onSubmit={form.handleSubmit(async (values) => {
            const request = generation.current;
            setError("");
            try {
              if (editing) await change(values, editing);
              else if (values.metric === "blood-pressure") {
                await add(
                  "blood-pressure",
                  Number(values.value),
                  values.unit,
                  new Date(values.at),
                  values.note,
                  Number(values.second),
                  operationId.current,
                );
              } else
                await add(
                  values.metric,
                  Number(values.value),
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
                    : imported
                      ? "When you fell asleep"
                      : "When you woke up"
                }
                locale={navigator.language}
                value={field.value ? { kind: "dateTime", dateTime: field.value } : null}
                onChange={(value) => field.onChange(measurementTime(value))}
              />
            )}
          />
          <p className="hlt-muted hlt-small">
            Dates without a time use your current local time for today, or local noon for other
            dates.
          </p>
          <p role="alert">{form.formState.errors.at?.message}</p>
          <label htmlFor="hlt-note">Note (optional)</label>
          <Textarea id="hlt-note" {...form.register("note")} aria-describedby="hlt-note-error" />
          <p id="hlt-note-error" role="alert">
            {form.formState.errors.note?.message}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="hlt-form-actions">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? "Saving…" : "Save measurement"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
