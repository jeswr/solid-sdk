// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, IconButton, Input, Textarea } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type FieldErrors, type Resolver, useForm } from "react-hook-form";
import { z } from "zod";
import { IncompleteDoseRemoval } from "../lib/data/doses";
import {
  anotherTime,
  type ClinicalKind,
  type ClinicalRecord,
  canDelete,
  isRecordDate,
  loadRecords,
  MAX_TIMES,
  type RecordDraft,
  SharedRecordError,
  schedule,
  timesOf,
  upcoming,
} from "../lib/data/records";
import { diaryDay, localZone } from "../lib/diary-time";
import { clockLabel } from "../lib/format";
import { DAYS } from "../lib/medication/calendar-rule";
import { HealthPrivacyError } from "../lib/model/privacy";
import { useHealth } from "../state/health-context";
import { useMedicineCheck } from "./allergy-check";
import { HealthForm } from "./health-form";
import { HealthSheet, useFinish } from "./health-sheet";

export const SINGULAR = {
  medications: "medicine",
  conditions: "condition",
  immunisations: "immunisation",
};
export const DOSE_TIMES =
  "Dose times appear on your summary when Health is open. Health doesn't send notifications.";
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** `kept` is the date a record already has, which may stay as another app wrote it. */
export const recordSchema = (kind: ClinicalKind, kept?: string, existing?: RecordDraft) =>
  z
    .object({
      // A restored record can contain longer directions. Correcting a
      // different field must not require deleting part of the original.
      name: z
        .string()
        .trim()
        .min(1, "Enter a name")
        .max(Math.max(200, existing?.name.length ?? 0)),
      note: z.string().max(Math.max(2000, existing?.note.length ?? 0)),
      dose: z.string().max(Math.max(200, existing?.dose.length ?? 0)),
      date: z
        .string()
        .refine(isRecordDate, "Choose a valid date")
        .refine(
          (date) => kind !== "medications" || /^20\d{2}-/.test(date),
          "Choose a schedule date between 2000 and 2099",
        )
        .refine(
          (date) => kind === "medications" || date === kept || date <= diaryDay(new Date()),
          "Choose today or a date that has passed",
        ),
      endDate: z
        .string()
        .refine((date) => !date || isRecordDate(date), "Choose a valid date")
        .refine(
          (date) => kind !== "medications" || !date || /^20\d{2}-/.test(date),
          "Choose an end date between 2000 and 2099",
        )
        .optional(),
      frequency: z.enum([
        "daily",
        "weekly",
        "weekdays",
        "days",
        "weeks",
        "monthly",
        "none",
        "other",
      ]),
      interval: z.number().optional(),
      weekdays: z.array(z.number()).optional(),
      times: z
        .array(z.string().regex(CLOCK, "Enter a valid time"))
        .min(1)
        .superRefine((times, context) => {
          for (const [index, time] of times.entries())
            if (times.indexOf(time) !== index)
              context.addIssue({
                code: "custom",
                path: [index],
                message: `${clockLabel(time)} is already in the list. Choose another time, or remove this one.`,
              });
        }),
      timeZone: z.string().min(1),
    })
    .refine(({ frequency, weekdays }) => frequency !== "weekdays" || !!weekdays?.length, {
      path: ["weekdays"],
      message: "Choose at least one day",
    })
    .refine(
      ({ frequency, interval }) =>
        !(frequency === "days" || frequency === "weeks") ||
        (Number.isInteger(interval) && Number(interval) > 0 && Number(interval) <= 99999),
      { path: ["interval"], message: "Enter a whole number from 1 to 99999" },
    )
    .refine(({ date, endDate }) => !endDate || endDate >= date, {
      path: ["endDate"],
      message: "Choose an end date on or after the start date",
    });
/** A time only matters, and is only shown, on a schedule that has one. */
const resolverFor = (kind: ClinicalKind, existing?: RecordDraft): Resolver<RecordDraft> => {
  const resolve = zodResolver(recordSchema(kind, existing?.date, existing));
  return (values, context, options) =>
    resolve(
      values.frequency !== "other" && values.frequency !== "none"
        ? values
        : { ...values, times: usableTimes(values.times) },
      context,
      options,
    );
};
const usableTimes = (times: readonly string[]) => {
  const usable = new Set(times.filter((time) => CLOCK.test(time)));
  return usable.size ? [...usable] : ["08:00"];
};
/** "Europe/London" as "London". */
export const zoneName = (timeZone: string) =>
  (timeZone.split("/").at(-1) as string).replaceAll("_", " ");

const editable = [
  "name",
  "dose",
  "note",
  "date",
  "endDate",
  "frequency",
  "times",
  "timeZone",
  "weekdays",
  "interval",
] as const;

export function RecordSheet({
  kind,
  record: initial,
  name = "",
  returnTo,
  onClose,
}: {
  kind: ClinicalKind;
  record?: ClinicalRecord | undefined;
  /** What a new record starts out called. */
  name?: string;
  returnTo?: string | undefined;
  onClose(): void;
}) {
  const { save, removeRecord, store, mutate } = useHealth();
  const [record, base] = useState(initial);
  const [latest, compare] = useState<ClinicalRecord>();
  const [missing, deleted] = useState(false);
  // One identity for every retry of this form, so a lost response never makes a second record.
  const operation = useRef<{ id: string; at: Date } | null>(null);
  const finish = useFinish(onClose);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [recovery, setRecovery] = useState<IncompleteDoseRemoval>();
  const [deleting, setDeleting] = useState(false);
  const [writing, setWriting] = useState(false);
  const form = useForm<RecordDraft>({
    resolver: resolverFor(kind, record),
    defaultValues: record ?? {
      name,
      dose: "",
      date: diaryDay(new Date()),
      endDate: "",
      frequency: kind === "medications" ? "daily" : "none",
      times: ["08:00"],
      timeZone: localZone(),
      note: "",
    },
  });
  const review = () => {
    if (!record) return;
    if (latest) {
      const merged = { ...latest };
      const mine = form.getValues();
      for (const key of editable)
        if (JSON.stringify(mine[key]) !== JSON.stringify(record[key]))
          Object.assign(merged, { [key]: mine[key] });
      form.reset(merged, { keepDefaultValues: true });
    }
    base(latest);
    operation.current = null;
    compare(undefined);
    deleted(false);
    setConfirming(false);
    setError(
      latest
        ? "Check your edits on the latest version before saving."
        : "Check the new record before saving. Earlier dose logs stay separate.",
    );
    document.getElementById("hlt-record-name")?.focus();
  };
  const check = useMedicineCheck(kind === "medications" ? [form.watch("name")] : []);
  const frequency = form.watch("frequency");
  const weekdays = form.watch("weekdays") ?? [];
  const timed = frequency !== "none" && frequency !== "other";
  const date = form.watch("date");
  const endDate = form.watch("endDate");
  const interval = form.watch("interval") ?? 2;
  const timeZone = form.watch("timeZone");
  const times = form.watch("times");
  const preview = {
    date,
    endDate,
    frequency,
    times,
    timeZone,
    weekdays,
    interval,
    name: "",
    dose: "",
    note: "",
  };
  const dates = timed ? upcoming(preview, new Date()) : [];
  const weekday =
    frequency === "weekly" && isRecordDate(date)
      ? new Date(date).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })
      : undefined;
  const readable =
    timed &&
    isRecordDate(date) &&
    times.every((time) => CLOCK.test(time)) &&
    (frequency !== "weekdays" || !!weekdays.length) &&
    (!(frequency === "days" || frequency === "weeks") ||
      (Number.isInteger(interval) && interval > 0 && interval <= 99999));
  const calendarDate = (value: string) =>
    new Date(value).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  const setTimes = (next: string[]) => {
    setConfirming(false);
    form.setValue("times", next, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  };
  // Adding or removing a time leaves focus on what comes next, not on a button that has gone.
  const focusNext = useRef("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the list has been redrawn
  useEffect(() => {
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = "";
  }, [times.length]);
  const fieldError = (name: keyof RecordDraft) => form.formState.errors[name]?.message;
  const described = (name: keyof RecordDraft, id: string) => ({
    ...form.register(name),
    "aria-invalid": !!fieldError(name),
    "aria-describedby": `${id}-error`,
  });
  const elsewhere = timeZone !== localZone();
  const place = elsewhere ? ` (${zoneName(timeZone)})` : "";
  const timeId = (index: number) => (index ? `hlt-time-${index + 1}` : "hlt-time");
  // The form gives focus to the first field that is wrong, but doesn't know the times' own fields.
  const showTime = ({ name, dose, weekdays, times: wrong }: FieldErrors<RecordDraft>) => {
    if (!name && !dose && weekdays) document.getElementById("hlt-weekday-1")?.focus();
    else if (!name && !dose && Array.isArray(wrong))
      document.getElementById(timeId(wrong.findIndex(Boolean)))?.focus();
  };
  return (
    <HealthSheet
      title={`${record ? "Edit" : "Add"} ${SINGULAR[kind]}`}
      {...(kind === "medications"
        ? { description: "Copy the details from your prescription or packet." }
        : {})}
      returnTo={returnTo}
      onClose={onClose}
      unsaved={!!recovery || form.formState.isDirty}
      discard={
        recovery
          ? "Close and lose the chance to restore these doses here?"
          : record
            ? "Discard your changes?"
            : `Discard this ${SINGULAR[kind]}?`
      }
    >
      {(close) => (
        <HealthForm
          saving={writing || deleting}
          onChange={() => setConfirming(false)}
          onSubmit={form.handleSubmit(async (values) => {
            if (latest || missing || recovery || deleting || writing) return;
            setConfirming(false);
            setError("");
            setWriting(true);
            try {
              if (kind === "medications" && !(await check.check())) {
                setWriting(false);
                return;
              }
              operation.current ??= { id: crypto.randomUUID(), at: new Date() };
              await save(kind, values, record, operation.current);
              finish();
            } catch (cause) {
              const status =
                cause && typeof cause === "object" && "status" in cause ? cause.status : undefined;
              if (record && (status === 412 || status === 404)) {
                const list = await loadRecords(store, kind).catch(() => undefined);
                const current = list?.find((entry) => entry.iri === record.iri);
                if (current) compare(current);
                else if (list || status === 404) deleted(true);
                setError(
                  !current && (list || status === 404)
                    ? "This record was deleted elsewhere. Your entries are still here."
                    : "This record changed elsewhere. Your entries are still here.",
                );
              } else {
                setError(
                  cause instanceof HealthPrivacyError
                    ? cause.message
                    : status === 401 || status === 403
                      ? "You don't have access to save this record. Your entries are still here."
                      : "Couldn't save this record. Check your connection and try again.",
                );
              }
              setWriting(false);
            }
          }, showTime)}
        >
          <label htmlFor="hlt-record-name">{kind === "immunisations" ? "Vaccine" : "Name"}</label>
          <Input
            id="hlt-record-name"
            {...described("name", "hlt-record-name")}
            aria-describedby={
              kind === "medications"
                ? "hlt-record-name-error hlt-allergy-name-check"
                : "hlt-record-name-error"
            }
          />
          <p id="hlt-record-name-error" role="alert">
            {fieldError("name")}
          </p>
          {kind === "medications" && (
            <>
              <div id="hlt-allergy-name-check">
                {check.notice}
                <p className="hlt-muted hlt-small">
                  Checks exact allergy names only. Ingredients aren't checked.
                </p>
              </div>
              <label htmlFor="hlt-dose">Dose</label>
              {record && (record.dose.length > 80 || record.dose.includes("\n")) ? (
                <Textarea id="hlt-dose" rows={4} {...described("dose", "hlt-dose")} />
              ) : (
                <Input id="hlt-dose" placeholder="1 tablet" {...described("dose", "hlt-dose")} />
              )}
              <p id="hlt-dose-error" role="alert">
                {fieldError("dose")}
              </p>
              <label htmlFor="hlt-frequency">Schedule</label>
              <select id="hlt-frequency" {...form.register("frequency")}>
                <option value="daily">Every day</option>
                <option value="weekly">Every week</option>
                <option value="weekdays">Certain days of the week</option>
                <option value="days">Every few days</option>
                <option value="weeks">Every few weeks</option>
                <option value="monthly">Monthly by date</option>
                <option value="none">As needed</option>
                {record?.frequency === "other" && (
                  <option value="other">Keep the current schedule</option>
                )}
              </select>
              {frequency === "other" && (
                <p className="hlt-muted hlt-small">
                  {record?.repeat === "Text only"
                    ? "No dose times are set. Check the directions before choosing a schedule."
                    : "Health can’t read these dose times. Choose another schedule to replace them."}
                </p>
              )}
              {frequency === "weekdays" && (
                <fieldset aria-describedby="hlt-weekdays-error" className="hlt-weekdays">
                  <legend>Days of the week</legend>
                  {DAYS.map((label, i) => (
                    <label key={label}>
                      <input
                        type="checkbox"
                        id={`hlt-weekday-${i + 1}`}
                        checked={weekdays.includes(i + 1)}
                        aria-invalid={!!fieldError("weekdays")}
                        aria-describedby="hlt-weekdays-error"
                        onChange={(event) =>
                          form.setValue(
                            "weekdays",
                            event.target.checked
                              ? [...weekdays, i + 1].sort()
                              : weekdays.filter((day) => day !== i + 1),
                            { shouldDirty: true, shouldValidate: true },
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                  <p id="hlt-weekdays-error" role="alert">
                    {fieldError("weekdays")}
                  </p>
                </fieldset>
              )}
              {(frequency === "days" || frequency === "weeks") && (
                <>
                  <label htmlFor="hlt-interval">Number of {frequency} between doses</label>
                  <Input
                    id="hlt-interval"
                    type="number"
                    min="1"
                    max="99999"
                    step="1"
                    defaultValue={interval}
                    {...form.register("interval", { setValueAs: (n) => Number(n) })}
                    aria-describedby="hlt-interval-error"
                  />
                  <p role="alert" id="hlt-interval-error">
                    {fieldError("interval")}
                  </p>
                </>
              )}
              {timed && (
                <>
                  <p className="hlt-muted hlt-small" id="hlt-dose-note">
                    {DOSE_TIMES}
                  </p>
                  <label htmlFor="hlt-time">
                    {times.length > 1 ? "Dose times" : "Dose time"}
                    {place}
                  </label>
                  {times.map((time, index) => {
                    const id = timeId(index);
                    const problem = form.formState.errors.times?.[index]?.message;
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a time has no identity but its place
                      <div key={index}>
                        <div className="hlt-time-row">
                          <Input
                            id={id}
                            type="time"
                            value={time}
                            {...(times.length > 1
                              ? { "aria-label": `Dose time ${index + 1}${place}` }
                              : {})}
                            aria-invalid={!!problem}
                            aria-describedby={`${id}-error hlt-dose-note`}
                            onChange={({ target }) =>
                              setTimes(times.map((was, at) => (at === index ? target.value : was)))
                            }
                          />
                          {times.length > 1 && (
                            <IconButton
                              type="button"
                              variant="ghost"
                              label={`Remove dose time ${index + 1}`}
                              onClick={() => {
                                focusNext.current = "hlt-add-time";
                                setTimes(times.filter((_, at) => at !== index));
                              }}
                            >
                              <X size={16} aria-hidden="true" />
                            </IconButton>
                          )}
                        </div>
                        <p id={`${id}-error`} role="alert">
                          {problem}
                        </p>
                      </div>
                    );
                  })}
                  {times.length < MAX_TIMES && (
                    <button
                      id="hlt-add-time"
                      type="button"
                      className="hlt-text-button"
                      onClick={() => {
                        focusNext.current = timeId(times.length);
                        setTimes([...times, anotherTime(times)]);
                      }}
                    >
                      Add another time
                    </button>
                  )}
                  {elsewhere && (
                    <p className="hlt-muted hlt-small">
                      This medicine keeps {zoneName(timeZone)} time.{" "}
                      <button
                        type="button"
                        className="hlt-text-button"
                        onClick={() =>
                          form.setValue("timeZone", localZone(), { shouldDirty: true })
                        }
                      >
                        Use {zoneName(localZone())} time
                      </button>
                    </p>
                  )}
                </>
              )}
            </>
          )}
          <label htmlFor="hlt-record-date">
            {kind === "medications"
              ? "Start date"
              : kind === "immunisations"
                ? "Date received"
                : "Date recorded"}
          </label>
          <Input id="hlt-record-date" type="date" {...described("date", "hlt-record-date")} />
          <p id="hlt-record-date-error" role="alert">
            {fieldError("date")}
          </p>
          {kind === "medications" && (
            <>
              {frequency === "monthly" && (
                <p className="hlt-muted hlt-small">Months without this date are skipped.</p>
              )}
              <label htmlFor="hlt-record-end">End date (optional)</label>
              <Input id="hlt-record-end" type="date" {...described("endDate", "hlt-record-end")} />
              <p id="hlt-record-end-error" role="alert">
                {fieldError("endDate")}
              </p>
              {readable && (
                <div role="status" className="hlt-info-note">
                  <strong>{schedule({ ...preview, times: timesOf(preview) }, weekday)}</strong>
                  <br />
                  From {calendarDate(date)}
                  {endDate && isRecordDate(endDate) ? ` through ${calendarDate(endDate)}` : ""}.
                  <br />
                  {dates.length ? (
                    <>
                      Next dates ·{" "}
                      {dates
                        .map((d) =>
                          d.toLocaleDateString("en-GB", {
                            timeZone,
                            weekday: "short",
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          }),
                        )
                        .join(" · ")}
                    </>
                  ) : (
                    "No future doses in these dates."
                  )}
                </div>
              )}
            </>
          )}
          <label htmlFor="hlt-record-note">Notes (optional)</label>
          <Textarea id="hlt-record-note" {...described("note", "hlt-record-note")} />
          <p id="hlt-record-note-error" role="alert">
            {fieldError("note")}
          </p>
          {check.message}
          {error && <p role="alert">{error}</p>}
          {recovery && (
            <Button
              type="button"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  const restored = await mutate(recovery.recover, undefined, true);
                  setRecovery(undefined);
                  setError(
                    restored
                      ? "Logged doses restored. Review your medicine before saving."
                      : "The medicine was deleted elsewhere.",
                  );
                  if (!restored) deleted(true);
                } catch {
                  setError(recovery.message);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              Restore logged doses
            </Button>
          )}
          {latest && (
            <section className="hlt-info-note" aria-label="Latest saved version">
              <strong>Latest saved version</strong>
              <p>
                {[latest.name, latest.dose, kind === "medications" && schedule(latest)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p>{[latest.date, latest.endDate].filter(Boolean).join(" – ")}</p>
              {latest.note && <p>{latest.note}</p>}
              <p>Review keeps the fields you changed and updates the rest.</p>
              {latest.etag && (
                <Button type="button" variant="outline" onClick={review}>
                  Review my changes
                </Button>
              )}
            </section>
          )}
          {missing && (
            <Button type="button" variant="outline" onClick={review}>
              Review as a new {SINGULAR[kind]}
            </Button>
          )}
          {confirming && form.formState.isDirty && (
            <p role="alert">Deleting this record will also discard your unsaved changes.</p>
          )}
          <div className="hlt-form-actions">
            {record && !latest && !missing && !recovery && canDelete(store, record) && (
              <Button
                type="button"
                variant={confirming ? "destructive" : "ghost"}
                className="hlt-form-delete"
                disabled={deleting || form.formState.isSubmitting}
                onClick={async () => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  setDeleting(true);
                  setError("");
                  try {
                    await removeRecord(record);
                    finish();
                  } catch (reason) {
                    setDeleting(false);
                    setConfirming(false);
                    if (reason instanceof IncompleteDoseRemoval) setRecovery(reason);
                    setError(
                      reason instanceof IncompleteDoseRemoval || reason instanceof SharedRecordError
                        ? reason.message
                        : "Couldn't delete this record. It may have changed elsewhere. Your entries are still here.",
                    );
                  }
                }}
              >
                {deleting
                  ? "Deleting…"
                  : confirming
                    ? `Delete ${record.name}${kind === "medications" ? " and its logged doses" : ""} for good`
                    : "Delete"}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                form.formState.isSubmitting || deleting || !!latest || missing || !!recovery
              }
            >
              {form.formState.isSubmitting
                ? "Saving…"
                : check.unverified
                  ? "Save without check"
                  : "Save record"}
            </Button>
          </div>
        </HealthForm>
      )}
    </HealthSheet>
  );
}
