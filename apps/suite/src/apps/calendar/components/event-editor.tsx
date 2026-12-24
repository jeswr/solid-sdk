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
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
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
  type SeriesMode,
  type SeriesReplacement,
  storedEvent,
  withSourceCalendar,
} from "../state/editing";
import { sharedRow } from "../state/selection";
import { sharedProblem } from "../state/shared";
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
import { CreateCalendar, useCalendarNavigation } from "./calendar-app";
import { CalendarScreen } from "./calendar-views";
import { DeleteSharedEvent, NO_UNDO } from "./delete-shared-event";
import { useDeleteEvent } from "./event-actions";
import { ReminderFields } from "./event-reminders";
import { EventTimeZoneField } from "./event-time-zone";
import { SeriesScopeDialog } from "./series-scope-dialog";

interface Quick {
  data: CalendarEvent;
  anchor: HTMLElement;
}
const Editing = createContext<
  | {
      openQuick: (start: CalendarDate, end: CalendarDate, anchor: HTMLElement) => void;
      draft: CalendarEvent | undefined;
      startDraft: (data: CalendarEvent) => void;
      consumeDraft: () => void;
      lastCalendar: string;
      remember: (calendar: string) => void;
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
  const { calendars, prefs, session } = useCalendarState();
  const [quick, setQuick] = useState<Quick>();
  const [draft, setDraft] = useState<CalendarEvent>();
  const [lastCalendar, setLast] = useState("");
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
        openQuick: (start, end, anchor) => {
          const visible =
            calendars.status === "ready"
              ? calendars.calendars.filter((c) => !prefs.hidden.includes(c.url))
              : [];
          const calendar = visible.find((c) => c.url === lastCalendar) ?? visible[0];
          if (!calendar) {
            toast.error("Create or show a calendar first");
            return;
          }
          setQuick({ data: { name: "", start, end, inCalendar: `${calendar.url}#it` }, anchor });
        },
      }}
    >
      {children}
      {quick && (
        <QuickCreate
          key={String(quick.data.start)}
          quick={quick}
          close={() => setQuick(undefined)}
          more={(data) => {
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
  const { prefs, calendars, writable: list } = useCalendarState();
  const own = list.filter(({ shared }) => !shared);
  const others = list.filter(({ shared }) => shared);
  const selected = list.find((c) => `${c.url}#it` === value);
  // Never pick a hidden calendar unasked: what is saved there would be out of sight (#616 F5).
  // Nor someone else's: they and everyone they share it with would see the event.
  const first = own.find((c) => !prefs.hidden.includes(c.url))?.url;
  const choose = onAutoSelect ?? onChange;
  useEffect(() => {
    if (!value && first) choose(`${first}#it`);
  }, [value, first, choose]);
  const placeholder =
    calendars.status === "loading"
      ? "Loading calendars…"
      : calendars.status === "error"
        ? "Calendars could not be loaded"
        : !list.length
          ? "Create a calendar first"
          : !selected
            ? "Choose a calendar"
            : undefined;
  return (
    <div className="cal-field">
      <label>
        <span>{label}</span>
        <span className="cal-calendar-select">
          <span className="cal-swatch" style={{ backgroundColor: selected?.colour }} />
          <select
            aria-label={label}
            value={selected ? value : ""}
            required
            disabled={!list.length}
            onChange={(e) => onChange(e.target.value)}
          >
            {placeholder && <option value="">{placeholder}</option>}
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
      {calendars.status === "ready" && !own.length && <CreateCalendar />}
      {selected && <WhoElse calendar={selected} />}
    </div>
  );
}
/** Says beside the calendar that an event saved there is not the person's alone. */
function WhoElse({ calendar }: { calendar: CalendarInfo }) {
  const audience = useAudience(calendar);
  const text = calendar.shared
    ? `${calendar.shared.owner ?? calendar.shared.host} keeps this calendar. Everyone who can open it sees the event.`
    : audience && audienceText(audience);
  return text ? (
    <p className="cal-who-else">
      <Users size={14} aria-hidden="true" />
      <span>{text}</span>
    </p>
  ) : null;
}
function QuickCreate({
  quick,
  close,
  more,
}: {
  quick: Quick;
  close: () => void;
  more: (data: CalendarEvent) => void;
}) {
  const [title, setTitle] = useState("");
  const [calendar, setCalendar] = useState(quick.data.inCalendar ?? "");
  const [parsed, setParsed] = useState<CalendarEvent>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { writable, session } = useCalendarState();
  const [defaultReminder] = useDefaultReminder(session.webId);
  const editing = useCalendarEditing();
  const mutations = useEventMutations();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const anchor = useRef(quick.anchor);
  const parse = () => {
    const data = quickDraft(
      title,
      { ...quick.data, inCalendar: calendar },
      new Date(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    validateEvent(data);
    setParsed(data);
    return data;
  };
  const rect = quick.anchor.getBoundingClientRect();
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        className="cal-quick cal-form"
        aria-label="New event"
        role="dialog"
        style={{ maxHeight: `calc(100dvh - ${Math.min(rect.top, 20) + 24}px)` }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          quick.anchor.focus();
        }}
      >
        <h2>New event</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            try {
              const data = parse();
              const target = writable.find((c) => `${c.url}#it` === calendar);
              if (!target) throw new Error("Choose a calendar");
              const url = new URL(`${crypto.randomUUID()}.ttl`, target.container).href;
              const uid = crypto.randomUUID();
              if (target.shared) {
                // Not kept on this device, so what was typed stays here until it is saved.
                setSaving(true);
                mutations.create(url, { ...data, uid }).then(close, (failure: Error) => {
                  setSaving(false);
                  setError(failure.message);
                });
                return;
              }
              editing?.remember(target.url);
              void mutations
                .create(url, { ...withDefaultReminder(data, defaultReminder), uid })
                .catch(() => {});
              close();
            } catch {
              setError("Check the title and date phrase before saving.");
            }
          }}
        >
          <label className="cal-field" htmlFor="cal-quick-title">
            Title
            <Input
              id="cal-quick-title"
              required
              aria-label="Title"
              placeholder="Lunch with Bob tomorrow 1pm"
              autoComplete="off"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setParsed(undefined);
              }}
              onBlur={() => {
                if (title.trim())
                  try {
                    parse();
                    setError("");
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
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="outline"
              type="button"
              disabled={saving}
              onClick={() => {
                try {
                  const data = title.trim() ? parse() : { ...quick.data, inCalendar: calendar };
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
/** Start and end as the browser's own date and time pickers; the end follows the start. */
function WhenFields({ when, onChange }: { when: When; onChange: (when: When) => void }) {
  const field = (
    label: string,
    type: "date" | "time",
    value: string,
    change: (value: string) => void,
  ) => (
    <Input
      type={type}
      aria-label={label}
      required
      value={value}
      {...(type === "date" ? { min: "0001-01-01", max: "9999-12-31" } : {})}
      onChange={(event) => change(event.target.value)}
    />
  );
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
        {field("End date", "date", when.endDay, (endDay) => onChange({ ...when, endDay }))}
        {!when.allDay &&
          field("End time", "time", when.endTime, (endTime) => onChange({ ...when, endTime }))}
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
export function CalendarEditorRoute({ eventRef }: { eventRef: string }) {
  const { session, calendars, known, shared, writes, prefs } = useCalendarState();
  const elsewhere = sharedRow(shared.rows, eventRef);
  // Someone else's calendar opens in its own time, after the person's.
  const opening = Boolean(elsewhere && !elsewhere.calendar && elsewhere.error === undefined);
  const [defaultReminder] = useDefaultReminder(session.webId);
  const editing = useCalendarEditing();
  const { view: backgroundView } = useCalendarNavigation();
  const params = useSearchParams();
  const [loaded, setLoaded] = useState<StoredItem<CalendarEvent>>();
  const [error, setError] = useState("");
  const occurrence = params.get("occurrence");
  const start = params.get("start");
  const end = params.get("end");
  const cal = params.get("cal");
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
        const data = editing?.draft ?? {
          name: "",
          start: begin,
          end: end
            ? convert(end)
            : typeof begin === "string"
              ? addDays(begin, 1)
              : new Date(+begin + 3600000),
          inCalendar: cal ?? (first ? `${first.url}#it` : ""),
        };
        asDate(data.start);
        if (data.end !== undefined) asDate(data.end);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey(data.start)))
          throw new Error("Invalid event dates");
        setLoaded({ url: "", etag: null, data: withDefaultReminder(data, defaultReminder) });
        editing?.consumeDraft();
      } else {
        if (elsewhere && (!elsewhere.calendar || isReadOnly(elsewhere.calendar))) {
          setError(
            elsewhere.calendar
              ? `You can view ${elsewhere.title}, not change it.`
              : `Couldn't open ${elsewhere.title}. ${sharedProblem(elsewhere.error)}.`,
          );
          return;
        }
        const url = decodeEventRef(eventRef, session.storageUrl, known);
        const prepare = (item: StoredItem<CalendarEvent>) => withSourceCalendar(item, known);
        const local = localEventItem(url, writes);
        if (local) setLoaded(prepare(local));
        else
          void storedEvent(accountHolding(session, known, url), url).then(
            (item) => {
              if (!live) return;
              if (item) setLoaded(prepare(item));
              else setError("This event is no longer here.");
            },
            () => live && setError("Couldn't load this event. Return to the calendar and retry."),
          );
      }
    } catch {
      setError("This event reference or its dates are invalid.");
    }
    return () => {
      live = false;
    };
  }, [eventRef, session, calendars.status, opening, start, end, cal, date]);
  return (
    <>
      <div className="cal-editor-background">
        <CalendarScreen view={backgroundView} />
      </div>
      {error ? (
        <div role="alert">{error}</div>
      ) : loaded ? (
        <EventEditor key={`${eventRef}:${loaded.etag}`} item={loaded} occurrence={occurrence} />
      ) : (
        <LoadingSkeleton label="Loading event" />
      )}
    </>
  );
}
function EventEditor({
  item,
  occurrence,
}: {
  item: StoredItem<CalendarEvent>;
  occurrence: string | null;
}) {
  const { calendars, known, writable, closeEvent, session } = useCalendarState();
  const confirmed = useRef(item);
  const replacement = useRef<SeriesReplacement["current"]>(undefined);
  const editing = useCalendarEditing();
  const router = useRouter();
  const params = useSearchParams();
  const large = useLarge();
  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    titleInput.current?.focus();
  }, []);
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
  const initial = snapshot.data;
  const [data, setData] = useState(initial);
  // Fields show and accept wall-clock time in the event's own zone (state/time-zone.ts).
  const initialWhen = () =>
    readWhen(
      zoneFieldDate(initial.start, initial.timeZone),
      zoneFieldDate(initial.end, initial.timeZone),
    );
  const [when, setWhen] = useState(initialWhen);
  const { allDay } = when;
  const { start, end } = whenFields(when);
  const [rule, setRule] = useState(uiRule(initial));
  const [options, setOptions] = useState(false);
  const [ruleError, setRuleError] = useState("");
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [scope, setScope] = useState<"save" | "delete">();
  const [busy, setBusy] = useState(false);
  const mutations = useEventMutations();
  const remove = useDeleteEvent();
  const originalSignature = useRef(
    JSON.stringify({ data: initial, when: initialWhen(), rule: uiRule(initial) }),
  );
  // A calendar the field picked by itself is not an edit (#616 F5).
  const autoCalendar = useRef<string | undefined>(undefined);
  const dirty =
    JSON.stringify({
      data:
        data.inCalendar && data.inCalendar === autoCalendar.current
          ? { ...data, inCalendar: initial.inCalendar }
          : data,
      when,
      rule,
    }) !== originalSignature.current;
  useEffect(() => (dirty && !busy ? warnBeforeLeaving() : undefined), [dirty, busy]);
  const close = () => {
    closeEvent();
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
  /** The person whose calendar an existing event is in, when it isn't theirs. */
  const holder = item.url ? calendarHolding(known, item.url)?.shared : undefined;
  const [asking, setAsking] = useState(false);
  const chooseCalendar = (inCalendar: string) => {
    const reminders = (into: string) =>
      writable.find((c) => `${c.url}#it` === into)?.shared ? undefined : initial.reminders;
    setData((current) => {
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
      unchanged && data.timeZone === initial.timeZone
        ? stored
        : editedInstant(field, data.timeZone, stored, initial.timeZone);
    const first = initialWhen();
    const same = (...keys: (keyof When)[]) => keys.every((key) => when[key] === first[key]);
    const begin = read(start, initial.start, same("allDay", "startDay", "startTime"));
    const finish = read(
      end,
      initial.end,
      initial.end !== undefined && same("allDay", "endDay", "endTime"),
    );
    if (!begin || !finish)
      throw new Error(allDay ? "Enter a start and end date." : "Enter a start and end time.");
    if (+new Date(finish) <= +new Date(begin))
      throw new Error(
        allDay ? "The last day can't be before the first." : "End must be after start.",
      );
    if (ruleError) throw new Error(ruleError);
    const result = {
      ...data,
      name: data.name.trim(),
      start: begin,
      end: finish,
      recurrence: editorRecurrence(data.recurrence, begin, data.timeZone ?? localZone()),
    };
    // Before validation, which would report the missing calendar as a malformed address.
    if (!calendar)
      throw new Error(
        calendars.status === "ready" && !calendars.calendars.length
          ? "Create a calendar to keep this event in, then save."
          : "Choose a calendar.",
      );
    validateEvent(result);
    return result;
  }
  async function persist(action: "save" | "delete", mode: SeriesMode) {
    if (busy) return;
    try {
      const source = confirmed.current;
      if (action === "delete") {
        setBusy(true);
        setScope(undefined);
        await remove(source, initial.start, mode);
        close();
        return;
      }
      const edited = assembled();
      const plan = planSeriesEdit(source.data, initial.start, edited, mode, zone);
      setBusy(true);
      setScope(undefined);
      setError("");
      const target = calendar as CalendarInfo;
      await applySeriesPlan({ plan, source, mode, target, mutations, replacement });
      // A new event never starts in someone else's calendar by itself.
      if (!target.shared) editing?.remember(target.url);
      close();
    } catch (failure) {
      let message =
        failure instanceof Error ? failure.message : "Couldn't save this event. Please retry.";
      // applySeriesPlan already tried to remove any replacement; one left means that failed.
      if (replacement.current)
        message = "Couldn't finish saving. Save again to retry cleanup; your draft is still here.";
      if (failure instanceof Error && "status" in failure && failure.status === 412) {
        const { fetch, storageUrl } = accountHolding(session, known, item.url);
        const latest = await calendarIO(fetch, storageUrl)
          .loadEvent(item.url)
          .catch(() => null);
        if (latest) confirmed.current = latest;
        message = "This event changed elsewhere. Review your draft and save again.";
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  }
  function request(action: "save" | "delete") {
    if (snapshot.error) {
      setError(snapshot.error);
      return;
    }
    try {
      if (action === "save") assembled();
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    if (item.data.recurrence) setScope(action);
    else if (action === "delete" && holder) setAsking(true);
    else void persist(action, "all");
  }
  const form = (
    <div className="cal-form">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          request("save");
        }}
      >
        <label className="cal-field" htmlFor="cal-event-title">
          Title
          <Input
            ref={titleInput}
            id="cal-event-title"
            required
            aria-label="Title"
            value={data.name}
            onChange={(e) => setData({ ...data, name: e.target.value })}
          />
        </label>
        <WhenFields when={when} onChange={setWhen} />
        <CalendarSelect
          value={data.inCalendar ?? ""}
          onChange={chooseCalendar}
          onAutoSelect={(inCalendar) => {
            autoCalendar.current = inCalendar;
            setData({ ...data, inCalendar });
          }}
        />
        <label className="cal-field" htmlFor="cal-event-location">
          Location
          <Input
            id="cal-event-location"
            value={data.location ?? ""}
            onChange={(e) => setData({ ...data, location: e.target.value })}
          />
        </label>
        <label className="cal-field" htmlFor="cal-event-description">
          Description
          <Textarea
            id="cal-event-description"
            value={data.description ?? ""}
            onChange={(e) => setData({ ...data, description: e.target.value })}
          />
        </label>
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
                setRule(value);
                try {
                  setData({ ...data, recurrence: modelRule(value, data) });
                  setRuleError("");
                } catch (failure) {
                  setRuleError((failure as Error).message);
                }
              }}
            />
            <ReminderFields
              reminders={data.reminders ?? []}
              onChange={(reminders) => setData({ ...data, reminders })}
            />
          </div>
        </details>
        {ruleError && <p role="alert">{ruleError}</p>}
        {(error || snapshot.error) && <p role="alert">{error || snapshot.error}</p>}
        <div className="cal-actions">
          <Button type="submit" disabled={busy}>
            Save
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          {item.url && (
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => request("delete")}
            >
              Delete
            </Button>
          )}
        </div>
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
          <SheetContent className="cal-editor" showCloseButton={false}>
            <SheetTitle>{item.url ? "Edit event" : "New event"}</SheetTitle>
            <SheetDescription className="sr-only">
              Title, dates, calendar, place, description, repeat and reminders.
            </SheetDescription>
            {form}
          </SheetContent>
        </Sheet>
      ) : (
        <section className="cal-editor-page" aria-label={item.url ? "Edit event" : "New event"}>
          <h1>{item.url ? "Edit event" : "New event"}</h1>
          {form}
        </section>
      )}
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>Your unsaved edits will be discarded.</AlertDialogDescription>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={close}>Discard</AlertDialogAction>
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
