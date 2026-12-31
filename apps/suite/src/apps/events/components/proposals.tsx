// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  changeForReview,
  DETAILS,
  type Detail,
  type Duty,
  dayDate,
  type EventData,
  eventDates,
  type Proposal,
  repeatOf,
} from "@jeswr/solid-events";
import { Button, Input, Label, Textarea } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { moment } from "../lib/format";
import { dateFields, readDates } from "../lib/forms";
import {
  AccountField,
  Confirmation,
  detailName,
  type Question,
  type Writing,
} from "./hosting-controls";

const tasks: Record<Duty, string> = {
  edit: "Edit details",
  skip: "Skip a date",
  notice: "Write a notice",
  guest: "Suggest a guest",
  cancel: "Ask to cancel",
};
const clear = { day: "", time: "" };
export type Edit =
  | Exclude<Proposal, { operation: "accept" | "decline" | "leave" | "cancel" }>
  | { operation: "cancel" };
export const actionNames: Record<string, string> = {
  edit: "Apply edit",
  notice: "Post notice",
  skip: "Skip this date",
  guest: "Add guest",
  cancel: "Cancel event",
  accept: "Confirm co-host",
  leave: "Remove co-host",
  decline: "Close invitation",
};
export const cancelRequest =
  "Ask the host to cancel the whole event? If approved, replies close and all co-hosts lose access.";

/** One visible change at a time. Only store fields the person changes.
 * No private event, guest directory or incoming proposal goes into a draft. */
export function Proposals({
  event,
  session,
  duties,
  turn,
  writing,
  blocked,
  send,
  host = false,
}: {
  event: EventData;
  session: PodSession;
  duties: readonly Duty[];
  turn: string;
  writing: Writing;
  blocked: boolean;
  send: (input: Edit) => Promise<boolean>;
  host?: boolean;
}) {
  const id = useId();
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Question>();
  const fields = writing.entries.get(turn) ?? {};
  const choices = duties.filter((d) => d !== "skip" || repeatOf(event));
  const task = choices.find((d) => d === fields.task);
  const field =
    [...DETAILS, ...(!event.repeats ? ["times"] : [])].find((name) => name === fields.field) ??
    "name";
  const change = (patch: Record<string, string>) => {
    writing.change(turn, patch);
    setError("");
  };
  const submit = async (input: Edit) => {
    if (await send(input)) {
      // Keep any other fields the person started but did not submit.
      const used = [
        "task",
        "field",
        ...("detailField" in input
          ? [input.detailField]
          : "startDate" in input
            ? ["startDay", "startTime", "endDay", "endTime"]
            : [input.operation]),
      ];
      const remaining = Object.fromEntries(
        Object.entries(fields).filter(([key]) => !used.includes(key)),
      );
      writing.change(turn);
      if (Object.keys(remaining).length) writing.change(turn, remaining);
    }
  };
  const dates = (when: "start" | "end") => {
    const original = dateFields(when === "start" ? event.startDate : event.endDate);
    return {
      day: fields[`${when}Day`] ?? original.day,
      time: fields[`${when}Time`] ?? original.time,
    };
  };
  const dateInputs = (when: "start" | "end", label: string) => (
    <fieldset className="ev-host-stack">
      <legend>{label}</legend>
      <div className="ev-host-dates">
        <Input
          type="date"
          aria-label={`${label} date`}
          value={dates(when).day}
          onChange={(e) => change({ [`${when}Day`]: e.target.value })}
        />
        <Input
          type="time"
          aria-label={`${label} time`}
          value={dates(when).time}
          onChange={(e) => change({ [`${when}Time`]: e.target.value })}
        />
      </div>
    </fieldset>
  );
  function propose(): Edit {
    switch (task) {
      case "guest":
        return { operation: "guest", suggestedGuest: fields.guest?.trim() ?? "" };
      case "skip":
        return { operation: "skip", actionDay: dayDate(fields.skip ?? "") };
      case "notice":
        return { operation: "notice", actionText: fields.notice ?? "" };
      case "cancel":
        return { operation: "cancel" };
      default: {
        if (field === "times") {
          const when = readDates(
            { start: dates("start"), end: dates("end"), deadline: clear },
            { start: event.startDate, end: event.endDate },
          );
          return {
            operation: "edit",
            startDate: when.start,
            ...(when.end && { endDate: when.end }),
          };
        }
        const detailField = field as Detail;
        return {
          operation: "edit",
          detailField,
          actionText: fields[field] ?? event[detailField] ?? "",
        };
      }
    }
  }
  function prepare() {
    try {
      const input = propose();
      const { before, after } = changeForReview(event, input, session.webId, new Date());
      if (JSON.stringify(before) === JSON.stringify(after)) return setError("Make a change first.");
      if (task === "cancel" || (host && task === "notice")) {
        setAsk({
          title: host ? "Post notice" : "Send to host",
          danger: task === "cancel",
          confirm: () => void submit(input),
          body: host ? (
            <>
              <p>
                This replaces the notice for all current and future guests. No message will be sent.
              </p>
              <p dir="auto" className="ev-description">
                {fields.notice}
              </p>
            </>
          ) : (
            cancelRequest
          ),
        });
      } else void submit(input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check the details.");
    }
  }
  if (!choices.length) return null;
  return (
    <section className="ev-panel" aria-label={host ? "Change the event" : "Propose a change"}>
      <h2>{host ? "Change the event" : "Propose a change"}</h2>
      {!host && <p className="ev-muted">One request at a time. Only the host can approve it.</p>}
      <div className="ev-actions">
        {choices.map((d) => (
          <Button
            key={d}
            variant={d === task ? "secondary" : "outline"}
            aria-pressed={d === task}
            disabled={blocked}
            size="sm"
            onClick={() => change({ task: task === d ? "" : d })}
          >
            {tasks[d]}
          </Button>
        ))}
      </div>
      {task && (
        <form
          className="ev-host-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked) prepare();
          }}
        >
          <fieldset className="ev-host-stack" disabled={blocked}>
            {task === "edit" && (
              <>
                <Label htmlFor={id}>What to change</Label>
                <select
                  className="ev-host-select"
                  id={id}
                  value={field}
                  onChange={(e) => change({ field: e.target.value })}
                >
                  {DETAILS.map((detail) => (
                    <option value={detail} key={detail}>
                      {detailName[detail]}
                    </option>
                  ))}
                  {!event.repeats && <option value="times">Start and end</option>}
                </select>
                {field === "times" ? (
                  <>
                    {dateInputs("start", "Start")}
                    {dateInputs("end", "End")}
                  </>
                ) : (
                  <>
                    <p className="ev-muted ev-description">
                      Now · <bdi>{event[field as Detail] || "Empty"}</bdi>
                    </p>
                    <Label htmlFor={`${id}-edit`}>{detailName[field]}</Label>
                    <Textarea
                      id={`${id}-edit`}
                      rows={field === "description" ? 5 : 2}
                      dir="auto"
                      value={fields[field] ?? event[field as Detail] ?? ""}
                      onChange={(e) => change({ [field]: e.target.value })}
                    />
                  </>
                )}
              </>
            )}
            {task === "notice" && (
              <>
                <Label htmlFor={id}>Notice for guests</Label>
                <Textarea
                  id={id}
                  dir="auto"
                  rows={4}
                  value={fields.notice ?? ""}
                  onChange={(e) => change({ notice: e.target.value })}
                />
                <p className="ev-muted">
                  {host
                    ? "Replaces the notice on the invitation."
                    : "If approved, current and future guests can see your message and WebID, even after you step down."}
                </p>
              </>
            )}
            {task === "skip" && (
              <>
                <Label htmlFor={id}>Date to skip</Label>
                <select
                  className="ev-host-select"
                  id={id}
                  value={fields.skip ?? ""}
                  onChange={(e) => change({ skip: e.target.value })}
                >
                  <option value="">Choose a date</option>
                  {eventDates(event, { from: new Date(), most: 500 })
                    .filter((d) => d.start > new Date())
                    .map((d) => (
                      <option key={d.day} value={d.day}>
                        {moment(d.start)}
                      </option>
                    ))}
                </select>
                <p className="ev-muted">Other dates and existing replies stay as they are.</p>
              </>
            )}
            {task === "guest" && (
              <>
                <AccountField
                  session={session}
                  label="Suggested guest WebID"
                  value={fields.guest ?? ""}
                  change={(guest) => change({ guest })}
                />
                <p className="ev-muted">
                  Only the host sees this suggestion. Their guest list stays private.
                </p>
              </>
            )}
            {task === "cancel" && (
              <p>Ask the host to cancel the whole event, including all dates.</p>
            )}
            {error && (
              <p role="alert" className="ev-error">
                {error}
              </p>
            )}
            <div className="ev-actions">
              <Button type="submit">{host ? actionNames[task] : "Send to host"}</Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() =>
                  setAsk({
                    title: "Discard draft",
                    body: "Remove your unsent changes from this tab?",
                    danger: true,
                    confirm: () => writing.change(turn),
                  })
                }
              >
                Discard draft
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      <Confirmation action={ask} close={() => setAsk(undefined)} blocked={blocked} />
    </section>
  );
}
