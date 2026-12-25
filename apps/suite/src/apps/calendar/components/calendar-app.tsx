// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  Calendar,
  Checkbox,
  IconButton,
  Input,
  LoadingSkeleton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Toaster,
  ToggleGroup,
  ToggleGroupItem,
  toast,
  useDirection,
} from "@jeswr/suite-ui";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Printer,
  Settings,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CreateButton } from "@/components/create-button";
import { PodSessionProvider } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { characterShortcutsEnabled } from "@/shell/lib/shortcut-settings";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import {
  CalendarProvider,
  useAudience,
  useCalendarState,
  useCalendars,
} from "../state/calendar-context";
import { hostedAddress, hostedSelection } from "../state/hosted-events";
import {
  isSelected,
  loadSelection,
  SELECTION_PARAMS,
  selectionHref,
  sharedRow,
} from "../state/selection";
import { audienceText } from "../state/sharing";
import { localZone } from "../state/time-zone";
import {
  type CalendarInfo,
  type CalendarView,
  calendarHref,
  dateKey,
  isView,
  localDate,
  parseDate,
  rangeTitle,
  stepDate,
  VIEWS,
  viewForKey,
} from "../state/view";
import { CalendarReminders, DesktopRemindersButton } from "./calendar-reminders";
import { CalendarDropArea, CalendarMenu, CalendarTransferProvider } from "./calendar-transfer";
import { EventDetails } from "./event-details";
import { CalendarEditingProvider } from "./event-editor";
import { HostedCalendarMenu } from "./hosted-events";
import { CalendarDialog } from "./manage-calendar";
import { SharedCalendars, SharedCalendarsConsent } from "./shared-calendars";
import { CalendarShortcutHelp } from "./shortcut-help";
import { ShowTasksSetting } from "./task-chips";

export function useCalendarNavigation() {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const { prefs, setPrefs } = useCalendarState();
  const segment = pathname.split("/")[2] ?? "week";
  const returnTo = params.get("return");
  // The editor route keeps the view it was opened from (in `return`) behind the sheet.
  const returnView = returnTo?.match(/^\/calendar\/([a-z]+)/)?.[1] ?? "";
  const view = isView(segment) ? segment : isView(returnView) ? returnView : prefs.view;
  const date = parseDate(params.get("d") ?? returnTo?.match(/[?&]d=(\d{4}-\d{2}-\d{2})/)?.[1]);
  // An open event stays open while the view moves behind it.
  const open = SELECTION_PARAMS.map((name) => [name, params.get(name)] as const)
    .filter((entry): entry is [(typeof SELECTION_PARAMS)[number], string] => Boolean(entry[1]))
    .map(([name, value]) => `&${name}=${encodeURIComponent(value)}`)
    .join("");
  const navigate = useCallback(
    (nextDate: string, nextView: CalendarView = view) => {
      const href = calendarHref(nextView, nextDate) + open;
      if (nextView === view) router.replace(href);
      else router.push(href);
      setPrefs((current) => ({ ...current, view: nextView }));
    },
    [router, view, setPrefs, open],
  );
  return { date, view, navigate, weekStart: prefs.weekStart };
}
/** Any day, typed: the small month only steps from one month to the next. */
function JumpToDate({ date, jump }: { date: string; jump: (day: string) => void }) {
  const [value, setValue] = useState(date);
  const valid = /^[12]\d{3}-\d{2}-\d{2}$/.test(value);
  return (
    <form
      className="cal-jump"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) jump(value);
      }}
    >
      <Input
        type="date"
        aria-label="Go to date"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" size="sm" variant="outline" disabled={!valid}>
        Go
      </Button>
    </form>
  );
}
function CreateCalendar() {
  const { create } = useCalendarState();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton variant="ghost" label="Create calendar" onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden="true" />
      </IconButton>
      {open && <CalendarDialog save={create} onClose={() => setOpen(false)} />}
    </>
  );
}
/** A calendar's name and colour, with the box that shows or hides its events. */
function CalendarChoice({ calendar }: { calendar: CalendarInfo }) {
  const { prefs, setPrefs } = useCalendarState();
  return (
    <label className="cal-calendar-choice" htmlFor={`cal-${calendar.url}`}>
      <Checkbox
        id={`cal-${calendar.url}`}
        checked={!prefs.hidden.includes(calendar.url)}
        onCheckedChange={(checked) =>
          setPrefs((current) => ({
            ...current,
            hidden: checked
              ? current.hidden.filter((id) => id !== calendar.url)
              : [...current.hidden, calendar.url],
          }))
        }
        aria-label={`Show ${calendar.title} calendar`}
      />
      <span className="cal-swatch" style={{ backgroundColor: calendar.colour }} />
      <span dir="auto">{calendar.title}</span>
    </label>
  );
}
/** Marks one of the person's own calendars that others can see. */
function SharedMark({ calendar }: { calendar: CalendarInfo }) {
  const audience = useAudience(calendar);
  const text = audience && audienceText(audience);
  if (!text) return null;
  return (
    <span className="cal-shared-mark" title={text}>
      <Users size={14} aria-hidden="true" />
      <span className="sr-only">{text}</span>
    </span>
  );
}
function Sidebar({ onCreate }: { onCreate: () => void }) {
  const { date, view, navigate, weekStart } = useCalendarNavigation();
  const calendars = useCalendars();
  const { hosted } = useCalendarState();
  return (
    <div className="cal-sidebar">
      <CreateButton label="New event" place="sidebar" onClick={onCreate} shortcut="C" />
      <Calendar
        mode="single"
        selected={localDate(date)}
        month={localDate(date)}
        onMonthChange={(d) => navigate(dateKey(d), view)}
        onSelect={(d) => d && navigate(dateKey(d), view)}
        weekStartsOn={weekStart as 0 | 1 | 2 | 3 | 4 | 5 | 6}
      />
      <div className="cal-sidebar-heading">
        <h3>My calendars</h3>
        <CreateCalendar />
      </div>
      {calendars.status === "ready" &&
        calendars.calendars.map((calendar) => (
          <div className="cal-calendar-row" key={calendar.url}>
            <CalendarChoice calendar={calendar} />
            <SharedMark calendar={calendar} />
            <CalendarMenu calendar={calendar} />
          </div>
        ))}
      {hosted.calendar && (
        <div className="cal-calendar-row">
          <CalendarChoice calendar={hosted.calendar} />
          <HostedCalendarMenu calendar={hosted.calendar} />
        </div>
      )}
      <ShowTasksSetting />
      {calendars.status === "ready" && calendars.imported.length > 0 && (
        <>
          <h3>Imported from Google</h3>
          {calendars.imported.map((calendar) => (
            <div className="cal-calendar-row" key={calendar.url}>
              <CalendarChoice calendar={calendar} />
            </div>
          ))}
        </>
      )}
      <SharedCalendars />
      <Link className="cal-settings-link" href="/calendar/settings">
        <Settings size={16} aria-hidden="true" />
        Calendar settings
      </Link>
      <Link className="cal-settings-link" href="/calendar/trash">
        <Trash2 size={16} aria-hidden="true" />
        Trash
      </Link>
      <footer>
        <DesktopRemindersButton />
      </footer>
    </div>
  );
}
const PHONE = "(max-width: 639px)";
function usePhone() {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(PHONE);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}
/** Open the event the address names: a shared link, a reload, or Back and Forward. */
function useSelectionFromAddress(page: string) {
  const params = useSearchParams();
  const ref = params.get("event");
  const at = params.get("at");
  const { session, calendars, known, shared, hosted, selected, showEvent } = useCalendarState();
  const latest = useRef(selected);
  latest.current = selected;
  const list = calendars.status === "ready" ? [...known, ...calendars.imported] : undefined;
  // An event in someone else's calendar waits for that calendar to open; their pod decides.
  const elsewhere = ref ? sharedRow(shared.rows, ref) : undefined;
  const hosting = ref ? hostedAddress(ref, session.storageUrl) : undefined;
  const ready = Boolean(
    list && (!elsewhere || elsewhere.calendar) && (!hosting || hosted.status !== "loading"),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the address decides; a selection made on the page has already written it
  useEffect(() => {
    if (!ref) {
      if (latest.current) showEvent(undefined);
      return;
    }
    if (!list || !ready || isSelected(latest.current, ref, at)) return;
    // On the page of a calendar that isn't on the list yet, there is nothing to open it from.
    if (page === "/calendar/shared" && !elsewhere) {
      window.history.replaceState(null, "", selectionHref(window.location.href, undefined));
      return;
    }
    let live = true;
    const found = hosting
      ? hostedSelection(hosted, hosting)
      : loadSelection(session, list, ref, at, localZone());
    void found.then(
      (occurrence) => {
        if (!live) return;
        showEvent(occurrence);
        if (!occurrence) {
          window.history.replaceState(null, "", selectionHref(window.location.href, undefined));
          toast.error("That event is no longer in your calendar.");
        }
      },
      // The address stays as it is, so a reload tries again.
      () => live && toast.error("Couldn't open that event. Check your connection and reload."),
    );
    return () => {
      live = false;
    };
  }, [session, ref, at, ready]);
}
function CalendarChrome({ children }: { children: ReactNode }) {
  const { date, view, navigate, weekStart } = useCalendarNavigation();
  const { selected, closeEvent, eventTrigger, syncStatus, offlineCopy } = useCalendarState();
  const pathname = usePathname();
  const page = pathname.replace(/\/+$/, "");
  const search = page === "/calendar/search";
  const settings = page === "/calendar/settings";
  const sharedPage = page === "/calendar/shared";
  const trash = page === "/calendar/trash";
  const bare = search || settings || sharedPage || trash;
  const [picker, setPicker] = useState(false);
  const dir = useDirection();
  const router = useRouter();
  const phone = usePhone();
  const editor = page.startsWith("/calendar/e/");
  useSelectionFromAddress(page);
  const create = useCallback(
    () =>
      router.push(
        `/calendar/e/new?${new URLSearchParams({ d: date, return: calendarHref(view, date) })}`,
      ),
    [router, view, date],
  );
  useEffect(() => {
    // Asked before the question itself hears the key and goes. A quick Escape comes before the
    // question has the keyboard, so where the key was pressed doesn't tell.
    let covered = false;
    const onAnyKey = () => {
      covered = Boolean(
        document.querySelector(":is([role=alertdialog], [role=menu]):not([data-state=closed])"),
      );
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === "Escape" && selected) {
        // A menu or question on top of the event closes alone. `defaultPrevented` can't tell: the
        // tooltip of the focused Close button sets it too.
        const layer = target.closest?.("[role=alertdialog], [role=dialog], [role=menu]");
        if (covered) return;
        if (!layer || layer.querySelector(".cal-details")) closeEvent();
        return;
      }
      if (
        event.defaultPrevented ||
        editor ||
        !characterShortcutsEnabled() ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isShortcutLayerTarget(target)
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "c") create();
      else if (key === "t") navigate(dateKey(new Date()));
      else if (key === "j" || key === "n") navigate(stepDate(view, date, 1));
      else if (key === "k" || key === "p") navigate(stepDate(view, date, -1));
      else if (["m", "w", "d", "a"].includes(key))
        navigate(
          date,
          ({ m: "month", w: "week", d: "day", a: "agenda" } as const)[key as "m" | "w" | "d" | "a"],
        );
      else return;
      event.preventDefault();
    };
    addEventListener("keydown", onAnyKey, true);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onAnyKey, true);
      removeEventListener("keydown", onKey);
    };
  }, [date, view, navigate, selected, closeEvent, create, editor]);
  const status = (
    <p className="cal-sync-status" role="status" aria-live="polite">
      {syncStatus}
    </p>
  );
  return (
    <AppFrame
      app="calendar"
      flush
      sidebar={<Sidebar onCreate={create} />}
      search={{
        placeholder: "Search in Calendar",
        scopeLabel: "in Calendar",
        action: "/calendar/search",
      }}
      details={selected ? <EventDetails key={selected.id} /> : undefined}
      onDetailsClose={closeEvent}
      detailsReturnFocus={eventTrigger}
    >
      <CalendarShortcutHelp />
      {search && <h1 className="cal-page-title">Search events</h1>}
      {!bare && (
        <div
          className="cal-toolbar"
          role="toolbar"
          aria-label="Calendar navigation"
          data-editor={editor || undefined}
        >
          <div className="cal-toolbar-dates">
            <Button variant="outline" size="sm" onClick={() => navigate(dateKey(new Date()))}>
              Today
            </Button>
            <IconButton
              variant="ghost"
              label={`Previous ${view === "agenda" ? "30 days" : view}`}
              onClick={() => navigate(stepDate(view, date, -1))}
            >
              <ChevronLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="ghost"
              label={`Next ${view === "agenda" ? "30 days" : view}`}
              onClick={() => navigate(stepDate(view, date, 1))}
            >
              <ChevronRight className="suite-rtl-mirror" size={20} aria-hidden="true" />
            </IconButton>
            <h1 className="cal-range">{rangeTitle(view, date, weekStart, phone)}</h1>
            <Popover open={picker} onOpenChange={setPicker}>
              <PopoverTrigger asChild>
                <IconButton variant="ghost" label="Choose date">
                  <CalendarDays size={20} aria-hidden="true" />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                className="cal-picker"
                aria-label="Choose date"
                role="dialog"
                collisionPadding={8}
                onOpenAutoFocus={(event) => {
                  const day = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
                    '[aria-selected="true"] button',
                  );
                  if (!day) return;
                  event.preventDefault();
                  day.focus();
                }}
              >
                <JumpToDate
                  date={date}
                  jump={(day) => {
                    navigate(day);
                    setPicker(false);
                  }}
                />
                <Calendar
                  mode="single"
                  selected={localDate(date)}
                  defaultMonth={localDate(date)}
                  labels={{ labelNav: () => "Choose a month" }}
                  weekStartsOn={weekStart as 0 | 1 | 2 | 3 | 4 | 5 | 6}
                  onSelect={(day) => {
                    if (day) {
                      navigate(dateKey(day));
                      setPicker(false);
                    }
                  }}
                />
              </PopoverContent>
            </Popover>
            {status}
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            className="cal-view-switch"
            aria-label="Calendar view"
            value={view}
            onValueChange={(value) => {
              if (isView(value)) navigate(date, value);
            }}
            // A radio group selects as focus moves; the toggle group itself only moves focus.
            onKeyDown={(event) => {
              const from = (event.target as HTMLElement).dataset.view;
              const next = from && isView(from) ? viewForKey(from, event, dir) : undefined;
              if (next && next !== view) navigate(date, next);
            }}
          >
            {VIEWS.map((v) => (
              <ToggleGroupItem key={v} value={v} data-view={v}>
                {v.charAt(0).toUpperCase() + v.slice(1)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {!editor && (
            <Button size="sm" className="cal-new suite-in-sidebar" onClick={create}>
              <Plus size={16} aria-hidden="true" />
              New event
            </Button>
          )}
          <IconButton
            variant="ghost"
            className="cal-print"
            label={`Print this ${view === "agenda" ? "agenda" : view}`}
            onClick={() => window.print()}
          >
            <Printer size={20} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      {!bare && (
        // The shell's top bar, which holds the range title, is not printed.
        <p className="cal-print-title" aria-hidden="true">
          {rangeTitle(view, date, weekStart)}
        </p>
      )}
      {bare && status}
      {offlineCopy && (
        <p className="cal-offline-notice" role="status">
          You're offline. These are the events saved on this device; they update when you're back
          online.
        </p>
      )}
      {!editor && !sharedPage && <SharedCalendarsConsent />}
      <CalendarDropArea>{children}</CalendarDropArea>
      {!editor && !settings && !sharedPage && !trash && (
        <CreateButton label="New event" place="phone" onClick={create} />
      )}
    </AppFrame>
  );
}
export function CalendarApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Suspense fallback={<LoadingSkeleton preset="grid" />}>
          <CalendarProvider>
            <CalendarEditingProvider>
              <CalendarTransferProvider>
                <CalendarChrome>{children}</CalendarChrome>
                <CalendarReminders />
              </CalendarTransferProvider>
            </CalendarEditingProvider>
          </CalendarProvider>
        </Suspense>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
