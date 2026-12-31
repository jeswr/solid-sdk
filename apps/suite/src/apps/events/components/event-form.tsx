// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type EventData, type Invitation, isEventPicture } from "@jeswr/solid-events";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  type PersonWithoutAccount,
  type SharingPerson,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { Link2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useDiscardQuestion } from "@/components/discard-question";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { nameList } from "../lib/format";
import {
  type DateField,
  DateFieldError,
  type DateFields,
  dateFields,
  defaultTimes,
  deviceZone,
  invitationForm,
  inviteesFrom,
  moveStart,
  type RepeatPart,
  readDates,
  readRepeat,
  repeatFields,
  unfinishedRepeat,
} from "../lib/forms";
import type { FormGuest, KeptForm } from "../lib/kept-form";
import { guestPage, invitationEmail } from "../lib/links";
import { sessionGuard } from "../lib/reply-session";
import { explain, type GuestListChanges } from "../state/controller";
import { GuestPicker } from "./guest-picker";
import { guestName } from "./guests-dialog";
import { InviteInstead } from "./invite-instead";
import { PictureField } from "./picture-field";
import { RepeatField } from "./repeat-field";
import { openEmail } from "./send-invitations";

/** Who to invite and take off along with the details. */
export interface GuestChanges extends GuestListChanges {
  /** Tell the new guests through their inboxes once the event is published. */
  send: boolean;
}
const asPeople = (invitees: readonly FormGuest[]): SharingPerson[] =>
  invitees.flatMap((guest) =>
    guest.webId ? [{ webId: guest.webId, displayName: guestName(guest) }] : [],
  );

type KeptChoices = { [Key in "send" | "toEmail" | "schedule"]?: KeptForm[Key] | undefined };
/** The same contact, also after a reload has made another object of it. */
const same = (one: PersonWithoutAccount, other: PersonWithoutAccount) =>
  one.displayName === other.displayName && one.emails?.[0] === other.emails?.[0];

interface Problem {
  message: string;
  /** What it is about, where that is one part of the form. */
  field?: DateField | RepeatPart | "guests" | undefined;
}

/** One date and time on a line, as the browser's own pickers. A mistake is said under them. */
function WhenRow({
  label,
  name,
  value,
  required = false,
  problem,
  onChange,
}: {
  label: string;
  /** What screen readers call the pair, as in "Start date" and "Start time". */
  name: string;
  value: DateFields;
  required?: boolean;
  /** What is wrong with it. A new one takes the keyboard to the date. */
  problem?: Problem | undefined;
  onChange(value: DateFields): void;
}) {
  const id = useId();
  const day = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (problem) day.current?.focus();
  }, [problem]);
  const wrong = problem && { "aria-invalid": true, "aria-describedby": id };
  return (
    <div className="ev-row ev-when">
      <span aria-hidden="true">{label}</span>
      <Input
        {...wrong}
        ref={day}
        type="date"
        aria-label={`${name} date`}
        required={required}
        min="0001-01-01"
        max="9999-12-31"
        value={value.day}
        onChange={(event) => onChange({ ...value, day: event.target.value })}
      />
      <Input
        {...wrong}
        type="time"
        aria-label={`${name} time`}
        required={required}
        value={value.time}
        onChange={(event) => onChange({ ...value, time: event.target.value })}
      />
      {problem && (
        <p id={id} role="alert" className="ev-error">
          {problem.message}
        </p>
      )}
    </div>
  );
}

/** Shown beside the guests rather than under the form. */
class GuestsError extends Error {}

export function EventForm({
  session,
  onClose,
  existing,
  template,
  copy = false,
  together = false,
  invitees,
  kept,
  onEdit,
  onSave,
}: {
  session: PodSession;
  onClose(): void;
  /** The version being edited. Keep it the same while the form is open: a save is refused when
   * what is stored has moved on from it. */
  existing?: Invitation | undefined;
  /** Details to start a new event from, such as an event being duplicated. */
  template?: KeptForm["template"] | undefined;
  /** Whether it copies another event. */
  copy?: boolean | undefined;
  /** The first step of hosting together always makes a private draft. */
  together?: boolean;
  /** The details and guests are what the person had written before, and this starts afresh. */
  kept?: ({ onRestart(): void } & KeptChoices) | undefined;
  /** Keep each change through a reload. False means the browser couldn't store it. */
  onEdit?: ((form: Omit<KeptForm, "id">) => boolean) | undefined;
  /** Who is invited now, or to start with; undefined when an event's guest list is not known. */
  invitees?: readonly FormGuest[] | undefined;
  /** The form stays open, with everything in it, until this resolves, and explains a rejection.
   * Resolves to what was saved, or to nothing when it has told the person itself. It can be closed
   * meanwhile, which `isOpen` tells: saving carries on, and a message says how it ended. */
  onSave(
    data: EventData,
    guests: GuestChanges,
    isOpen: () => boolean,
  ): Promise<Invitation | undefined>;
}) {
  const from = existing ?? template;
  const [initial] = useState(() => {
    const usual = defaultTimes(new Date());
    return { start: from?.startDate ?? usual.start, end: from ? from.endDate : usual.end };
  });
  const [start, setStart] = useState(() => kept?.schedule?.start ?? dateFields(initial.start));
  const [end, setEnd] = useState(() => kept?.schedule?.end ?? dateFields(initial.end));
  const lastStart = useRef(initial.start);
  const [deadline, setDeadline] = useState(
    () => kept?.schedule?.deadline ?? dateFields(from?.rsvpDeadline),
  );
  const [{ timeZone, repetition }] = useState(() => {
    const event = { ...from, startDate: initial.start };
    const repetition = repeatFields(event, !!existing);
    // Whose clock it goes by is settled by the first to say that it repeats.
    const known = !["never", "elsewhere"].includes(repetition.choice) && event.timeZone;
    return { timeZone: known || deviceZone(), repetition };
  });
  const [repeat, setRepeat] = useState(kept?.schedule?.repeat ?? repetition);
  const [visibility, setVisibility] = useState(from?.visibility ?? "invitees");
  // What the picker started from. The list can arrive or change while the form is open; compared
  // with that one, everyone the picker never showed would count as taken off.
  const [known] = useState(invitees);
  const invited = known ?? [];
  const unknown = !!existing && !known;
  /** Published: who can open it is no longer the form's to change. */
  const settled = existing?.publication === "published";
  const [picture, setPicture] = useState(() =>
    from?.image && isEventPicture(from.image) ? from.image : undefined,
  );
  const [preparing, setPreparing] = useState(false);
  const [online, setOnline] = useState(!!from?.onlineUrl);
  const onlineLink = useRef<HTMLInputElement>(null);
  const [people, setPeople] = useState(() => asPeople(invited));
  const [send, setSend] = useState(kept?.send ?? true);
  /** People without an account, to email the invitation to once anyone with its link can open it. */
  const [toEmail, setToEmail] = useState<readonly PersonWithoutAccount[]>(kept?.toEmail ?? []);
  // Guests that were chosen before stay in sight, and on the list.
  const [linkGuests, setLinkGuests] = useState(
    !settled && visibility === "link" && (invited.length > 0 || toEmail.length > 0),
  );
  const listed = visibility === "invitees" || linkGuests;
  const [error, setError] = useState<Problem>();
  const [pending, setPending] = useState<{ data: EventData; guests: GuestChanges }>();
  const [edits, setEdits] = useState(kept ? 1 : 0);
  const [temporary, setTemporary] = useState(false);
  const dirty = edits > 0 || (together && !!kept);
  const form = useRef<HTMLFormElement>(null);
  const [saving, setSaving] = useState<"Saving…" | "Publishing…">();
  const failure = useRef<HTMLParagraphElement>(null);
  const publication = useRef<"draft" | "published">("draft");
  const more = useRef<HTMLDetailsElement>(null);
  const draft = !existing || existing.publication === "draft";
  const unsaved = dirty || !!saving;
  useEffect(() => (unsaved ? warnBeforeLeaving() : undefined), [unsaved]);
  // The form can't hold the keyboard while it saves, so a failure takes it.
  // A date takes it by itself.
  useEffect(() => {
    if (error) failure.current?.focus();
  }, [error]);
  const wrong = (field: Problem["field"]) => (error?.field === field ? error : undefined);
  const touch = () => setEdits((before) => before + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every change to the form counts as an edit.
  useEffect(() => {
    if (!edits || !onEdit || !form.current) return;
    const fields = new FormData(form.current);
    const text = (name: string) => String(fields.get(name) ?? "") || undefined;
    const when = ({ day, time }: DateFields) => {
      const date = new Date(`${day}T${time}`);
      return Number.isNaN(+date) ? undefined : date;
    };
    const starts = when(start);
    const repeats = unfinishedRepeat(repeat, starts ?? lastStart.current, timeZone);
    const stored = onEdit({
      schedule: { start, end, deadline, repeat },
      template: {
        name: text("name"),
        startDate: starts,
        endDate: when(end),
        rsvpDeadline: when(deadline),
        ...(repeats && { repeats, timeZone }),
        location: text("location"),
        address: text("address"),
        onlineUrl: text("onlineUrl"),
        description: text("description"),
        capacity: text("capacity") ? Number(text("capacity")) : undefined,
        image: picture ?? text("image"),
        visibility,
        guestListVisible: fields.has("guestListVisible"),
      },
      invitees: people.map(({ webId, displayName }) => ({ webId, displayName })),
      send,
      toEmail,
    });
    setTemporary(stored === false);
  }, [edits]);
  const current = sessionGuard(session);
  const busy = useRef(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // While it saves there is nothing to discard: closing it only stops waiting.
  const { close, question } = useDiscardQuestion(
    dirty && !saving,
    existing ? "Discard your changes?" : "Discard this event?",
    onClose,
  );
  const restart = useDiscardQuestion(true, "Discard this event?", () => kept?.onRestart());
  async function finish({ data, guests }: { data: EventData; guests: GuestChanges }) {
    if (busy.current || !current()) return;
    busy.current = true;
    setPending(undefined);
    setSaving(draft && data.publication === "published" ? "Publishing…" : "Saving…");
    const release = warnBeforeLeaving();
    try {
      const saved = await onSave(data, guests, () => open.current);
      if (!current()) return;
      const emails = toEmail.flatMap((person) => person.emails?.slice(0, 1) ?? []);
      const offer =
        !!toEmail.length && saved?.publication === "published" && saved.visibility === "link";
      if (offer)
        toast.success(`'${saved.name}' is published`, {
          description: `${nameList(toEmail.map((person) => person.displayName))} can open it with the link.`,
          duration: 30_000,
          action: {
            label: "Email invitation",
            onClick: () => {
              if (!current()) return;
              openEmail(invitationEmail(saved, guestPage(saved.url), emails));
            },
          },
        });
      const waiting = open.current;
      if (waiting) onClose();
      else if (offer) return;
      // The hosted draft opens with the current audience on its focused title.
      // A lingering "Draft saved" toast can cover Publish and outlive the draft.
      if (offer || !saved || (together && waiting)) return;
      const published = draft && saved.publication === "published";
      if (waiting)
        toast.success(published ? "Event published" : existing ? "Changes saved" : "Draft saved");
      else toast.success(`'${saved.name}' is ${published ? "published" : "saved"}`);
    } catch (reason) {
      if (!current()) return;
      if (open.current) {
        setError({ message: explain(reason) });
        setSaving(undefined);
      }
      // This can be the only copy left, for instance if the person started another event.
      else
        toast.error(explain(reason), {
          description: data.name,
          duration: Number.POSITIVE_INFINITY,
          closeButton: true,
          position: "top-center",
          action: { label: "Try again", onClick: () => void finish({ data, guests }) },
        });
    } finally {
      busy.current = false;
      release();
    }
  }
  function submit(form: FormData) {
    const dates = readDates({ start, end, deadline }, { ...initial, deadline: from?.rsvpDeadline });
    form.set("startDate", dates.start.toISOString());
    form.set("endDate", dates.end?.toISOString() ?? "");
    form.set("rsvpDeadline", dates.deadline?.toISOString() ?? "");
    const rule = readRepeat(repeat, dates, timeZone);
    const same = repeat === repetition && +dates.start === +initial.start;
    // A rule that is left alone stays as it was written.
    const keep = repeat.choice === "elsewhere" || (same && rule);
    form.set("repeats", (keep ? from?.repeats : rule) ?? "");
    form.set("timeZone", timeZone);
    // A picture of the person's own takes the place of an image on another website.
    if (picture) form.set("image", picture);
    form.set(
      "publication",
      together ? "draft" : existing && !draft ? existing.publication : publication.current,
    );
    const data = invitationForm(form, session.webId, existing);
    const before = new Set(existing ? invited.map(({ webId }) => webId) : []);
    const chosen = inviteesFrom(
      listed || settled ? people : [],
      new Date(),
      new Set(invited.map(({ webId }) => webId)),
    );
    const publishing = draft && data.publication === "published";
    if (publishing && data.visibility === "invitees" && !unknown && !chosen.length)
      throw new GuestsError("Add at least one guest, or let anyone with the link open it.");
    const now = new Set(chosen.map(({ webId }) => webId));
    return {
      data,
      guests: {
        added: chosen.filter(({ webId }) => !before.has(webId)),
        removed: [...before].filter((webId): webId is string => !!webId && !now.has(webId)),
        send,
      },
    };
  }
  return (
    <Dialog open onOpenChange={(show) => !show && close()}>
      <DialogContent className="ev-dialog ev-form-dialog">
        <DialogHeader>
          <DialogTitle>
            {together
              ? "Host together"
              : existing
                ? "Edit event"
                : copy
                  ? "Duplicate event"
                  : "New event"}
          </DialogTitle>
          <DialogDescription>
            {together
              ? copy
                ? "Review the dates and details. The original stays open. Guests, co-hosts and links stay with it."
                : "Start with a private draft. Add guests by name, then invite co-hosts after you publish."
              : existing
                ? "Guests keep the same link and see your changes when they next open it."
                : "Nobody can see it until you publish it."}
          </DialogDescription>
        </DialogHeader>
        {pending && (
          <section aria-labelledby="ev-publish-title" className="ev-form">
            <h3 id="ev-publish-title">Publish this event?</h3>
            <p>
              {pending.data.visibility === "link"
                ? "Anyone with the link will be able to open it and reply."
                : "The people you invited will be able to open it and reply."}
            </p>
            <div className="ev-form-buttons">
              <Button variant="outline" onClick={() => setPending(undefined)}>
                Keep editing
              </Button>
              <Button onClick={() => void finish(pending)}>Publish</Button>
            </div>
          </section>
        )}
        {kept && !pending && (
          <p className="ev-notice ev-kept">
            This is what you had written before.
            <Button variant="outline" size="sm" disabled={!!saving} onClick={restart.close}>
              Start again
            </Button>
          </p>
        )}
        <form
          ref={form}
          hidden={!!pending}
          aria-busy={!!saving}
          className="ev-form"
          onChange={touch}
          onInvalidCapture={() => more.current?.setAttribute("open", "")}
          onSubmit={(event) => {
            event.preventDefault();
            setError(undefined);
            if (preparing) return;
            try {
              const result = submit(new FormData(event.currentTarget));
              if (existing?.publication === "draft" && result.data.publication === "published")
                setPending(result);
              else void finish(result);
            } catch (reason) {
              const { message } = reason as Error;
              const field =
                reason instanceof DateFieldError
                  ? reason.field
                  : reason instanceof GuestsError
                    ? "guests"
                    : undefined;
              // A closed section hides what is wrong in it.
              if (field === "deadline") more.current?.setAttribute("open", "");
              setError({ message, field });
            }
          }}
        >
          {temporary && (
            <p role="alert" className="ev-notice">
              This browser couldn't keep a draft. Keep this form open until you save it.
            </p>
          )}
          <div className="ev-form" inert={!!saving}>
            <div>
              <Label htmlFor="ev-name">Name</Label>
              <Input
                dir="auto"
                id="ev-name"
                name="name"
                required
                maxLength={200}
                defaultValue={from?.name}
                placeholder="Board games evening"
              />
            </div>
            {!together && (
              <PictureField
                value={picture}
                shared={settled}
                onBusy={setPreparing}
                onChange={(next) => {
                  touch();
                  setPicture(next);
                }}
              />
            )}
            <fieldset className="ev-section">
              <legend className="sr-only">When</legend>
              <WhenRow
                label="Starts"
                name="Start"
                required
                value={start}
                problem={wrong("start")}
                onChange={(next) => {
                  const moved = moveStart(next, end, lastStart.current);
                  lastStart.current = moved.last;
                  setStart(next);
                  setEnd(moved.end);
                }}
              />
              <WhenRow
                label="Ends"
                name="End"
                value={end}
                problem={wrong("end")}
                onChange={setEnd}
              />
              <RepeatField
                value={repeat}
                start={
                  start.day && start.time
                    ? new Date(`${start.day}T${start.time}`)
                    : lastStart.current
                }
                timeZone={timeZone}
                elsewhere={repetition.choice === "elsewhere"}
                problem={wrong("interval") ?? wrong("until") ?? wrong("count")}
                onChange={setRepeat}
              />
            </fieldset>
            <fieldset className="ev-section">
              <legend className="sr-only">Where</legend>
              <div className="ev-row">
                <Label htmlFor="ev-location">Place</Label>
                <Input
                  dir="auto"
                  id="ev-location"
                  name="location"
                  maxLength={500}
                  defaultValue={from?.location}
                  placeholder="The Blue Door"
                />
              </div>
              <div className="ev-row">
                <Label htmlFor="ev-address">Address</Label>
                <Input
                  dir="auto"
                  id="ev-address"
                  name="address"
                  maxLength={1000}
                  defaultValue={from?.address}
                  placeholder="Harbour steps, Merewick"
                  autoComplete="off"
                />
              </div>
              {!together &&
                (online ? (
                  <div className="ev-row">
                    <Label htmlFor="ev-online">Online</Label>
                    <Input
                      ref={onlineLink}
                      id="ev-online"
                      name="onlineUrl"
                      type="url"
                      aria-label="Online link"
                      defaultValue={from?.onlineUrl}
                      placeholder="https://"
                    />
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ev-add"
                    onClick={() => {
                      flushSync(() => setOnline(true));
                      onlineLink.current?.focus();
                    }}
                  >
                    <Link2 size={16} aria-hidden="true" />
                    Add an online link
                  </Button>
                ))}
            </fieldset>
            {!together && (
              <fieldset className="ev-section">
                <legend>Who can open it</legend>
                {settled ? (
                  <p className="ev-muted">
                    {visibility === "link"
                      ? "Anyone with the link. To invite people by name only, stop sharing the event first."
                      : `Only people you invite.${existing.guestListVisible ? " Guests can see who's coming." : ""} To let anyone with the link open it, use More actions on the event.`}
                  </p>
                ) : (
                  <div className="ev-choices">
                    <Label className="ev-choice">
                      <input
                        type="radio"
                        name="visibility"
                        value="invitees"
                        checked={visibility === "invitees"}
                        onChange={() => setVisibility("invitees")}
                      />
                      <span>
                        <strong>Only people I invite</strong>
                        <small>Each signs in with their own Solid account.</small>
                      </span>
                    </Label>
                    <Label className="ev-choice">
                      <input
                        type="radio"
                        name="visibility"
                        value="link"
                        checked={visibility === "link"}
                        onChange={() => {
                          setVisibility("link");
                          // Those who are chosen stay in sight, and on the list.
                          if (people.length) setLinkGuests(true);
                        }}
                      />
                      <span>
                        <strong>Anyone with the link</strong>
                        <small>Nobody needs an account to open it and reply.</small>
                      </span>
                    </Label>
                  </div>
                )}
                {unknown && (
                  <p className="ev-muted">
                    Your guest list couldn't be loaded, so you can't change it here just now.
                  </p>
                )}
                {listed && !unknown && (
                  <>
                    {wrong("guests") && (
                      <p ref={failure} role="alert" tabIndex={-1} className="ev-error">
                        {error?.message}
                      </p>
                    )}
                    <GuestPicker
                      session={session}
                      value={people}
                      onChange={(next) => {
                        touch();
                        setPeople(next);
                      }}
                      label={visibility === "link" ? "Guests (optional)" : "Guests"}
                      instead={(person) =>
                        settled ? (
                          <InviteInstead person={person} event={existing} />
                        ) : visibility === "invitees" ||
                          !toEmail.some((one) => same(one, person)) ? (
                          <>
                            <p>With a link they can open this event and reply without one.</p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                touch();
                                setVisibility("link");
                                setLinkGuests(true);
                                setToEmail((before) => [
                                  ...before.filter((one) => !same(one, person)),
                                  person,
                                ]);
                              }}
                            >
                              {visibility === "link"
                                ? "Email them the link"
                                : "Let anyone with the link open it"}
                            </Button>
                          </>
                        ) : null
                      }
                    />
                    {settled && (
                      <p className="ev-muted">
                        Anyone you remove here loses access when you save. Their replies are kept.
                      </p>
                    )}
                    {visibility === "link" && toEmail.length > 0 && (
                      <p className="ev-muted" role="status">
                        Once it's published, you can email the invitation to{" "}
                        {nameList(
                          toEmail.map((person) => person.displayName),
                          Number.POSITIVE_INFINITY,
                        )}
                        .
                      </p>
                    )}
                    {(visibility === "invitees" || people.length > 0) && (
                      <Label className="ev-check">
                        <input
                          type="checkbox"
                          checked={send}
                          onChange={(change) => setSend(change.target.checked)}
                        />
                        {draft
                          ? "Send it to their Solid inbox when I publish"
                          : "Send it to new guests' Solid inbox"}
                      </Label>
                    )}
                  </>
                )}
                {!settled && (
                  <Label className="ev-check" key={visibility}>
                    <input
                      type="checkbox"
                      name="guestListVisible"
                      defaultChecked={from?.visibility === visibility && from.guestListVisible}
                    />
                    <span>
                      Guests can see who's coming
                      <small>
                        {visibility === "link"
                          ? "Anyone with the link sees names and answers, not notes."
                          : "Everyone you invite sees names, answers and notes."}
                      </small>
                    </span>
                  </Label>
                )}
              </fieldset>
            )}
            <div>
              <Label htmlFor="ev-description">Description (optional)</Label>
              <Textarea
                dir="auto"
                id="ev-description"
                name="description"
                rows={2}
                maxLength={20000}
                defaultValue={from?.description}
                placeholder="What's planned, and what to bring"
              />
            </div>
            {!together && (
              <details
                ref={more}
                className="ev-more"
                open={
                  from?.capacity !== undefined ||
                  !!from?.rsvpDeadline ||
                  (!!from?.image && !picture)
                }
              >
                <summary>More options</summary>
                <div className="ev-form">
                  <WhenRow
                    label="Reply by"
                    name="Reply"
                    value={deadline}
                    problem={wrong("deadline")}
                    onChange={setDeadline}
                  />
                  <div>
                    <Label htmlFor="ev-capacity">Number of places</Label>
                    <Input
                      id="ev-capacity"
                      name="capacity"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={1000000}
                      step={1}
                      defaultValue={from?.capacity}
                    />
                  </div>
                  {!picture && (
                    <div>
                      <Label htmlFor="ev-image">Or an image on another website</Label>
                      <Input
                        id="ev-image"
                        name="image"
                        type="url"
                        defaultValue={from?.image && !isEventPicture(from.image) ? from.image : ""}
                        placeholder="https://"
                      />
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
          <div className="ev-form-foot">
            {error && !error.field && (
              <p ref={failure} role="alert" tabIndex={-1} className="ev-error">
                {error.message}
              </p>
            )}
            <div className="ev-form-buttons">
              <Button variant="ghost" onClick={close}>
                {saving ? "Close" : "Cancel"}
              </Button>
              {together ? (
                <Button type="submit" disabled={!!saving}>
                  {saving ?? "Save draft"}
                </Button>
              ) : draft ? (
                <>
                  {/* First in the form, so that Enter in a field saves a draft and never publishes. */}
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={!!saving || preparing}
                    onClick={() => {
                      publication.current = "draft";
                    }}
                  >
                    {saving === "Saving…" ? saving : "Save draft"}
                  </Button>
                  <Button
                    type="submit"
                    disabled={!!saving || preparing}
                    onClick={() => {
                      publication.current = "published";
                    }}
                  >
                    {saving === "Publishing…" ? saving : "Publish"}
                  </Button>
                </>
              ) : (
                <Button type="submit" disabled={!!saving || preparing}>
                  {saving ?? "Save changes"}
                </Button>
              )}
            </div>
          </div>
        </form>
        <p role="status" className="sr-only">
          {saving && `${saving} You can close this: saving carries on.`}
        </p>
        {question}
        {restart.question}
      </DialogContent>
    </Dialog>
  );
}
