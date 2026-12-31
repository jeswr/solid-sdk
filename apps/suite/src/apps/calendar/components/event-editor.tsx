// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Input,
  LoadingSkeleton,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Switch,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import {
  fromRRule,
  RecurrenceEditor,
  toRRule,
  type RecurrenceRule as UiRule,
} from "@jeswr/suite-ui/date-time";
import { Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { emailSource, withoutEmail } from "@/lib/calendar-mail";
import { dateLocale } from "@/lib/dates";
import { MAIL_PARAM, readMailDraft } from "@/lib/mail-draft";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { keepKeyboard } from "@/shell/phone/keyboard";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  asDate,
  type CalendarDate,
  type CalendarEvent,
  calendarIO,
  expandEvent,
  importICal,
  ruleToICal,
  type StoredItem,
  validateEvent,
} from "../lib/model";
import { isEntryDocument, sameEntry } from "../state/add-to-calendar";
import { useAudience, useCalendarState, useEventMutations } from "../state/calendar-context";
import { useDefaultReminder, withDefaultReminder } from "../state/default-reminder";
import {
  accountHolding,
  applySeriesPlan,
  calendarHolding,
  decodeEventRef,
  editorRecurrence,
  localEventItem,
  newEventHref,
  planSeriesEdit,
  quickDraft,
  readTitle,
  reviewChanges,
  type SeriesMode,
  type SeriesReplacement,
  storedEvent,
  timeUnread,
  withSourceCalendar,
} from "../state/editing";
import { FIRST_CALENDAR, FIRST_CHOICE, NOT_LOADED } from "../state/first-calendar";
import { type EmailDraft, emailRecipients, guestInvitation } from "../state/guest-email";
import type { GuestEvent, Hosting } from "../state/guest-event";
import { hostedInvitation, invitationDocument } from "../state/invitation";
import { inviteHref, inviteNote } from "../state/invite";
import { type GuestList, suggestedGuests, suggestedText } from "../state/new-event";
import { deviceOffline } from "../state/offline-cache";
import { placeOf, type ReturnPlace, savedEventOf } from "../state/return-focus";
import { sharedRow } from "../state/selection";
import { SharedSaveError, sharedProblem, statusOf } from "../state/shared";
import { audienceText } from "../state/sharing";
import { editedInstant, fieldDay, localZone, zoneFieldDate } from "../state/time-zone";
import {
  addDays,
  type CalendarInfo,
  calendarHref,
  dateKey,
  eventDateRange,
  isReadOnly,
  newEventTimes,
  recurrenceSummary,
  reminderSummary,
} from "../state/view";
import { moveStart, optionsSummary, readWhen, type When, whenFields } from "../state/when";
import { useCalendarNavigation } from "./calendar-app";
import { CalendarScreen } from "./calendar-views";
import { DeleteSharedEvent, NO_UNDO } from "./delete-shared-event";
import { useDeleteEvent } from "./event-actions";
import { EmailInvitation, EventGuests, ReviewGuests } from "./event-guests";
import { ReminderFields } from "./event-reminders";
import { EventTimeZoneField } from "./event-time-zone";
import { SeriesScopeDialog } from "./series-scope-dialog";

interface Quick {
  data: CalendarEvent;
  anchor: HTMLElement;
  preview?: CalendarEvent | undefined;
}
const quickSlot = ({ start, end }: CalendarEvent) => JSON.stringify([start, end]);
const Editing = createContext<
  | {
      openQuick: (start: CalendarDate, end: CalendarDate, anchor: HTMLElement) => void;
      draft: CalendarEvent | undefined;
      startDraft: (data: CalendarEvent) => void;
      consumeDraft: () => void;
      lastCalendar: string;
      remember: (calendar: string) => void;
      guestsFor: (url: string) => readonly string[];
      keepGuests: (url: string, addresses: readonly string[]) => void;
    }
  | undefined
>(undefined);
export function useCalendarEditing() {
  return useContext(Editing);
}
function useLarge() {
  const [large, setLarge] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setLarge(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return large;
}
export function CalendarEditingProvider({ children }: { children: ReactNode }) {
  const { calendars, prefs, session, reload } = useCalendarState();
  const [quick, setQuick] = useState<Quick>();
  // Escape still gives focus back to the slot. Reopening it restores the exact words typed,
  // including any date phrase. Nothing goes in the address or another account's storage.
  const unfinished = useRef(new Map<string, Omit<Quick, "anchor">>());
  const [draft, setDraft] = useState<CalendarEvent>();
  const [lastCalendar, setLast] = useState("");
  // An event has no place for the addresses of guests who only get an email. This provider
  // lives only for this visit and is keyed by the account and storage.
  const guests = useRef(new Map<string, readonly string[]>());
  const key = `suite:calendar:last:${session.webId}`;
  useEffect(() => {
    try {
      setLast(localStorage.getItem(key) ?? "");
    } catch {}
  }, [key]);
  const remember = (calendar: string) => {
    setLast(calendar);
    try {
      localStorage.setItem(key, calendar);
    } catch {}
  };
  return (
    <Editing
      value={{
        draft,
        startDraft: setDraft,
        consumeDraft: () => setDraft(undefined),
        lastCalendar,
        remember,
        guestsFor: (url) => guests.current.get(url) ?? [],
        keepGuests: (url, addresses) => {
          if (addresses.length) guests.current.set(url, addresses);
          else guests.current.delete(url);
        },
        openQuick: (start, end, anchor) => {
          const visible =
            calendars.status === "ready"
              ? calendars.calendars.filter((c) => !prefs.hidden.includes(c.url))
              : [];
          const calendar = visible.find((c) => c.url === lastCalendar) ?? visible[0];
          if (calendars.status === "ready" && !calendars.calendars.length && calendars.unread) {
            toast.error(NOT_LOADED, { action: { label: "Retry", onClick: reload } });
            return;
          }
          if (!calendar && (calendars.status !== "ready" || calendars.calendars.length)) {
            toast.error("Show one of your calendars first");
            return;
          }
          const inCalendar = calendar ? `${calendar.url}#it` : FIRST_CHOICE;
          const data = { name: "", start, end, inCalendar };
          setQuick({ ...(unfinished.current.get(quickSlot(data)) ?? { data }), anchor });
        },
      }}
    >
      {children}
      {quick && (
        <QuickCreate
          key={quickSlot(quick.data)}
          quick={quick}
          close={(held) => {
            const slot = quickSlot(quick.data);
            setQuick(undefined);
            if (!held) {
              unfinished.current.delete(slot);
              return;
            }
            unfinished.current.set(slot, held);
            toast("Draft kept in this time slot for this visit.", {
              duration: 10_000,
              action: {
                label: "Reopen",
                onClick: () => {
                  if (quick.anchor.isConnected && unfinished.current.get(slot) === held)
                    setQuick((current) => current ?? { ...held, anchor: quick.anchor });
                },
              },
            });
          }}
          more={(data) => {
            unfinished.current.delete(quickSlot(quick.data));
            setDraft(data);
            setQuick(undefined);
          }}
        />
      )}
    </Editing>
  );
}
export function CalendarSelect({
  value,
  onChange,
  onAutoSelect,
  label = "Calendar",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Called instead of `onChange` when the field picks a calendar by itself. */
  onAutoSelect?: (value: string) => void;
  label?: string;
}) {
  const { prefs, calendars, writable: list, reload } = useCalendarState();
  const own = list.filter(({ shared }) => !shared);
  const others = list.filter(({ shared }) => shared);
  const selected = list.find((c) => `${c.url}#it` === value);
  // Never pick a hidden calendar unasked: what is saved there would be out of sight (#616 F5).
  // Nor someone else's: they and everyone they share it with would see the event.
  const visible = own.find((c) => !prefs.hidden.includes(c.url));
  const unread = calendars.status === "ready" && !own.length && calendars.unread;
  // Without a calendar yet, one is made as the event is saved.
  const none = calendars.status === "ready" && !own.length && !unread;
  const first = visible ? `${visible.url}#it` : none ? FIRST_CHOICE : undefined;
  const choose = onAutoSelect ?? onChange;
  useEffect(() => {
    if (first && (!value || (value === FIRST_CHOICE && !none))) choose(first);
  }, [value, first, none, choose]);
  const making = none && value === FIRST_CHOICE;
  const placeholder =
    calendars.status === "loading"
      ? "Loading calendars…"
      : calendars.status === "error" || unread
        ? "Calendars could not be loaded"
        : !selected && !making
          ? "Choose a calendar"
          : undefined;
  return (
    <div className="cal-field">
      <label>
        <span>{label}</span>
        <span className="cal-calendar-select">
          {/* Without a colour it would be an empty box, which looks like a checkbox. */}
          {(making || selected) && (
            <span
              className="cal-swatch"
              style={{ backgroundColor: making ? FIRST_CALENDAR.colour : selected?.colour }}
            />
          )}
          <select
            aria-label={label}
            value={selected || making ? value : ""}
            required
            disabled={!list.length && !none}
            onChange={(e) => onChange(e.target.value)}
          >
            {placeholder && <option value="">{placeholder}</option>}
            {none && <option value={FIRST_CHOICE}>{FIRST_CALENDAR.title}</option>}
            {own.map((c) => (
              <option key={c.url} value={`${c.url}#it`}>
                {c.title}
              </option>
            ))}
            {others.length > 0 && (
              <optgroup label="Shared with me">
                {others.map((c) => (
                  <option key={c.url} value={`${c.url}#it`}>
                    {`${c.title} · ${c.shared?.owner ?? c.shared?.host}`}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </span>
      </label>
      {selected && <WhoElse calendar={selected} />}
      {unread && (
        <div role="alert">
          {NOT_LOADED}{" "}
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
/** Says beside the calendar that an event saved there is not the person's alone. */
function WhoElse({ calendar }: { calendar: CalendarInfo }) {
  const audience = useAudience(calendar);
  const offline = deviceOffline(useConnectionState());
  const text = calendar.shared
    ? `${calendar.shared.owner ?? calendar.shared.host} keeps this calendar. Everyone who can open it sees the event.`
    : audience && audienceText(audience);
  return text ? (
    <p className="cal-who-else">
      <Users size={14} aria-hidden="true" />
      <span>
        {text}
        {calendar.shared &&
          offline &&
          " You're offline. Changes stay on this device until you're back online."}
      </span>
    </p>
  ) : null;
}
function QuickCreate({
  quick,
  close,
  more,
}: {
  quick: Quick;
  close: (held?: Omit<Quick, "anchor">) => void;
  more: (data: CalendarEvent) => void;
}) {
  const [title, setTitle] = useState(quick.data.name);
  const [calendar, setCalendar] = useState(quick.data.inCalendar ?? "");
  const [parsed, setParsed] = useState<CalendarEvent | undefined>(quick.preview);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  /** The title whose time couldn't be read, once the person has been told. */
  const told = useRef("");
  // Known at the first press, before anything is redrawn.
  const working = useRef(false);
  const { writable, session, createFirst, setSavedEvent } = useCalendarState();
  const saved = useRef(false);
  const [defaultReminder] = useDefaultReminder(session.webId);
  const editing = useCalendarEditing();
  const mutations = useEventMutations();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const anchor = useRef({
    contextElement: quick.anchor,
    getBoundingClientRect: () => {
      // The keyboard may cover the time slot itself. Place the form just inside the
      // visible page in that case, even if the browser panned to the focused input.
      if (document.documentElement.hasAttribute("data-phone-keyboard"))
        return new DOMRect(
          window.innerWidth / 2,
          (window.visualViewport?.offsetTop ?? 0) + 12,
          0,
          0,
        );
      return quick.anchor.getBoundingClientRect();
    },
  });
  const dirty = Boolean(title.trim());
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
  const parse = (title: string) => {
    const data = quickDraft(
      title,
      { ...quick.data, inCalendar: calendar },
      new Date(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    validateEvent({ ...data, inCalendar: undefined });
    setParsed(data);
    return data;
  };
  const save = async () => {
    setError("");
    let data: CalendarEvent;
    try {
      data = parse(title);
    } catch {
      setError("Check the title and date phrase before saving.");
      return;
    }
    if (timeUnread(title, data) && told.current !== title) {
      told.current = title;
      setError(
        `The time in the title couldn't be read. Change it, or save again to keep the event at ${eventDateRange(data)}.`,
      );
      return;
    }
    let target = writable.find((c) => `${c.url}#it` === calendar);
    if (!target && calendar !== FIRST_CHOICE) {
      setError("Choose a calendar.");
      return;
    }
    // Not kept on this device yet, so what was typed stays here until there is a place for it.
    working.current = true;
    setSaving(true);
    try {
      target ??= await createFirst();
      data = { ...data, inCalendar: `${target.url}#it` };
      const url = new URL(`${crypto.randomUUID()}.ttl`, target.container).href;
      const uid = crypto.randomUUID();
      const event = target.shared ? data : withDefaultReminder(data, defaultReminder);
      await mutations.create(url, { ...event, uid });
      if (!target.shared) editing?.remember(target.url);
      saved.current = true;
      setSavedEvent(savedEventOf(data, target.url));
      close();
    } catch (failure) {
      working.current = false;
      setSaving(false);
      setError(
        Object(failure).status === 403
          ? "You don't have access to this calendar."
          : failure instanceof SharedSaveError || (!target && failure instanceof Error)
            ? failure.message
            : "Couldn't save this event. Your draft is still here. Try again.",
      );
    }
  };
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !working.current)
          close(
            dirty
              ? { data: { ...quick.data, name: title, inCalendar: calendar }, preview: parsed }
              : undefined,
          );
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        className="cal-quick cal-form"
        aria-label="New event"
        role="dialog"
        collisionPadding={12}
        sticky="always"
        onEscapeKeyDown={(event) => {
          if (working.current) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (working.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // The view moves to an event just saved; the keyboard stays without moving it back.
          quick.anchor.focus({ preventScroll: saved.current });
        }}
      >
        <h2>New event</h2>
        <form
          inert={saving}
          onSubmit={(event) => {
            event.preventDefault();
            if (!working.current) void save();
          }}
        >
          <label className="cal-field" htmlFor="cal-quick-title">
            Title
            <Input
              dir="auto"
              id="cal-quick-title"
              required
              aria-label="Title"
              placeholder="Lunch with Bob tomorrow 1pm"
              autoComplete="off"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setError("");
                setParsed(undefined);
                // The line below shows, as it is typed, when the event would be. Half a phrase
                // that means nothing yet is no mistake until the field is left.
                if (e.target.value.trim())
                  try {
                    parse(e.target.value);
                  } catch {}
              }}
              onBlur={() => {
                if (title.trim())
                  try {
                    parse(title);
                  } catch {
                    setError("Check the date phrase, or choose More options.");
                  }
              }}
            />
          </label>
          <p role="status">
            {eventDateRange(parsed ?? quick.data)}
            {parsed?.recurrence && ` · ${recurrenceSummary(parsed.recurrence)}`}
          </p>
          <CalendarSelect value={calendar} onChange={setCalendar} />
          {error && <p role="alert">{error}</p>}
          <div className="cal-actions">
            <Button type="submit" disabled={saving} onMouseDown={keepKeyboard}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="outline"
              type="button"
              disabled={saving}
              onClick={() => {
                try {
                  const data = title.trim()
                    ? parse(title)
                    : { ...quick.data, name: "", inCalendar: calendar };
                  more(data);
                  router.push(newEventHref(data, `${pathname}?${params}`));
                } catch {
                  setError("Check the date phrase before continuing.");
                }
              }}
            >
              More options
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
/** The end is before the start, or missing: said beside the message and on the end's own fields. */
class EndError extends Error {}
const ERROR_ID = "cal-event-error";
const MAX_GUESTS = 50;
const FORM_ID = "cal-event-form";
/** Start and end as the browser's own date and time pickers; the end follows the start. */
function WhenFields({
  when,
  onChange,
  endDate,
  endWrong,
}: {
  when: When;
  onChange: (when: When) => void;
  endDate: Ref<HTMLInputElement>;
  /** The message with the id `ERROR_ID` is about the end. */
  endWrong: boolean;
}) {
  const field = (
    label: string,
    type: "date" | "time",
    value: string,
    change: (value: string) => void,
    more: ComponentProps<typeof Input> = {},
  ) => (
    <Input
      {...more}
      type={type}
      aria-label={label}
      required
      value={value}
      {...(type === "date" ? { min: "0001-01-01", max: "9999-12-31" } : {})}
      onChange={(event) => change(event.target.value)}
    />
  );
  const end = endWrong ? { "aria-invalid": true, "aria-describedby": ERROR_ID } : {};
  return (
    <div className="cal-when">
      <label className="cal-switch" htmlFor="cal-event-all-day">
        All day
        <Switch
          id="cal-event-all-day"
          aria-label="All day"
          checked={when.allDay}
          onCheckedChange={(allDay) => onChange({ ...when, allDay })}
        />
      </label>
      <div className="cal-when-row">
        <span aria-hidden="true">Starts</span>
        {field("Start date", "date", when.startDay, (startDay) =>
          onChange(moveStart(when, { startDay })),
        )}
        {!when.allDay &&
          field("Start time", "time", when.startTime, (startTime) =>
            onChange(moveStart(when, { startTime })),
          )}
      </div>
      <div className="cal-when-row">
        <span aria-hidden="true">Ends</span>
        {field("End date", "date", when.endDay, (endDay) => onChange({ ...when, endDay }), {
          ...end,
          ref: endDate,
        })}
        {!when.allDay &&
          field("End time", "time", when.endTime, (endTime) => onChange({ ...when, endTime }), end)}
      </div>
    </div>
  );
}
function uiRule(data: CalendarEvent): UiRule | null {
  if (!data.recurrence) return null;
  try {
    return fromRRule(ruleToICal(data.recurrence));
  } catch {
    return null;
  }
}
function modelRule(value: UiRule | null, data: CalendarEvent) {
  if (!value) return undefined;
  // Use the model's ICS rule adapter, which rejects unsupported ordinal patterns explicitly.
  const result = importICal(
    `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:adapter\nSUMMARY:Rule\nDTSTART;VALUE=DATE:20261101\n${toRRule(value)}\nEND:VEVENT\nEND:VCALENDAR`,
  );
  if (!result.events[0]?.recurrence)
    throw new Error("Choose a day-of-month pattern; ordinal weekdays are not supported yet.");
  return { ...result.events[0].recurrence, exceptDate: data.recurrence?.exceptDate };
}
/** For dates that Events can't hold: a letter with the title, time and place, and no page. */
function emailDraft(
  event: CalendarEvent,
  emails: readonly string[],
  active: () => boolean,
): EmailDraft {
  return {
    label: "Email guests",
    recipients: emails.join(", "),
    link: false,
    open(value) {
      if (!active()) return "Open this event again with the account you used.";
      const to = emailRecipients(value, MAX_GUESTS);
      if (typeof to === "string") return to;
      const link = document.createElement("a");
      link.href = guestInvitation(event, to);
      link.click();
    },
  };
}
export function CalendarEditorRoute({ eventRef }: { eventRef: string }) {
  const { session, calendars, known, shared, writes, prefs, track } = useCalendarState();
  const elsewhere = sharedRow(shared.rows, eventRef);
  // Someone else's calendar opens in its own time, after the person's.
  const opening = Boolean(elsewhere && !elsewhere.calendar && elsewhere.error === undefined);
  const [defaultReminder] = useDefaultReminder(session.webId);
  const editing = useCalendarEditing();
  const { view: backgroundView } = useCalendarNavigation();
  const params = useSearchParams();
  const [loaded, setLoaded] = useState<{
    item: StoredItem<CalendarEvent>;
    request?: string | null;
    mail?: ReturnType<typeof readMailDraft>;
  }>();
  const [error, setError] = useState("");
  const occurrence = params.get("occurrence");
  const start = params.get("start");
  const end = params.get("end");
  const cal = params.get("cal");
  const suggested = params.get("name") ?? params.get("title") ?? "";
  const about = params.get("description") ?? params.get("text") ?? "";
  const fromMail = params.get(MAIL_PARAM);
  const date =
    params.get("d") ??
    params.get("return")?.match(/[?&]d=(\d{4}-\d{2}-\d{2})/)?.[1] ??
    dateKey(new Date());
  // biome-ignore lint/correctness/useExhaustiveDependencies: a loaded editor owns a stable snapshot until save or reload
  useEffect(() => {
    if (calendars.status !== "ready" || opening) return;
    let live = true;
    setError("");
    setLoaded(undefined);
    try {
      if (eventRef === "new") {
        const visible = calendars.calendars.filter((c) => !prefs.hidden.includes(c.url));
        const first = visible.find((c) => c.url === editing?.lastCalendar) ?? visible[0];
        const convert = (s: string): CalendarDate => (s.length === 10 ? s : new Date(s));
        const usual = newEventTimes(date);
        const begin = start ? convert(start) : usual.start;
        const mail = editing?.draft ? undefined : readMailDraft(session, "event", params);
        const data = editing?.draft ?? {
          ...suggestedText(mail?.fields ?? params),
          start: begin,
          end: end
            ? convert(end)
            : typeof begin === "string"
              ? addDays(begin, 1)
              : new Date(+begin + 3600000),
          inCalendar:
            cal ?? (first ? `${first.url}#it` : calendars.calendars.length ? "" : FIRST_CHOICE),
        };
        asDate(data.start);
        if (data.end !== undefined) asDate(data.end);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey(data.start)))
          throw new Error("Invalid event dates");
        setLoaded({
          item: { url: "", etag: null, data: withDefaultReminder(data, defaultReminder) },
          request: fromMail,
          mail,
        });
        editing?.consumeDraft();
      } else {
        if (elsewhere && (!elsewhere.calendar || isReadOnly(elsewhere.calendar))) {
          setError(
            elsewhere.calendar
              ? `You can view ${elsewhere.title}, not change it.`
              : statusOf(elsewhere.error) === 403
                ? `You don't have access to ${elsewhere.title}.`
                : `Couldn't open ${elsewhere.title}. ${sharedProblem(elsewhere.error)}.`,
          );
          return;
        }
        const url = decodeEventRef(eventRef, session.storageUrl, known);
        const prepare = (item: StoredItem<CalendarEvent>) => ({
          item: withSourceCalendar(item, known),
        });
        const local = localEventItem(url, writes);
        if (local) setLoaded(prepare(local));
        else
          void track((account) =>
            storedEvent(elsewhere?.calendar?.shared?.reader ?? account, url),
          ).then(
            (item) => {
              if (!live) return;
              if (item) setLoaded(prepare(item));
              else setError("This event is no longer here.");
            },
            (failure) =>
              live &&
              setError(
                failure?.status === 403
                  ? "You don't have access to this event."
                  : "Couldn't load this event. Return to the calendar and retry.",
              ),
          );
      }
    } catch {
      setError("This event reference or its dates are invalid.");
    }
    return () => {
      live = false;
    };
  }, [
    eventRef,
    session,
    calendars.status,
    opening,
    start,
    end,
    cal,
    suggested,
    about,
    date,
    fromMail,
  ]);
  return (
    <>
      <div className="cal-editor-background">
        <CalendarScreen view={backgroundView} background />
      </div>
      {calendars.status === "error" ? null : error ? (
        <div role="alert">{error}</div>
      ) : loaded ? (
        <EventEditor
          key={`${eventRef}:${loaded.item.etag}:${loaded.request ?? ""}`}
          item={loaded.item}
          mail={loaded.mail}
          lostMail={Boolean(loaded.request && !loaded.mail)}
          occurrence={occurrence}
        />
      ) : (
        <LoadingSkeleton label="Loading event" />
      )}
    </>
  );
}
function eventWhen({ start, end, timeZone }: CalendarEvent) {
  return readWhen(zoneFieldDate(start, timeZone), zoneFieldDate(end, timeZone));
}

function LatestDetails({ changes }: { changes: ReturnType<typeof reviewChanges> }) {
  const { fields, latest, dates } = changes;
  const labels = {
    name: "Title",
    location: "Location",
    description: "Description",
    reminders: "Reminders",
  };
  return (
    <>
      <strong>Changed elsewhere</strong>
      <dl>
        {fields.map((key) => (
          <div key={key}>
            <dt>{labels[key]}</dt>
            <dd dir="auto">
              {(key === "reminders"
                ? latest.reminders?.map(reminderSummary).join(", ")
                : latest[key]) || "Removed"}
            </dd>
          </div>
        ))}
        {dates && (
          <div>
            <dt>When</dt>
            <dd>
              {eventDateRange(latest, latest.timeZone)} {latest.timeZone}
              {latest.recurrence && ` · ${recurrenceSummary(latest.recurrence)}`}
            </dd>
          </div>
        )}
      </dl>
    </>
  );
}

function EventEditor({
  item,
  mail,
  lostMail,
  occurrence,
}: {
  item: StoredItem<CalendarEvent>;
  mail: ReturnType<typeof readMailDraft>;
  /** The email was in another tab, or before a reload: nothing of it was kept. */
  lostMail: boolean;
  occurrence: string | null;
}) {
  const { calendars, known, writable, returnPlace, setSavedEvent, session, createFirst } =
    useCalendarState();
  const confirmed = useRef(item);
  const replacement = useRef<SeriesReplacement["current"]>(undefined);
  const editing = useCalendarEditing();
  const router = useRouter();
  const params = useSearchParams();
  const large = useLarge();
  const focusGuests = Boolean(item.url) && params.get("focus") === "guests";
  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusGuests) titleInput.current?.focus();
  }, [focusGuests]);
  const zone = item.data.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [snapshot] = useState(() => {
    if (!occurrence || !item.data.recurrence) return { data: item.data, error: "" };
    try {
      const at = typeof item.data.start === "string" ? occurrence : new Date(occurrence);
      const resolved = expandEvent(item.data, new Date(at), new Date(+new Date(at) + 1), zone).find(
        (e) => +new Date(e.start) === +new Date(at),
      );
      if (!resolved) throw new Error("Unknown occurrence");
      return { data: resolved, error: "" };
    } catch {
      return {
        data: item.data,
        error: "This occurrence is no longer part of the series. Open it again from the calendar.",
      };
    }
  });
  // The words of an email and the link back to it are apart from what the person writes.
  const [{ initial, mailSource }] = useState(() => {
    const { data } = snapshot;
    // Anyone can write a link to a new event. Only Mail's own hand-over has an email to show.
    const trusted = item.url ? !calendarHolding(known, item.url)?.shared : mail;
    const mailSource = trusted ? emailSource(data.description) : undefined;
    return {
      mailSource,
      initial: mailSource ? { ...data, description: mailSource.source } : data,
    };
  });
  const [own, setOwn] = useState(initial);
  const originalText = mailSource?.text ?? "";
  const [message, setMessage] = useState(originalText);
  // Fields show and accept wall-clock time in the event's own zone (state/time-zone.ts).
  const [savedTimes, setSavedTimes] = useState(initial);
  const [ownWhen, setOwnWhen] = useState(() => eventWhen(initial));
  const [changes, setChanges] = useState<ReturnType<typeof reviewChanges>>();
  const changedDetails = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (changes) changedDetails.current?.focus();
  }, [changes]);
  const [ownRule, setOwnRule] = useState(uiRule(initial));
  // A title typed for a new event may say when it is, as in quick create. What it says shows in
  // the form and is saved, until the person sets the date by hand or keeps the title as typed.
  const [readsTitle, setReadsTitle] = useState(false);
  const datedByHand = useRef(false);
  const keptTitle = useRef(!!mail || params.has("title") || params.has("name"));
  const read =
    readsTitle && !item.url
      ? readTitle(
          own.name,
          // A time alone is on the day the form shows.
          { ...own, start: ownWhen.startDay || own.start },
          new Date(),
          own.timeZone ?? localZone(),
        )
      : undefined;
  const data = read ?? own;
  const when = read
    ? readWhen(zoneFieldDate(read.start, read.timeZone), zoneFieldDate(read.end, read.timeZone))
    : ownWhen;
  const rule = read ? uiRule(read) : ownRule;
  /** Change the form as it is shown: what was read from the title is then the person's own. */
  const setData = (next: CalendarEvent) => {
    setOwn(next);
    if (!read) return;
    setOwnWhen(when);
    setOwnRule(rule);
  };
  const setWhen = (next: When) => {
    datedByHand.current = true;
    setReadsTitle(false);
    if (read) setData(read);
    setOwnWhen(next);
  };
  const { allDay } = when;
  const { start, end } = whenFields(when);
  const [options, setOptions] = useState(false);
  const [ruleError, setRuleError] = useState("");
  const [error, setError] = useState("");
  const [endWrong, setEndWrong] = useState(false);
  const endDate = useRef<HTMLInputElement>(null);
  const [discard, setDiscard] = useState(false);
  const [scope, setScope] = useState<"save" | "delete">();
  const [busy, setBusy] = useState(false);
  const [suggested] = useState(() =>
    item.url
      ? { people: [], emails: editing?.guestsFor(item.url) ?? [], omitted: false }
      : suggestedGuests(mail?.fields ?? params, session.webId),
  );
  useEffect(() => mail?.clear(), [mail]);
  const [guests, setGuests] = useState<GuestList>(suggested);
  const [query, setQuery] = useState("");
  const [review, setReview] = useState<CalendarEvent>();
  const [email, setEmail] = useState<{ draft: EmailDraft; finish(): void }>();
  const host = hostedInvitation({ url: item.url, uid: initial.uid }, session.storageUrl);
  const invitations = useRef<GuestEvent>(undefined);
  const [hosting, setHosting] = useState<Hosting>();
  const [hostNote, setHostNote] = useState<string | undefined>(host ? undefined : "");
  const checking = hostNote === undefined;
  useEffect(() => {
    if (!host) return;
    let live = true;
    const local = "Changes here only affect your calendar.";
    void import("../state/guest-event").then(
      async ({ GuestEvent, guestProblem }) => {
        try {
          const editor = new GuestEvent(session);
          const current = await editor.open(host, initial);
          if (!live || session.active?.() === false) return;
          invitations.current = editor;
          setHosting(current);
          setHostNote(current ? "" : `${local} Edit the invitation in Events.`);
        } catch (error) {
          if (live && session.active?.() !== false)
            setHostNote(`${guestProblem(error, "open")} ${local}`);
        }
      },
      () => {
        if (live && session.active?.() !== false)
          setHostNote(`Couldn't check the invitation. ${local}`);
      },
    );
    return () => {
      live = false;
    };
  }, [host, initial, session]);
  const inviting = guests.people.length > 0 || guests.emails.length > 0;
  const mutations = useEventMutations();
  const remove = useDeleteEvent();
  const originalSignature = useRef(
    JSON.stringify({ data: initial, when: eventWhen(initial), rule: uiRule(initial) }),
  );
  // A calendar the field picked by itself is not an edit (#616 F5).
  const autoCalendar = useRef<string | undefined>(undefined);
  const dirty =
    Boolean(email) ||
    Boolean(query) ||
    message !== originalText ||
    (guests !== suggested && (inviting || suggested.people.length + suggested.emails.length > 0)) ||
    JSON.stringify({
      data:
        own.inCalendar && own.inCalendar === autoCalendar.current
          ? { ...own, inCalendar: initial.inCalendar }
          : own,
      when: ownWhen,
      rule: ownRule,
    }) !== originalSignature.current;
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
  const leaving = useRef(false);
  /** Back to the calendar, with the keyboard on the event or on where it was. */
  const close = (place: ReturnPlace | undefined = item.url ? placeOf(initial) : undefined) => {
    returnPlace.current = place;
    leaving.current = Boolean(place);
    const back = params.get("return");
    router.push(
      back && /^\/calendar\/(month|week|day|agenda)\?d=\d{4}-\d{2}-\d{2}$/.test(back)
        ? back
        : calendarHref("week", dateKey(initial.start)),
    );
  };
  const cancel = () => {
    if (!busy) dirty ? setDiscard(true) : close();
  };
  const calendar = writable.find((c) => `${c.url}#it` === data.inCalendar);
  const offline = deviceOffline(useConnectionState());
  /** The person whose calendar an existing event is in, when it isn't theirs. */
  const holder = item.url ? calendarHolding(known, item.url)?.shared : undefined;
  const canInvite =
    !holder && (host || (!isEntryDocument(item.url) && !invitationDocument(initial.uid)));
  const repeating = Boolean(data.recurrence || item.data.recurrence);
  // An invitation in Events needs one start and end. Anyone can still get the dates by email.
  const byEmail = !host && !calendar?.shared && (allDay || repeating);
  const onlyEmail = byEmail && !guests.people.length;
  const guestNote = calendar?.shared
    ? "Choose a calendar of your own to invite people."
    : allDay
      ? byEmail
        ? "Invite people by email, or choose a start and end time to invite their accounts."
        : "Choose a start and end time to invite people."
      : repeating
        ? byEmail
          ? "Invite people by email, or choose a single date without repeats to invite their accounts."
          : "Choose a single date without repeats to invite people."
        : (hostNote ?? "Checking the invitation…");
  const [asking, setAsking] = useState(false);
  const chooseCalendar = (inCalendar: string) => {
    const reminders = (into: string) =>
      writable.find((c) => `${c.url}#it` === into)?.shared ? undefined : initial.reminders;
    setOwn((current) => {
      // The person's usual reminder is theirs: it isn't put in a calendar that others keep.
      const usual =
        !item.url &&
        JSON.stringify(current.reminders) === JSON.stringify(reminders(current.inCalendar ?? ""));
      const { reminders: _, ...rest } = current;
      const next = reminders(inCalendar);
      return usual
        ? { ...rest, inCalendar, ...(next ? { reminders: next } : {}) }
        : { ...current, inCalendar };
    });
  };
  function assembled(): CalendarEvent {
    if (snapshot.error) throw new Error(snapshot.error);
    const read = (
      field: CalendarDate | undefined,
      stored: CalendarDate | undefined,
      unchanged: boolean,
    ) =>
      // The inputs show whole minutes: an untouched time keeps its stored seconds.
      unchanged && data.timeZone === savedTimes.timeZone
        ? stored
        : editedInstant(field, data.timeZone, stored, savedTimes.timeZone);
    const first = eventWhen(savedTimes);
    const same = (...keys: (keyof When)[]) => keys.every((key) => when[key] === first[key]);
    const begin = read(start, savedTimes.start, same("allDay", "startDay", "startTime"));
    const finish = read(
      end,
      savedTimes.end,
      savedTimes.end !== undefined && same("allDay", "endDay", "endTime"),
    );
    if (!begin || !finish)
      throw new Error(allDay ? "Enter a start and end date." : "Enter a start and end time.");
    if (+new Date(finish) <= +new Date(begin))
      throw new EndError(
        allDay ? "The last day can't be before the first." : "End must be after start.",
      );
    if (ruleError) throw new Error(ruleError);
    const result = {
      ...data,
      ...(mailSource
        ? { description: [message.trim(), data.description].filter(Boolean).join("\n\n") }
        : {}),
      name: data.name.trim(),
      start: begin,
      end: finish,
      recurrence: editorRecurrence(data.recurrence, begin, data.timeZone ?? localZone()),
    };
    // Before validation, which would report the missing calendar as a malformed address.
    if (!calendar && data.inCalendar !== FIRST_CHOICE)
      throw new Error(
        calendars.status === "loading" ? "Your calendars are still loading." : "Choose a calendar.",
      );
    validateEvent(calendar ? result : { ...result, inCalendar: undefined });
    return result;
  }
  /** Set at the first press, so that a second one before anything is redrawn saves nothing more. */
  const working = useRef(false);
  async function persist(action: "save" | "delete", mode: SeriesMode, shared?: CalendarEvent) {
    const active = () => session.active?.() !== false;
    if (working.current || !active()) return;
    working.current = true;
    setBusy(true);
    let source: StoredItem<CalendarEvent> | undefined;
    try {
      await invitations.current?.confirm();
      if (!active()) return;
      source = invitations.current?.stored ?? confirmed.current;
      if (action === "delete") {
        setScope(undefined);
        await remove(source, initial.start, mode);
        if (active()) close(placeOf(initial, true));
        return;
      }
      const edited = shared ?? assembled();
      setScope(undefined);
      setError("");
      const target: CalendarInfo = calendar ?? (await createFirst());
      if (!active()) return;
      let draft: EmailDraft | undefined;
      let url: string | undefined;
      if (shared) {
        const { GuestEvent } = await import("../state/guest-event").catch(() => {
          throw new Error("Couldn't load invitations. Your changes are still here. Try again.");
        });
        if (!active()) return;
        invitations.current ??= new GuestEvent(session);
        draft = await invitations.current.save({
          source,
          target,
          edited,
          guests,
          hosting,
          mutations,
          replacement,
        });
      } else {
        const plan = planSeriesEdit(
          source.data,
          initial.start,
          { ...edited, inCalendar: `${target.url}#it` },
          mode,
          zone,
        );
        url = await applySeriesPlan({ plan, source, mode, target, mutations, replacement });
      }
      if (!active()) return;
      // A new event never starts in someone else's calendar by itself.
      if (!target.shared) editing?.remember(target.url);
      if (url) {
        editing?.keepGuests(url, guests.emails);
        // One date changed on its own doesn't repeat, whatever the rest of the series does.
        if (guests.emails.length)
          draft = emailDraft(
            mode === "this" ? { ...edited, recurrence: undefined } : edited,
            guests.emails,
            active,
          );
      }
      const invite =
        !item.url && url && !draft
          ? inviteHref(edited, target, session.storageUrl, {
              url,
              back: calendarHref("week", dateKey(edited.start)),
            })
          : undefined;
      const note = inviteNote(edited);
      const finish = () => {
        if (!active()) return;
        setSavedEvent({
          ...savedEventOf(edited, target.url),
          ...(invite ? { invite } : {}),
          ...(note ? { inviteNote: note } : {}),
        });
        close(placeOf(edited));
      };
      if (draft) setEmail({ draft, finish });
      else finish();
    } catch (failure) {
      if (!active()) return;
      let message =
        failure instanceof Error ? failure.message : "Couldn't save this event. Please retry.";
      // applySeriesPlan already tried to remove any replacement; one left means that failed.
      if (replacement.current)
        message = "Couldn't finish saving. Save again to retry cleanup; your draft is still here.";
      if (shared && invitations.current) {
        const { guestProblem } = await import("../state/guest-event");
        if (!active()) return;
        const stored = invitations.current.stored;
        if (stored) {
          confirmed.current = stored;
          setOwn((current) => ({ ...current, uid: stored.data.uid }));
        }
        // An earlier attempt may have saved a different version of this appointment.
        const saved = source && stored !== source && stored?.etag;
        message = (saved ? "The calendar entry was saved. " : "") + guestProblem(failure);
      } else if (failure instanceof Error && "status" in failure && failure.status === 403) {
        message =
          failure instanceof SharedSaveError
            ? `You don't have access. ${failure.message}`
            : "You don't have access to this calendar.";
      } else if (
        source?.url &&
        failure instanceof Error &&
        "status" in failure &&
        failure.status === 412
      ) {
        const { fetch, storageUrl } = accountHolding(session, known, item.url);
        const latest = await calendarIO(fetch, storageUrl)
          .loadEvent(item.url)
          .catch(() => null);
        if (!active()) return;
        message =
          "This event changed elsewhere. Couldn't load the new details. Your draft is still here.";
        if (latest) {
          const next = withSourceCalendar(latest, known);
          const update = reviewChanges(
            source.data,
            next.data,
            own,
            JSON.stringify(ownWhen) !== JSON.stringify(eventWhen(savedTimes)),
          );
          // The form keeps the message and its private link in separate fields.
          if (mailSource && update.fields.includes("description")) update.blocked = true;
          if (update.blocked) {
            message =
              "This event changed elsewhere. Open it again before changing it. Your draft is still here.";
          } else {
            confirmed.current = next;
            setOwn(update.event);
            if (update.takeDates) {
              setSavedTimes(next.data);
              setOwnWhen(eventWhen(next.data));
            }
            message = "This event changed elsewhere. Review the form before saving again.";
          }
          setChanges(update);
        }
      }
      working.current = false;
      if (active()) setError(message);
    } finally {
      if (active()) setBusy(false);
    }
  }
  function request(action: "save" | "delete") {
    if (changes?.blocked) return;
    if (action === "save" && checking) return;
    if (snapshot.error) {
      setError(snapshot.error);
      return;
    }
    try {
      if (action === "save") {
        const edited = assembled();
        // The connection can disappear between drawing the form and pressing Save. Give the
        // person the same notice about keeping a local copy that the offline form shows.
        if (calendar?.shared && !offline && !navigator.onLine)
          throw new SharedSaveError(calendar, undefined, true);
        if (query.trim()) throw new Error("Add the guest or clear the Guests field before saving.");
        if (inviting && guestNote && !onlyEmail) throw new Error(guestNote);
        if (
          !guestNote &&
          (inviting || (hosting && !sameEntry(withoutEmail(edited), withoutEmail(initial))))
        ) {
          setError("");
          setReview(edited);
          return;
        }
      }
    } catch (failure) {
      setError((failure as Error).message);
      const wrong = failure instanceof EndError;
      setEndWrong(wrong);
      if (wrong) endDate.current?.focus();
      return;
    }
    if (item.data.recurrence) setScope(action);
    else if (action === "delete" && holder) setAsking(true);
    else void persist(action, "all");
  }
  if (email) return <EmailInvitation {...email} />;
  const problem = (error || snapshot.error) && (
    <p role="alert" id={ERROR_ID}>
      {error || snapshot.error}
    </p>
  );
  const buttons = (
    <>
      <Button
        type="submit"
        form={FORM_ID}
        disabled={busy || checking || changes?.blocked}
        onMouseDown={keepKeyboard}
      >
        Save
      </Button>
      <Button type="button" variant="outline" onClick={cancel}>
        Cancel
      </Button>
    </>
  );
  const deletion = item.url && (
    <Button
      type="button"
      variant="destructive"
      disabled={busy || changes?.blocked}
      onClick={() => request("delete")}
    >
      Delete
    </Button>
  );
  const mailLink = mailSource && emailSource(data.description);
  const fromEmail = withoutEmail(data) !== data;
  const description = (
    <div className="cal-field">
      <label htmlFor="cal-event-description">Description</label>
      <Textarea
        dir="auto"
        id="cal-event-description"
        value={data.description ?? ""}
        onChange={(e) => setOwn({ ...own, description: e.target.value })}
      />
    </div>
  );
  const form = (
    <div className="cal-form">
      <form
        id={FORM_ID}
        inert={busy}
        onSubmit={(e) => {
          e.preventDefault();
          request("save");
        }}
      >
        {changes && (
          <div className="cal-latest" ref={changedDetails} tabIndex={-1}>
            <LatestDetails changes={changes} />
            {!changes.blocked ? (
              <p>
                We kept your edits and filled in the rest from the latest version. Save uses the
                details in the form.
              </p>
            ) : (
              editing &&
              !query &&
              !inviting &&
              !host && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    try {
                      const current = assembled();
                      const copy = {
                        ...current,
                        // Let the calendar field choose a visible personal calendar.
                        inCalendar: "",
                        recurrence: undefined,
                        uid: undefined,
                        retainFrom: undefined,
                      };
                      editing.startDraft(copy);
                      router.push(newEventHref(copy, calendarHref("week", dateKey(copy.start))));
                    } catch (error) {
                      setError((error as Error).message);
                    }
                  }}
                >
                  Copy this date to a new event
                </Button>
              )
            )}
          </div>
        )}
        <label className="cal-field" htmlFor="cal-event-title">
          Title
          <Input
            dir="auto"
            ref={titleInput}
            id="cal-event-title"
            required
            aria-label="Title"
            value={own.name}
            onChange={(e) => {
              setOwn({ ...own, name: e.target.value });
              // A title begun again is read again.
              if (!e.target.value.trim()) keptTitle.current = false;
              setReadsTitle(!datedByHand.current && !keptTitle.current);
            }}
          />
        </label>
        {read && (
          <div className="cal-title-read">
            <p role="status">
              {[
                `“${read.name}”`,
                eventDateRange(read),
                read.location && !own.location && `at ${read.location}`,
                read.recurrence && !own.recurrence && recurrenceSummary(read.recurrence),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                keptTitle.current = true;
                setReadsTitle(false);
                titleInput.current?.focus();
              }}
            >
              Keep as title
            </Button>
          </div>
        )}
        <WhenFields
          when={when}
          onChange={(next) => {
            setWhen(next);
            if (endWrong) setError("");
            setEndWrong(false);
          }}
          endDate={endDate}
          endWrong={endWrong}
        />
        <CalendarSelect
          value={data.inCalendar ?? ""}
          onChange={chooseCalendar}
          onAutoSelect={(inCalendar) => {
            autoCalendar.current = inCalendar;
            // What was said while there was no calendar to save in is over.
            setError("");
            setOwn({ ...own, inCalendar });
          }}
        />
        <label className="cal-field" htmlFor="cal-event-location">
          Location
          <Input
            dir="auto"
            id="cal-event-location"
            value={data.location ?? ""}
            onChange={(e) => setData({ ...data, location: e.target.value })}
          />
        </label>
        {lostMail && (
          <p className="cal-muted" role="status">
            The email isn't here any more. To use its details, open it in Mail and choose Create
            event again.
          </p>
        )}
        {mailSource ? (
          <div className="cal-field">
            <p id="cal-email-text-hint" className="cal-muted">
              Anyone who can see your calendar can read this text and see the link.{" "}
              {fromEmail && "Guests don't get them. "}
              {!item.url && message.endsWith("…") && "Only the start of the email is here."}
            </p>
            <label htmlFor="cal-email">Email text</label>
            <Textarea
              id="cal-email"
              dir="auto"
              value={message}
              aria-describedby="cal-email-text-hint"
              onChange={(e) => setMessage(e.target.value)}
            />
            {mailLink && (
              <a href={mailLink.link} target="_blank" rel="noopener noreferrer">
                Open the email
              </a>
            )}
            <details>
              <summary>Edit email link</summary>
              {description}
            </details>
          </div>
        ) : (
          description
        )}
        {suggested.omitted && (
          <p className="cal-muted" role="status">
            Some people couldn't be added. Check the guest list before saving.
          </p>
        )}
        {canInvite && (
          <EventGuests
            session={session}
            guests={guests}
            setGuests={setGuests}
            query={query}
            setQuery={setQuery}
            host={host}
            hosting={hosting}
            focusGuests={focusGuests}
            message={guestNote}
            byEmail={byEmail}
            fromEmail={fromEmail}
          />
        )}
        <details
          className="cal-options"
          open={options}
          onToggle={(event) => setOptions(event.currentTarget.open)}
        >
          <summary>
            <span className="cal-options-title">
              {allDay ? "Repeat and reminders" : "Time zone, repeat and reminders"}
            </span>
            <span className="cal-options-summary">
              {optionsSummary(
                allDay ? { reminders: data.reminders } : data,
                data.recurrence ? recurrenceSummary(data.recurrence) : "Does not repeat",
                (reminder) => {
                  try {
                    return reminderSummary(reminder);
                  } catch {
                    return "set";
                  }
                },
              )}
            </span>
          </summary>
          <div className="cal-options-body">
            {!allDay && (
              <EventTimeZoneField
                event={data}
                start={start}
                end={end}
                onChange={(timeZone) => setData({ ...data, timeZone })}
              />
            )}
            <RecurrenceEditor
              locale={dateLocale() ?? navigator.language}
              value={rule}
              startDate={fieldDay(start ?? zoneFieldDate(initial.start, data.timeZone))}
              onChange={(value) => {
                try {
                  setData({ ...data, recurrence: modelRule(value, data) });
                  setRuleError("");
                } catch (failure) {
                  setData(data);
                  setRuleError((failure as Error).message);
                }
                setOwnRule(value);
              }}
            />
            <ReminderFields
              reminders={data.reminders ?? []}
              onChange={(reminders) => setData({ ...data, reminders })}
            />
          </div>
        </details>
        {ruleError && <p role="alert">{ruleError}</p>}
      </form>
    </div>
  );
  return (
    <>
      {large ? (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) cancel();
          }}
        >
          <SheetContent
            className="cal-editor"
            showCloseButton={false}
            onOpenAutoFocus={(event) => {
              if (focusGuests) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              // The calendar takes focus as it comes back (CalendarScreen).
              if (leaving.current) event.preventDefault();
            }}
          >
            <SheetTitle>{item.url ? "Edit event" : "New event"}</SheetTitle>
            <SheetDescription className="sr-only">
              Title, dates, calendar, place, description, guests, repeat and reminders.
            </SheetDescription>
            {form}
            <div className="cal-editor-end">
              {problem}
              <div className="cal-actions">
                {buttons}
                {deletion}
              </div>
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        <section className="cal-editor-page" aria-label={item.url ? "Edit event" : "New event"}>
          {/* At the top, where the keyboard of a phone never covers it. */}
          <header className="cal-editor-bar">
            <div>
              <h1>{item.url ? "Edit event" : "New event"}</h1>
              {buttons}
            </div>
            {problem}
          </header>
          {form}
          {deletion && <div className="cal-actions">{deletion}</div>}
        </section>
      )}
      {review && (
        <ReviewGuests
          event={withoutEmail(review)}
          guests={guests}
          hosting={hosting}
          onCancel={() => setReview(undefined)}
          onPrivate={
            hosting && !inviting && !invitations.current?.stored
              ? () => {
                  setReview(undefined);
                  void persist("save", "all");
                }
              : undefined
          }
          onConfirm={() => {
            setReview(undefined);
            void persist("save", "all", review);
          }}
        />
      )}
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>Your unsaved edits will be discarded.</AlertDialogDescription>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={() => close()}>Discard</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
      <SeriesScopeDialog
        action={scope}
        onChoose={(mode) => {
          if (scope) void persist(scope, mode);
        }}
        onCancel={() => setScope(undefined)}
        note={scope === "delete" && holder ? NO_UNDO : undefined}
      />
      <DeleteSharedEvent
        open={asking}
        name={initial.name}
        calendar={calendarHolding(known, item.url)?.title ?? ""}
        onDelete={() => {
          setAsking(false);
          void persist("delete", "all");
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
