// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { isAllowed } from "@/lib/other-pods/agreements";
import { useCalendarState } from "../state/calendar-context";
import { calendarHolding, newEventHref } from "../state/editing";
import { eventContainer } from "../state/repository";
import {
  isPrivate,
  sharedAddresses,
  sharedProblem,
  statusOf,
  withdrawConsent,
} from "../state/shared";
import type { SharedRow } from "../state/shared-calendars";
import { sharedCalendarHref } from "../state/shared-link";
import { sharedRowFor } from "../state/shared-outbox";
import { calendarHref, dateKey, remindsOf, setReminding, sharedOwner } from "../state/view";
import { ColourField } from "./colour-field";
import { useCalendarEditing } from "./event-editor";

/** Takes a calendar off the person's list; the message can put it back. */
export function useRemoveShared() {
  const { session, shared } = useCalendarState();
  return async (row: SharedRow) => {
    try {
      await shared.remove(row);
    } catch {
      toast.error(`Couldn't remove ${row.title}. Please try again.`);
      return;
    }
    withdrawConsent(session, row.url);
    toast(`Removed '${row.title}' from your calendars`, {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: () =>
          void shared
            .add(row)
            .catch(() => toast.error(`Couldn't add ${row.title} again. Open its link to add it.`)),
      },
    });
  };
}
export function ColourDialog({
  title,
  colour: before,
  save,
  onClose,
}: {
  title: string;
  colour: string;
  save: (colour: string) => Promise<void>;
  onClose: () => void;
}) {
  const [colour, setColour] = useState(before);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="cal-create">
        <DialogTitle>Colour of {title}</DialogTitle>
        <DialogDescription>Only you see this colour.</DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            setError("");
            save(colour).then(onClose, () => {
              setSaving(false);
              setError("Couldn't save the colour. Please try again.");
            });
          }}
        >
          <ColourField value={colour} onChange={setColour} />
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
/** What is wrong with a calendar on the list, or whose it is when nothing is. */
function describe({ calendar, error, events, owner, host }: SharedRow): string {
  const whose = sharedOwner(owner ? { owner, host } : { host });
  if (error !== undefined)
    return `${whose}. ${statusOf(error) === 403 ? "You don't have access. " : ""}${sharedProblem(error)}`;
  if (!calendar) return whose;
  if (events === "failed") return `${whose}. Its events can't be loaded right now`;
  if (events === "partial") return `${whose}. Some of its events can't be shown`;
  return `${whose}${calendar.shared?.canEdit ? "" : " · View only"}`;
}
function SharedCalendarRow({ row }: { row: SharedRow }) {
  const { prefs, setPrefs, shared } = useCalendarState();
  const remove = useRemoveShared();
  const [colouring, setColouring] = useState(false);
  const id = useId();
  const { url, title, calendar } = row;
  const reminding = calendar ? remindsOf(prefs, calendar) : false;
  return (
    <li className="cal-calendar-row">
      <label className="cal-calendar-choice" htmlFor={id}>
        <Checkbox
          id={id}
          checked={!prefs.hidden.includes(url)}
          disabled={!calendar}
          onCheckedChange={(checked) =>
            setPrefs((current) => ({
              ...current,
              hidden: checked
                ? current.hidden.filter((hidden) => hidden !== url)
                : [...current.hidden, url],
            }))
          }
          aria-label={`Show ${title} calendar`}
          aria-describedby={`${id}-about`}
        />
        <span className="cal-swatch" style={{ backgroundColor: row.colour }} />
        <span className="cal-shared-name">
          <span dir="auto">{title}</span>
          <span className="cal-muted" id={`${id}-about`}>
            {describe(row)}
          </span>
        </span>
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" label={`${title} calendar menu`}>
            <MoreHorizontal aria-hidden="true" size={18} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem asChild>
            <Link href={sharedCalendarHref(url)}>About this calendar</Link>
          </DropdownMenuItem>
          {(row.error !== undefined || row.events) && (
            <DropdownMenuItem onSelect={shared.reload}>Try again</DropdownMenuItem>
          )}
          {calendar && (
            <DropdownMenuItem
              onSelect={() => setPrefs((current) => setReminding(current, url, !reminding))}
            >
              {reminding ? "Turn off reminders" : "Turn on reminders"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setColouring(true)}>Change colour…</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void remove(row)}>
            Remove from my calendars
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {colouring && (
        <ColourDialog
          title={title}
          colour={row.colour}
          save={(colour) => shared.recolour(row, colour)}
          onClose={() => setColouring(false)}
        />
      )}
    </li>
  );
}
/** The sidebar's list of calendars that other people keep. */
export function SharedCalendars() {
  const { shared } = useCalendarState();
  return (
    <>
      <h3 id="cal-shared-heading">Shared with me</h3>
      {shared.rows.length > 0 && (
        <ul className="cal-shared-list" aria-labelledby="cal-shared-heading">
          {shared.rows.map((row) => (
            <SharedCalendarRow key={row.url} row={row} />
          ))}
        </ul>
      )}
      <Link href="/shared?app=calendar">Find shared calendars</Link>
    </>
  );
}
/**
 * After signing in, one question for all the calendars that need the person's account again. It
 * stands above their own calendar, which has loaded meanwhile and can be used as it is.
 */
function Consent() {
  const { session, shared } = useCalendarState();
  const [later, setLater] = useState(false);
  const waiting = shared.rows.filter(
    ({ error, url, calendar }) =>
      isPrivate(error) ||
      (calendar &&
        !calendar.shared?.savedAccess &&
        !isAllowed(session, calendar.container) &&
        shared.waiting.some(
          (write) => !write.stopped && write.url.startsWith(eventContainer(url)),
        )),
  );
  const first = waiting[0];
  if (!first || later) return null;
  const grant =
    first.calendar && session.mode === "solid"
      ? session.grantResource
      : sharedLinkGrant(session, first.url, first.error);
  if (!grant) return null;
  const names = new Intl.ListFormat("en-GB").format(waiting.map(({ title }) => title));
  const unsent = shared.waiting.some((write) => !write.stopped && sharedRowFor(waiting, write.url));
  return (
    <section className="cal-shared-consent" aria-label="Shared calendars">
      <p>
        {unsent
          ? `Open ${names} with your account to send the changes saved on this device.`
          : `${names} ${waiting.length === 1 ? "is" : "are"} private, and your account hasn't been used there since this page was loaded.`}
      </p>
      <OpenSharedLink
        grant={grant}
        addresses={waiting.flatMap(({ url }) => sharedAddresses(url))}
        kind={waiting.length === 1 ? "calendar" : "set of calendars"}
        keep={{ session, item: { url: first.url, kind: "calendar" } }}
        onGranted={() => shared.agreed(waiting.map(({ url }) => url))}
      />
      <Button variant="ghost" onClick={() => setLater(true)}>
        Not now
      </Button>
    </section>
  );
}

/** Keep refused changes separate from the owner's current version. The person can open their
 * draft as a new event, and only an explicit discard removes it from this device. */
function UnsentChange() {
  const { shared, personal, known } = useCalendarState();
  const editing = useCalendarEditing();
  const router = useRouter();
  const [discard, setDiscard] = useState(false);
  const queue = shared.waiting.some((entry) => entry.stopped) ? shared : personal;
  const first = queue.waiting.find((entry) => entry.stopped);
  if (!first) return null;
  const { url, stopped } = first;
  const row = sharedRowFor(shared.rows, url);
  const title = row?.title ?? calendarHolding(known, url)?.title ?? "this calendar";
  const draft = queue.waiting.findLast((entry) => entry.url === url && entry.kind !== "delete");
  const data = draft && draft.kind !== "delete" ? draft.data : undefined;
  const name = data ? `your change to ‘${data.name}’` : "your deletion";
  const reason =
    stopped === "access"
      ? `You don't have access to change ${title} any more.`
      : stopped === "changed"
        ? `The event changed in ${title} while you were offline.`
        : `Couldn't save to ${title}.`;
  return (
    <section className="cal-shared-consent" aria-label="Unsent calendar change">
      <p role="alert">
        {reason} We kept {name} {queue.kept ? "on this device" : "in this tab"}.
      </p>
      <div>
        {data && (
          <Button
            onClick={() => {
              const { uid: _uid, retainFrom: _source, ...fields } = data;
              const copy = { ...fields, inCalendar: "" };
              editing?.startDraft(copy);
              router.push(newEventHref(copy, calendarHref("week", dateKey(data.start))));
            }}
          >
            Save a copy…
          </Button>
        )}
        {stopped !== "changed" && (queue === personal || row?.calendar?.shared?.canEdit) && (
          <Button variant="outline" onClick={() => void queue.review(url, "retry")}>
            Try again
          </Button>
        )}
        <Button variant="ghost" onClick={() => setDiscard(true)}>
          Discard change…
        </Button>
      </div>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the unsent change from this device. It can't be undone. The calendar stays
            as it is.
          </AlertDialogDescription>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => void queue.review(url, "discard")}>
            Discard change
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export function SharedCalendarsConsent() {
  return (
    <>
      <UnsentChange />
      <Consent />
    </>
  );
}
