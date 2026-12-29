// AUTHORED-BY Claude Opus 5.6
"use client";
import {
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
import { useId, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { useCalendarState } from "../state/calendar-context";
import { isPrivate, sharedAddresses, sharedProblem, withdrawConsent } from "../state/shared";
import type { SharedRow } from "../state/shared-calendars";
import { sharedCalendarHref } from "../state/shared-link";
import { remindsOf, setReminding, sharedOwner } from "../state/view";
import { ColourField } from "./colour-field";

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
  if (error !== undefined) return `${whose}. ${sharedProblem(error)}`;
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
export function SharedCalendarsConsent() {
  const { session, shared } = useCalendarState();
  const [later, setLater] = useState(false);
  const waiting = shared.rows.filter(({ error }) => error !== undefined && isPrivate(error));
  const first = waiting[0];
  const grant = first && sharedLinkGrant(session, first.url, first.error);
  if (!grant || later) return null;
  const names = new Intl.ListFormat("en-GB").format(waiting.map(({ title }) => title));
  return (
    <section className="cal-shared-consent" aria-label="Shared calendars">
      <p>
        {names} {waiting.length === 1 ? "is" : "are"} private, and your account hasn't been used
        there since this page was loaded.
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
