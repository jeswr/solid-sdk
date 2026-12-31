// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropZoneOverlay,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import { createContext, memo, type ReactNode, useContext, useRef, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { useHandedFile } from "@/lib/handed-file";
import { useCalendarState, useEventMutations } from "../state/calendar-context";
import { FIRST_CALENDAR, FIRST_CHOICE } from "../state/first-calendar";
import {
  existingUids,
  exportCalendar,
  importCalendar,
  importDocument,
  importEvents,
} from "../state/transfer";
import { type CalendarInfo, dateKey, localDate } from "../state/view";
import { CalendarSelect, useCalendarEditing } from "./event-editor";
import { CalendarDialog, DeleteCalendar } from "./manage-calendar";
import { ShareCalendar } from "./share-calendar";

const Transfer = createContext<
  | { choose: (calendar: string) => void; read: (files: File[], target?: string) => Promise<void> }
  | undefined
>(undefined);
const startDay = () =>
  new Intl.DateTimeFormat(dateLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const events = (count: number) => `${count} ${count === 1 ? "event" : "events"}`;
// A long preview needn't be drawn again on every progress update.
const Preview = memo(function Preview({ parsed }: { parsed: ReturnType<typeof importCalendar> }) {
  const [limit, setLimit] = useState(100);
  const day = startDay();
  return (
    <>
      <p>
        {events(parsed.events.length)}
        {parsed.skipped > 0 && ` · ${parsed.skipped} left out`}
      </p>
      {!!parsed.events.length && (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls must take focus to be scrolled by keyboard
        <ul className="cal-import-list" aria-label="Events to import" tabIndex={0}>
          {parsed.events.slice(0, limit).map((event) => (
            <li key={event.uid}>
              <span dir="auto">{event.name}</span>
              <span className="cal-muted">{day.format(localDate(dateKey(event.start)))}</span>
            </li>
          ))}
        </ul>
      )}
      {parsed.events.length > limit && (
        <Button type="button" variant="outline" onClick={() => setLimit(limit + 100)}>
          Show more events ({limit} of {parsed.events.length})
        </Button>
      )}
      {!!parsed.warnings.length && (
        <ul aria-label="Import warnings">
          {parsed.warnings.map((w, i) => (
            <li key={String(i)}>
              {w === "Invalid IANA time zone" ? (
                <details>
                  <summary>The time zone wasn't recognised.</summary>
                  {w}
                </details>
              ) : (
                w
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
});
export function CalendarTransferProvider({ children }: { children: ReactNode }) {
  const { calendars, prefs, writable, createFirst, track, writes, importBatch } =
    useCalendarState();
  const editing = useCalendarEditing();
  const picker = useRef<HTMLInputElement>(null);
  const [calendar, setCalendar] = useState("");
  const [parsed, setParsed] = useState<ReturnType<typeof importCalendar>>();
  const [progress, setProgress] = useState<number>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof importEvents>>>();
  const [error, setError] = useState("");
  const mutations = useEventMutations();
  const defaultCalendar = () => {
    const visible =
      calendars.status === "ready"
        ? calendars.calendars.filter((c) => !prefs.hidden.includes(c.url))
        : [];
    return visible.find((c) => c.url === editing?.lastCalendar) ?? visible[0];
  };
  async function read(files: File[], target?: string) {
    setError("");
    setResult(undefined);
    setProgress(undefined);
    try {
      if (!files.length || files.some((f) => !/\.ics$/i.test(f.name) || f.size > 5 * 1024 * 1024))
        throw new Error("Choose .ics files up to 5 MB each.");
      const contents = await Promise.all(
        files.map(async (f) => ({ name: f.name, text: await f.text() })),
      );
      setParsed(importCalendar(contents, Intl.DateTimeFormat().resolvedOptions().timeZone));
      setCalendar(
        target
          ? `${target.replace(/#it$/, "")}#it`
          : defaultCalendar()
            ? `${defaultCalendar()?.url}#it`
            : "",
      );
    } catch (failure) {
      toast.error((failure as Error).message);
    }
  }
  useHandedFile("calendar", calendars.status === "ready", (file) => void read([file]));
  return (
    <Transfer
      value={{
        choose: (value) => {
          setCalendar(value ? `${value}#it` : "");
          picker.current?.click();
        },
        read,
      }}
    >
      {children}
      <input
        ref={picker}
        aria-label="Import ICS file"
        type="file"
        accept=".ics,text/calendar"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void read(files, calendar);
        }}
      />
      <Dialog
        open={Boolean(parsed)}
        onOpenChange={(open) => {
          if (!open && (progress === undefined || result)) setParsed(undefined);
        }}
      >
        <DialogContent className="cal-import-dialog">
          <DialogTitle>Import calendar events</DialogTitle>
          <DialogDescription>Check the events and choose their calendar.</DialogDescription>
          {parsed && <Preview parsed={parsed} />}
          {!result && (
            <fieldset disabled={progress !== undefined} className="cal-import-target">
              <CalendarSelect label="Target calendar" value={calendar} onChange={setCalendar} />
            </fieldset>
          )}
          {error && <p role="alert">{error}</p>}
          {progress !== undefined && (
            <p role="status" aria-live="polite">
              {result
                ? `${events(result.imported)} imported${result.duplicates ? `, ${result.duplicates} already in this calendar` : ""}${result.failed.length ? `, ${result.failed.length} failed` : ""}`
                : progress < 0
                  ? "Checking for existing events…"
                  : `Importing ${progress} of ${parsed?.events.length ?? 0}…`}
            </p>
          )}
          {result?.refused && <p role="alert">You don't have access to save these events.</p>}
          {!!result?.failed.length && (
            <ul aria-label="Failed imports">
              {result.failed.map((name, i) => (
                <li key={String(i)}>{name}</li>
              ))}
            </ul>
          )}
          <div className="cal-actions">
            {result ? (
              <Button onClick={() => setParsed(undefined)}>Done</Button>
            ) : (
              <>
                <Button
                  disabled={!parsed?.events.length || progress !== undefined}
                  onClick={async () => {
                    let target = writable.find((c) => `${c.url}#it` === calendar);
                    if (calendars.status !== "ready" || !parsed) return;
                    setError("");
                    if (!target && calendar !== FIRST_CHOICE) {
                      setError("Choose a calendar.");
                      return;
                    }
                    setProgress(-1);
                    try {
                      target ??= await createFirst();
                    } catch (failure) {
                      setProgress(undefined);
                      setError((failure as Error).message);
                      return;
                    }
                    const destination = target;
                    try {
                      const existing = await track((account) =>
                        existingUids(account, destination, writes),
                      );
                      setProgress(0);
                      const summary = await importBatch(destination, () =>
                        importEvents(
                          parsed.events,
                          (event) =>
                            mutations.create(importDocument(destination, event.uid), {
                              ...event,
                              inCalendar: `${destination.url}#it`,
                            }),
                          setProgress,
                          existing,
                        ),
                      );
                      if (!destination.shared && summary.imported)
                        editing?.remember(destination.url);
                      setResult(summary);
                    } catch (failure) {
                      setProgress(undefined);
                      setError(
                        Object(failure).status === 403
                          ? "You don't have access to this calendar."
                          : "Couldn't check for events already in this calendar. Please try again.",
                      );
                    }
                  }}
                >
                  Import
                </Button>
                <Button
                  variant="outline"
                  disabled={progress !== undefined}
                  onClick={() => setParsed(undefined)}
                >
                  Cancel
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Transfer>
  );
}
export function CalendarDropArea({ children }: { children: ReactNode }) {
  const transfer = useContext(Transfer);
  const { calendars, prefs } = useCalendarState();
  const editing = useCalendarEditing();
  const visible =
    calendars.status === "ready"
      ? calendars.calendars.filter((c) => !prefs.hidden.includes(c.url))
      : [];
  const target = visible.find((c) => c.url === editing?.lastCalendar) ?? visible[0];
  // Without a calendar yet, the import makes one.
  const none = calendars.status === "ready" && !calendars.calendars.length && !calendars.unread;
  const title = target?.title ?? FIRST_CALENDAR.title;
  return (
    <div className="cal-drop-area">
      <DropZoneOverlay
        folderName={title}
        disabled={!target && !none}
        readOptions={{ maxEntries: 20, maxDepth: 0 }}
        onFiles={async (dropped) => {
          await transfer?.read(
            dropped.files.map((f) => f.file),
            target?.url,
          );
        }}
      >
        {children}
      </DropZoneOverlay>
      <div className="cal-drop-copy" aria-hidden="true">
        Drop to import into {title}
      </div>
    </div>
  );
}
export function CalendarImportButton() {
  const transfer = useContext(Transfer);
  return (
    <Button variant="outline" onClick={() => transfer?.choose("")}>
      Import .ics
    </Button>
  );
}
export function CalendarMenu({ calendar }: { calendar: CalendarInfo }) {
  const transfer = useContext(Transfer);
  const { session, editCalendar, calendars, known, prefs, setPrefs } = useCalendarState();
  const imported = calendars.status === "ready" ? calendars.imported : [];
  const others = [...known, ...imported]
    .map(({ url }) => url)
    .filter((url) => url !== calendar.url);
  const alone =
    !prefs.hidden.includes(calendar.url) && others.every((url) => prefs.hidden.includes(url));
  const [dialog, setDialog] = useState<"edit" | "share" | "delete">();
  const close = () => setDialog(undefined);
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton variant="ghost" label={`${calendar.title} calendar menu`}>
          <MoreHorizontal aria-hidden="true" size={18} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => setDialog("edit")}>Name and colour…</DropdownMenuItem>
        {others.length > 0 && (
          <DropdownMenuItem
            onSelect={() => setPrefs((current) => ({ ...current, hidden: alone ? [] : others }))}
          >
            {alone ? "Show all calendars" : "Show only this calendar"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setDialog("share")}>Share…</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => transfer?.choose(calendar.url)}>Import…</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            void exportCalendar(session, calendar).then(
              (text) => {
                const blob = URL.createObjectURL(
                  new Blob([text], { type: "text/calendar;charset=utf-8" }),
                );
                const anchor = document.createElement("a");
                anchor.href = blob;
                anchor.download = `${calendar.title.replace(/[\\/:*?"<>|]/g, "-")}.ics`;
                document.body.append(anchor);
                anchor.click();
                anchor.remove();
                setTimeout(() => URL.revokeObjectURL(blob), 1000);
              },
              (error) =>
                toast.error(
                  Object(error).status === 403
                    ? "You don't have access to this calendar."
                    : "Couldn't export this calendar. Please retry.",
                ),
            );
          }}
        >
          Export (.ics)
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      {menu}
      {dialog === "edit" && (
        <CalendarDialog
          calendar={calendar}
          save={(title, colour) => editCalendar(calendar, title, colour)}
          onClose={close}
        />
      )}
      {dialog === "share" && <ShareCalendar calendar={calendar} onClose={close} />}
      {dialog === "delete" && <DeleteCalendar calendar={calendar} onClose={close} />}
    </>
  );
}
