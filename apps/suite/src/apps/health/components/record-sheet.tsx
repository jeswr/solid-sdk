// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Input, Textarea } from "@jeswr/suite-ui";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  type ClinicalKind,
  type ClinicalRecord,
  canDelete,
  isRecordDate,
  type RecordDraft,
} from "../lib/data/records";
import { diaryDay, localZone } from "../lib/diary-time";
import { useHealth } from "../state/health-context";
import { HealthSheet, useFinish } from "./health-sheet";

export const SINGULAR = {
  medications: "medication",
  conditions: "condition",
  immunisations: "immunisation",
};
export const recordSchema = (kind: ClinicalKind) =>
  z
    .object({
      name: z.string().trim().min(1, "Enter a name").max(200),
      note: z.string().max(2000),
      dose: z.string().max(200),
      date: z
        .string()
        .refine(isRecordDate, "Choose a valid date")
        .refine(
          (date) => kind !== "medications" || /^20\d{2}-/.test(date),
          "Choose a schedule date between 2000 and 2099",
        ),
      endDate: z
        .string()
        .refine((date) => !date || isRecordDate(date), "Choose a valid date")
        .optional(),
      frequency: z.enum(["daily", "weekly", "none", "other"]),
      time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time"),
      timeZone: z.string().min(1),
    })
    .refine(({ date, endDate }) => !endDate || endDate >= date, {
      path: ["endDate"],
      message: "Choose an end date on or after the start date",
    });
/** "Europe/London" as "London". */
export const zoneName = (timeZone: string) =>
  (timeZone.split("/").at(-1) as string).replaceAll("_", " ");

export function RecordSheet({
  kind,
  record,
  onClose,
}: {
  kind: ClinicalKind;
  record?: ClinicalRecord | undefined;
  onClose(): void;
}) {
  const { save, removeRecord, store } = useHealth();
  // One identity for every retry of this form, so a lost response never makes a second record.
  const [operation] = useState(() => ({ id: crypto.randomUUID(), at: new Date() }));
  const finish = useFinish(onClose);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const form = useForm<RecordDraft>({
    resolver: zodResolver(recordSchema(kind)),
    defaultValues: record ?? {
      name: "",
      dose: "",
      date: diaryDay(new Date()),
      endDate: "",
      frequency: kind === "medications" ? "daily" : "none",
      time: "08:00",
      timeZone: localZone(),
      note: "",
    },
  });
  const frequency = form.watch("frequency");
  const timeZone = form.watch("timeZone");
  const fieldError = (name: keyof RecordDraft) => form.formState.errors[name]?.message;
  const described = (name: keyof RecordDraft, id: string) => ({
    ...form.register(name),
    "aria-invalid": !!fieldError(name),
    "aria-describedby": `${id}-error`,
  });
  const elsewhere = timeZone !== localZone();
  return (
    <HealthSheet
      title={`${record ? "Edit" : "Add"} ${SINGULAR[kind]}`}
      {...(kind === "medications"
        ? { description: "Copy the details from your prescription or packet." }
        : {})}
      onClose={onClose}
    >
      <form
        className="hlt-form"
        onSubmit={form.handleSubmit(async (values) => {
          setError("");
          try {
            await save(kind, values, record, operation);
            finish();
          } catch {
            setError(
              record
                ? "Couldn't save this record. It may have changed elsewhere. Close this form and reopen the refreshed record before trying again."
                : "Couldn't save this record. Check your connection and try again.",
            );
          }
        })}
      >
        <label htmlFor="hlt-record-name">{kind === "immunisations" ? "Vaccine" : "Name"}</label>
        <Input id="hlt-record-name" {...described("name", "hlt-record-name")} />
        <p id="hlt-record-name-error" role="alert">
          {fieldError("name")}
        </p>
        {kind === "medications" && (
          <>
            <label htmlFor="hlt-dose">Dose</label>
            <Input id="hlt-dose" placeholder="1 tablet" {...described("dose", "hlt-dose")} />
            <p id="hlt-dose-error" role="alert">
              {fieldError("dose")}
            </p>
            <label htmlFor="hlt-frequency">Schedule</label>
            <select id="hlt-frequency" {...form.register("frequency")}>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="none">As needed</option>
              {record?.frequency === "other" && (
                <option value="other">Keep the current schedule</option>
              )}
            </select>
            {frequency === "other" && (
              <p className="hlt-muted hlt-small">
                Another app set a schedule Health can't show or remind you about. It stays as it is
                unless you choose another.
              </p>
            )}
            {(frequency === "daily" || frequency === "weekly") && (
              <>
                <label htmlFor="hlt-time">
                  Reminder time{elsewhere ? ` (${zoneName(timeZone)})` : ""}
                </label>
                <Input id="hlt-time" type="time" {...described("time", "hlt-time")} />
                <p id="hlt-time-error" role="alert">
                  {fieldError("time")}
                </p>
                {elsewhere && (
                  <p className="hlt-muted hlt-small">
                    This medication keeps {zoneName(timeZone)} time.{" "}
                    <button
                      type="button"
                      className="hlt-text-button"
                      onClick={() => form.setValue("timeZone", localZone(), { shouldDirty: true })}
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
            {frequency === "weekly" && (
              <p className="hlt-muted hlt-small">Repeats every seven days from this date.</p>
            )}
            <label htmlFor="hlt-record-end">End date (optional)</label>
            <Input id="hlt-record-end" type="date" {...described("endDate", "hlt-record-end")} />
            <p id="hlt-record-end-error" role="alert">
              {fieldError("endDate")}
            </p>
          </>
        )}
        <label htmlFor="hlt-record-note">Notes (optional)</label>
        <Textarea id="hlt-record-note" {...described("note", "hlt-record-note")} />
        <p id="hlt-record-note-error" role="alert">
          {fieldError("note")}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="hlt-form-actions">
          {record && canDelete(store, record) && (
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
                } catch {
                  setDeleting(false);
                  setConfirming(false);
                  setError(
                    `Couldn't delete this record. It may have changed elsewhere. ${
                      kind === "medications" ? "Some of its logged doses may already be gone. " : ""
                    }Close this form and check the refreshed record.`,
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
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={form.formState.isSubmitting || deleting}>
            {form.formState.isSubmitting ? "Saving…" : "Save record"}
          </Button>
        </div>
      </form>
    </HealthSheet>
  );
}
