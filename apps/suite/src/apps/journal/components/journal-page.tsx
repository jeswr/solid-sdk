// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  calculateStreak,
  dayKey,
  type JournalEntry,
  markdownToPlainText,
  onThisDay,
  wordCount,
} from "@jeswr/solid-journal";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import {
  Bell,
  BookOpen,
  CalendarDays,
  Download,
  Ellipsis,
  FileDown,
  FileUp,
  Images,
  LockKeyhole,
  MapPin,
  Plus,
  Printer,
  Smile,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AppShortcut, AppShortcuts } from "@/apps/bookmarks/components/app-shortcuts";
import { Highlight } from "@/apps/bookmarks/components/highlight";
import { fromSidebar, SideLink } from "@/apps/bookmarks/components/side-link";
import { useTopOnChange } from "@/apps/bookmarks/components/use-top-on-change";
import { type AddressMode, useUrlQuery } from "@/apps/bookmarks/components/use-url-query";
import { matchExcerpt, searchTerms } from "@/apps/bookmarks/lib/highlight";
import { UNDO_MS, undoHovered } from "@/apps/bookmarks/state/undo-window";
import { NO_ACCESS } from "@/lib/bin";
import { dateLocale } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { useCreateIntent } from "@/shell/create-intent";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  draftHasPhotos,
  draftHasWords,
  draftSavedAs,
  type JournalDraft,
  type StrandedDraft,
} from "../lib/drafts";
import {
  dayName,
  type EntryFilters,
  entryHeading,
  entryMoods,
  entryPlaces,
  entryTags,
  filterEntries,
  periodName,
  relativeDay,
  timeOfDay,
} from "../lib/entries";
import { isWaitingEntry } from "../offline/entry";
import { useDrafts, useJournal } from "../state/journal-context";
import type { FailedEdit } from "../state/journal-controller";
import { JournalCalendar, MiniCalendar } from "./calendar";
import { DeletedView } from "./deleted-view";
import { DraftActions } from "./draft-actions";
import { Editor, type EditorStart, type Unfinished } from "./editor";
import { ImportDialog } from "./import-dialog";
import { MoodIcon, moodName } from "./mood";
import { MoodsView } from "./moods-view";
import { Photo } from "./photo";
import { PhotosView } from "./photos-view";
import { PrintView } from "./print-view";
import { PrivacyRepair } from "./privacy-repair";
import { Reader } from "./reader";
import { StrandedDrafts } from "./stranded-drafts";
import { downloadMarkdown, UnsavedChanges } from "./unsaved-changes";
import { WaitingEntries } from "./waiting-entries";
import { type Reminder, WritingReminder } from "./writing-reminder";

const VIEWS = [
  { key: "timeline", label: "Entries", icon: BookOpen },
  { key: "calendar", label: "Calendar", icon: CalendarDays },
  { key: "photos", label: "Photos", icon: Images },
  { key: "moods", label: "Moods", icon: Smile },
] as const;
type View = (typeof VIEWS)[number]["key"] | "deleted";
const PAGE = 20;
/** Tags and places listed before "Show all". */
const LISTED = 8;
const noFilters: EntryFilters = { search: "" };
/** An entry's own file name: its address in the page carries nothing about its words. */
const entryName = (url: string) => url.slice(url.lastIndexOf("/") + 1);

/** An editor. It stays mounted when closed with anything unsaved, which may be all there is. */
interface Writing {
  key: string;
  /** The draft it keeps in this browser. */
  id: string;
  entry?: JournalEntry | undefined;
  start?: EditorStart;
  photos?: File[];
  day?: string;
  /** What it held when it was closed. */
  unfinished?: Unfinished;
  /** The entry has changed in the pod since this draft was started. */
  stale?: boolean;
}

export function JournalPage() {
  const {
    active,
    entries,
    loading,
    error,
    saving,
    removing,
    failed,
    skipped,
    needsPrivacy,
    privacyMessage,
    unverifiedPhotos = [],
    importing,
    photo,
    controller,
    store,
    drafts,
  } = useJournal();
  const stored = useDrafts();
  const connection = useConnectionState();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [address, setAddress] = useUrlQuery();
  const params = useMemo(() => new URLSearchParams(address), [address]);
  const view: View =
    params.get("view") === "deleted"
      ? "deleted"
      : (VIEWS.find(({ key }) => key === params.get("view"))?.key ?? "timeline");
  const reading = params.get("entry");
  /** Whether this page opened the reader, so closing it can step back rather than add a step. */
  const pushed = useRef(false);
  const pushedPhoto = useRef(false);
  const [filters, setFilters] = useState(noFilters);
  const [limit, setLimit] = useState(PAGE);
  const [writings, setWritings] = useState<Writing[]>([]);
  const [openKey, setOpenKey] = useState<string>();
  const [importOpen, setImportOpen] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [lastReminder, setLastReminder] = useState<Reminder>();
  /** What is being printed, from the choice until the browser's print window closes. */
  const [printing, setPrinting] = useState<JournalEntry[]>();
  useEffect(() => {
    if (view === "deleted") setPrinting(undefined);
  }, [view]);
  const [exporting, setExporting] = useState(false);
  const exportId = useRef<string | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      if (exportId.current) toast.dismiss(exportId.current);
      exportId.current = undefined;
    },
    [],
  );
  const focusReturn = useRef<HTMLElement | null>(null);
  const writing = useRef(false);
  writing.current = openKey !== undefined;
  const sentinel = useRef<HTMLDivElement>(null);

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = dayKey(now, timeZone);
  // A long journal is only counted again when it, or the day, changes: not at every key typed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `now` matters here only as `today`
  const { streak, memories, moods, tags, places, words } = useMemo(
    () => ({
      streak: calculateStreak(entries, now, timeZone).current,
      memories: onThisDay(entries, now, timeZone),
      moods: entryMoods(entries),
      tags: entryTags(entries),
      places: entryPlaces(entries),
      words: entries.reduce((total, entry) => total + wordCount(entry.text), 0),
    }),
    [entries, today, timeZone],
  );
  const filtered = useMemo(
    () => filterEntries(entries, filters, timeZone),
    [entries, filters, timeZone],
  );
  const terms = useMemo(() => searchTerms(filters.search), [filters.search]);
  useTopOnChange(JSON.stringify([view, filters]));
  const filtering = Boolean(
    filters.search || filters.mood || filters.tag || filters.place || filters.day,
  );
  /** The one day shown, which can be written about. */
  const oneDay = filters.day && filters.day.length > 7 ? filters.day : undefined;
  const selected = reading ? entries.find((entry) => entryName(entry.url) === reading) : undefined;
  // Turn pages through what is listed, or everything when the entry came from elsewhere.
  const order = selected && filtered.includes(selected) ? filtered : entries;
  const place = selected ? order.indexOf(selected) : -1;
  const linkTarget = saving > 0 || failed.length > 0 || writings.length > 0 ? "_blank" : "_self";
  /** Failed words or photos that only this page has. */
  const onlyHere = failed.some(({ data, photos, draft }) => {
    if (!data) return false;
    const kept = draft ? drafts.stored(draft) : undefined;
    return photos?.length || !draftHasWords(kept, data) || !draftHasPhotos(kept, data);
  });
  useEffect(() => (onlyHere ? warnBeforeLeaving() : undefined), [onlyHere]);
  // These finish when the person moves to another app, but not when the page closes.
  const arriving = importing?.running === true;
  useEffect(() => (arriving ? warnBeforeLeaving() : undefined), [arriving]);
  const busy = saving > 0 || removing > 0;
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => {
    const refresh = () => drafts.refresh();
    addEventListener("storage", refresh);
    return () => removeEventListener("storage", refresh);
  }, [drafts]);
  useEffect(() => {
    for (const draft of stored)
      if (entries.some((entry) => draftSavedAs(draft, entry))) drafts.remove(draft.id, draft);
  }, [entries, stored, drafts]);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((item) => item.isIntersecting)) setLimit((value) => value + PAGE);
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const go = (
    next: { view?: View; entry?: string | null; photo?: number | null },
    mode: AddressMode,
  ) => {
    const query = new URLSearchParams(params);
    if (next.view === "timeline") query.delete("view");
    else if (next.view) query.set("view", next.view);
    if (next.entry) query.set("entry", next.entry);
    else if (next.entry === null) query.delete("entry");
    // A photo belongs to the entry it was opened from.
    if (next.photo) query.set("photo", String(next.photo));
    else if (next.photo === null || next.entry !== undefined) query.delete("photo");
    setAddress(query.toString(), mode);
  };
  const filter = (patch: Partial<EntryFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setLimit(PAGE);
    if (view !== "timeline" || reading) go({ view: "timeline", entry: null }, "replace");
  };
  const toggle = <K extends "mood" | "tag" | "place" | "day">(
    key: K,
    value: NonNullable<EntryFilters[K]>,
  ) => filter({ [key]: filters[key] === value ? undefined : value });
  const rememberFocus = () => {
    focusReturn.current = document.activeElement as HTMLElement;
  };
  const openEntry = (entry: JournalEntry) => {
    rememberFocus();
    pushed.current = true;
    go({ entry: entryName(entry.url) }, "push");
  };
  /** The same functions at every render, so a card is only drawn again when its entry changes. */
  const latest = useRef({ openEntry, toggle });
  latest.current = { openEntry, toggle };
  const [actions] = useState<CardActions>(() => ({
    open: (entry) => latest.current.openEntry(entry),
    show: (key, value) => latest.current.toggle(key, value),
  }));
  const [toggleDay] = useState(() => (day: string) => latest.current.toggle("day", day));
  const closeReader = () => {
    go({ entry: null }, pushed.current ? "back" : "replace");
    pushed.current = false;
  };
  const viewing = Number(params.get("photo"));
  /** Opens, turns to or closes a photo. Back closes it, as it closes the entry. */
  const viewPhoto = (index: number | undefined) => {
    if (index !== undefined) {
      go({ photo: index + 1 }, viewing ? "replace" : "push");
      if (!viewing) pushedPhoto.current = true;
      return;
    }
    go({ photo: null }, pushedPhoto.current ? "back" : "replace");
    pushedPhoto.current = false;
  };
  /** Opens the editor that already holds this draft, or a new one. */
  const write = (next: Omit<Writing, "key">) => {
    // From the reader, focus goes back to the entry it was opened from.
    if (!selected) rememberFocus();
    const held = writings.find((item) => item.id === next.id);
    const key = held?.key ?? crypto.randomUUID();
    if (!held) setWritings((items) => [...items, { ...next, key }]);
    setOpenKey(key);
  };
  const patchWriting = (key: string, patch: Partial<Writing>) =>
    setWritings((items) => items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  /** Photos chosen before an editor was closed have been made ready since. */
  const updateClosed = (key: string, unfinished?: Unfinished) =>
    unfinished
      ? patchWriting(key, { unfinished })
      : setWritings((items) => items.filter((item) => item.key !== key));
  const closeWriting = (key: string, unfinished?: Unfinished) => {
    setOpenKey(undefined);
    updateClosed(key, unfinished);
  };
  const newEntry = (day?: string) => {
    // Reopen what was closed unsaved, unless a day was picked for a new entry.
    const held = day ? undefined : writings.findLast((item) => !item.entry);
    write(held ?? { id: crypto.randomUUID(), ...(day ? { day } : {}) });
  };
  const exportAll = async () => {
    if (!active() || exportId.current) return;
    const id = crypto.randomUUID();
    exportId.current = id;
    const current = () => exportId.current === id && active();
    setExporting(true);
    toast("Preparing your journal…", { id, duration: Number.POSITIVE_INFINITY });
    try {
      const { exportArchive } = await import("../lib/export");
      if (!current()) return;
      const { blob, missing } = await exportArchive(entries, photo, (done, total) => {
        // This runs after each read, including missing photos. Stop before the next one.
        if (!current()) throw new Error("Journal closed");
        if (done % 10 === 0)
          toast(`Preparing your journal: ${done} of ${total} photos`, {
            id,
            duration: Number.POSITIVE_INFINITY,
          });
      });
      if (!current()) return;
      const saved = await saveBlob(blob, `my-journal-${today}.zip`, "application/zip");
      if (current() && saved && missing)
        toast.warning(
          `${missing} ${missing === 1 ? "photo" : "photos"} couldn't be read and ${missing === 1 ? "is" : "are"} not in the file.`,
        );
    } catch {
      if (current())
        toast.error("Couldn't export your journal. Check your connection and try again.");
    } finally {
      if (exportId.current === id) {
        toast.dismiss(id);
        exportId.current = undefined;
        setExporting(false);
      }
    }
  };
  const resume = (draft: JournalDraft) => {
    if (!draft.entry) return write({ id: draft.id, start: draft });
    const current = entries.find((entry) => entry.url === draft.entry?.url);
    // An entry changed elsewhere since keeps the version the draft started from, so saving
    // reports the conflict instead of overwriting.
    const stale = current?.etag !== draft.entry.etag;
    const { id, title, text, mood, tags, location, weather, images } = draft;
    const entry: JournalEntry =
      current && !stale
        ? current
        : {
            ...draft.entry,
            title,
            text,
            tags,
            location,
            weather,
            images,
            created: new Date(draft.created),
            ...(mood ? { mood } : {}),
          };
    write({ id, entry, start: draft, stale });
  };
  /** Words written for another storage, now a draft of a new entry here. Its photos stay there. */
  const resumeStranded = ({ key, draft }: StrandedDraft) => {
    const { entry: _entry, ...rest } = draft;
    const moved = { ...rest, id: crypto.randomUUID(), images: [], updated: Date.now() };
    if (drafts.put(moved, null) && !drafts.dropStranded(key, draft))
      toast.error("Your new draft is here. Check the earlier draft before discarding it.");
    resume(moved);
  };
  /** The version the pod did not take, with its photos. It is a draft again until it is saved. */
  const rewrite = (edit: FailedEdit) => {
    const { data, existing, photos } = edit;
    let { draft = crypto.randomUUID() } = edit;
    controller.takeBack(edit.id);
    drafts.recall(draft);
    if (!data) return;
    const theirs = drafts.stored(draft);
    if (theirs && (theirs.updated !== edit.version || !draftHasWords(theirs, data))) {
      // Another tab carried on with this draft, so these words become one of their own.
      draft = crypto.randomUUID();
      const { title = "", text, tags = [], location = "", weather = "", images = [], mood } = data;
      drafts.put(
        {
          id: draft,
          updated: Date.now(),
          created: data.created.toISOString(),
          ...{ title, text, tags: [...tags], location, weather, images: [...images] },
          ...(mood ? { mood } : {}),
          ...(existing?.etag ? { entry: { url: existing.url, etag: existing.etag } } : {}),
        },
        null,
      );
    }
    write({ id: draft, entry: existing, start: data, photos: photos as File[] });
  };
  const editEntry = (entry: JournalEntry) => {
    const held = writings.find((item) => item.entry?.url === entry.url);
    const refused = failed.findLast((edit) => edit.data && edit.existing?.url === entry.url);
    const draft = stored.find((item) => item.entry?.url === entry.url);
    if (held) write(held);
    else if (refused) rewrite(refused);
    else if (draft) resume(draft);
    else write({ id: crypto.randomUUID(), entry });
  };
  const remove = (entry: JournalEntry) => {
    const id = crypto.randomUUID();
    const undo = controller.removeWithUndo(entry, () => toast.dismiss(id), undoHovered);
    toast(`Deleted '${entryHeading(entry)}'`, {
      id,
      description: "If your pod has no bin, deletion is permanent once Undo closes.",
      duration: UNDO_MS,
      action: { label: "Undo", onClick: undo },
    });
  };
  const discard = (id: string, reviewed: JournalDraft | undefined) => {
    if (reviewed && !drafts.remove(id, reviewed)) {
      toast.error("This browser couldn't discard that draft. Check it and try again.");
      return;
    }
    setWritings((items) => items.filter((item) => item.id !== id));
  };
  /** Everything unfinished: drafts this browser stored, and words that only this page has. */
  const unfinished = [
    ...stored.map((draft) => ({
      id: draft.id,
      reviewed: draft,
      entry: draft.entry,
      title: draft.title,
      text: draft.text,
      images: draft.images,
      location: draft.location,
      ...(draft.mood ? { mood: draft.mood } : {}),
      updated: draft.updated as number | undefined,
      photos: writings.find((item) => item.id === draft.id)?.unfinished?.photos ?? 0,
      resume: () => resume(draft),
    })),
    ...writings.flatMap((item) =>
      item.unfinished && !stored.some((draft) => draft.id === item.id)
        ? [
            {
              id: item.id,
              reviewed: undefined,
              entry: item.entry,
              ...item.unfinished,
              updated: undefined,
              resume: () => write(item),
            },
          ]
        : [],
    ),
  ];
  useCreateIntent({
    entry: () => {
      newEntry();
      return true;
    },
  });
  const shortcuts: AppShortcut[] = [["c", "New entry", () => newEntry()]];
  /** The address of a view, with nothing else kept. */
  const viewQuery = (next: View) => (next === "timeline" ? "" : `view=${next}`);

  const groups = Map.groupBy(filtered.slice(0, limit), (entry) => dayKey(entry.created, timeZone));
  const memoryList = memories.map((entry) => (
    <Button key={entry.url} variant="ghost" onClick={() => openEntry(entry)}>
      <span dir="auto" className="jn-memory-title">
        {entryHeading(entry)}
      </span>
      <span className="jn-count">{entry.created.getFullYear()}</span>
    </Button>
  ));
  const sidebar = (
    <div className="jn-sidebar">
      <Button onClick={() => fromSidebar(() => newEntry())}>
        <Plus size={18} aria-hidden="true" />
        New entry
      </Button>
      <nav aria-label="Journal views">
        {VIEWS.map(({ key, label, icon: Icon }) => (
          <SideLink
            key={key}
            query={viewQuery(key)}
            current={view === key}
            onSelect={() => (view !== key || reading) && go({ view: key, entry: null }, "push")}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </SideLink>
        ))}
        <SideLink
          query={viewQuery("deleted")}
          current={view === "deleted"}
          onSelect={() =>
            (view !== "deleted" || reading) && go({ view: "deleted", entry: null }, "push")
          }
        >
          <Trash2 size={18} aria-hidden="true" />
          <span>Recently deleted</span>
        </SideLink>
      </nav>
      <MiniCalendar
        entries={entries}
        timeZone={timeZone}
        today={today}
        locale={dateLocale()}
        selected={filters.day ?? ""}
        select={toggleDay}
      />
      {memories.length > 0 && (
        <section aria-label="On this day">
          <h2>On this day</h2>
          <div className="jn-side-list">{memoryList}</div>
        </section>
      )}
      {moods.length > 0 && (
        <section aria-label="Filter by mood">
          <h2>Moods</h2>
          <div className="jn-side-list">
            {moods.map(([mood, count]) => (
              <Button
                key={mood}
                variant={filters.mood === mood ? "secondary" : "ghost"}
                aria-pressed={filters.mood === mood}
                onClick={() => toggle("mood", mood)}
              >
                <MoodIcon mood={mood} />
                <span className="jn-memory-title">{moodName(mood)}</span>
                <span className="jn-count">{count}</span>
              </Button>
            ))}
          </div>
        </section>
      )}
      <Filters
        label="Filter by tag"
        title="Tags"
        icon={Tag}
        values={tags}
        chosen={filters.tag}
        choose={(tag) => toggle("tag", tag)}
      />
      <Filters
        label="Filter by place"
        title="Places"
        icon={MapPin}
        values={places}
        chosen={filters.place}
        choose={(place) => toggle("place", place)}
      />
      {entries.length > 0 && (
        <p className="jn-muted jn-totals">
          {entries.length} {entries.length === 1 ? "entry" : "entries"}, {words.toLocaleString()}{" "}
          words
        </p>
      )}
    </div>
  );
  const chips: { key: "search" | "day" | "mood" | "tag" | "place"; label: string }[] = [
    ...(filters.search ? [{ key: "search" as const, label: `“${filters.search}”` }] : []),
    ...(filters.day ? [{ key: "day" as const, label: periodName(filters.day, today) }] : []),
    ...(filters.mood ? [{ key: "mood" as const, label: moodName(filters.mood) }] : []),
    ...(filters.tag ? [{ key: "tag" as const, label: `#${filters.tag}` }] : []),
    ...(filters.place ? [{ key: "place" as const, label: filters.place }] : []),
  ];
  /** Nothing is missing or on its way, so a file of the journal would be the whole of it. */
  const complete =
    !loading && !error && !skipped && !saving && !failed.length && !arriving && entries.length > 0;
  return (
    <AppFrame
      app="journal"
      sidebar={sidebar}
      search={{
        placeholder: "Search your journal",
        action: "/journal",
        scopeLabel: "in Journal",
        query: filters.search,
        // Kept out of the address, which stays in the browser's history after signing out.
        onSubmit: (words) => filter({ search: words }),
      }}
    >
      <AppShortcuts group="Journal" shortcuts={shortcuts} />
      <div className="jn-page">
        <header className="jn-header">
          <div>
            <AppHeading>Journal</AppHeading>
            <p className="jn-private">
              <LockKeyhole size={14} aria-hidden="true" />
              Only you can see this
              {/* Only ever good news: a missed day is not mentioned. */}
              {streak > 1 && <span className="jn-streak">{streak} days in a row</span>}
            </p>
          </div>
          <div className="jn-step">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label="Journal options"
                  variant="ghost"
                  data-slot="dropdown-menu-trigger"
                >
                  <Ellipsis size={20} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="jn-menu">
                <DropdownMenuItem
                  disabled={loading || error || arriving || connection !== "online"}
                  onSelect={() => setImportOpen(true)}
                >
                  <FileUp aria-hidden="true" />
                  Import entries
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!complete || exporting}
                  onSelect={() => void exportAll()}
                >
                  <FileDown aria-hidden="true" />
                  Export with photos (ZIP)
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!complete}
                  onSelect={() => downloadMarkdown(entries, "my-journal.md")}
                >
                  <Download aria-hidden="true" />
                  Export as Markdown
                </DropdownMenuItem>
                {view !== "deleted" && process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" && (
                  <DropdownMenuItem
                    disabled={!complete || !filtered.length || printing !== undefined}
                    onSelect={() => setPrinting(filtered)}
                  >
                    <Printer aria-hidden="true" />
                    {filtering ? "Print these entries" : "Print or save as PDF"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setReminding(true)}>
                  <Bell aria-hidden="true" />
                  Remind me to write
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => view !== "deleted" && go({ view: "deleted" }, "push")}
                >
                  <Trash2 aria-hidden="true" />
                  Recently deleted
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        {store.registrationWarning && (
          <p className="jn-notice" role="status">
            {store.registrationWarning}
          </p>
        )}
        <WaitingEntries
          unverifiedPhotos={unverifiedPhotos}
          dismiss={() => controller.dismissPhotoWarnings(unverifiedPhotos)}
        />
        <div role="status" className="jn-muted jn-saving">
          {saving
            ? `Saving ${saving === 1 ? "your entry" : `${saving} entries`}…`
            : failed.length
              ? "Some changes haven't been saved to your pod."
              : printing
                ? "Preparing pages to print…"
                : ""}
        </div>
        {importing && (
          // The count changes all the time, which a screen reader should not read out each time.
          <div className="jn-notice" role={importing.running ? undefined : "status"}>
            {importing.running ? (
              <span>
                Imported {importing.done.toLocaleString()} of {importing.total.toLocaleString()}{" "}
                entries. Keep Journal open until it finishes.
              </span>
            ) : (
              <>
                {importing.privacyMessage && <p>{importing.privacyMessage}</p>}
                <p>
                  {importing.failed.toLocaleString()} of {importing.total.toLocaleString()} entries
                  weren't imported. Import the same file again to finish: what is here already is
                  left alone.
                </p>
                <Button onClick={() => setImportOpen(true)}>Import again</Button>
                <Button variant="outline" onClick={() => controller.dismissImport()}>
                  Dismiss
                </Button>
              </>
            )}
          </div>
        )}
        <UnsavedChanges edit={rewrite} />
        <StrandedDrafts resume={resumeStranded} />
        {openKey === undefined &&
          unfinished.map((draft) => (
            <section key={draft.id} className="jn-notice jn-draft" aria-label="Unsaved draft">
              <div>
                <strong>
                  {draft.entry ? "Unsaved changes to" : "Unsaved draft:"} “{entryHeading(draft)}”
                </strong>
                <p className="jn-muted">
                  {draft.updated === undefined
                    ? "Kept only until you close this tab."
                    : `Last changed ${changedAt(new Date(draft.updated), timeZone, today)}. Kept in this browser until you sign out.${draft.photos ? " New photos are kept until you close this tab." : ""}`}
                </p>
              </div>
              <DraftActions
                resumeLabel="Continue writing"
                resume={draft.resume}
                discard={() => discard(draft.id, draft.reviewed)}
              />
            </section>
          ))}
        {skipped > 0 && (
          <div className="jn-notice" role="alert">
            {skipped} {skipped === 1 ? "entry was" : "entries were"} left out because private access
            couldn't be verified. Check their permissions in Drive. Export is paused until all
            entries are private.
          </div>
        )}
        <fieldset className="jn-tabs suite-in-sidebar" aria-label="Journal view">
          {VIEWS.map(({ key, label, icon: Icon }) => (
            <Button
              key={key}
              variant={view === key ? "secondary" : "ghost"}
              aria-pressed={view === key}
              onClick={() => view !== key && go({ view: key }, "push")}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </Button>
          ))}
        </fieldset>
        {view !== "deleted" && chips.length > 0 && (
          <fieldset className="jn-chips" aria-label="Filters">
            {chips.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className="jn-chip"
                aria-label={`Clear filter: ${label}`}
                onClick={() => filter({ [key]: key === "search" ? "" : undefined })}
              >
                {label}
                <X size={14} aria-hidden="true" />
              </button>
            ))}
          </fieldset>
        )}
        {view !== "deleted" && loading && entries.length > 0 && (
          <p className="jn-muted" role="status">
            Loading older entries…
          </p>
        )}
        {view === "deleted" ? (
          <DeletedView now={now} online={connection === "online"} />
        ) : loading && !entries.length ? (
          <LoadingSkeleton preset="list" label="Loading journal entries" />
        ) : error ? (
          <ErrorState
            error={privacyMessage === NO_ACCESS ? "forbidden" : "unreachable"}
            actions={{
              retry: () => {
                void controller.load();
              },
            }}
          >
            {privacyMessage === NO_ACCESS ? (
              <Button variant="outline" onClick={() => void controller.load()}>
                Try again
              </Button>
            ) : (
              <p>
                We couldn't refresh your journal. Reconnect and try again. Export is paused until
                all entries are available.
              </p>
            )}
            {privacyMessage && privacyMessage !== NO_ACCESS && <p>{privacyMessage}</p>}
            {needsPrivacy && (
              <PrivacyRepair
                makePrivate={() => {
                  void controller.makePrivate();
                }}
              />
            )}
          </ErrorState>
        ) : view === "calendar" ? (
          <JournalCalendar
            entries={entries}
            timeZone={timeZone}
            today={today}
            select={(day) => filter({ ...cleared, search: "", day })}
          />
        ) : view === "photos" ? (
          <PhotosView
            entries={entries}
            timeZone={timeZone}
            open={openEntry}
            write={() => newEntry()}
          />
        ) : view === "moods" ? (
          <MoodsView entries={entries} now={now} timeZone={timeZone} />
        ) : !filtered.length ? (
          <EmptyState
            variant={filtering ? "no-results" : "first-use"}
            headingLevel={2}
            title={
              oneDay && !filters.search && !filters.mood && !filters.tag && !filters.place
                ? `Nothing written on ${dayName(oneDay, today)}`
                : filtering
                  ? "No entries match"
                  : "No entries yet"
            }
            body={
              filtering
                ? oneDay
                  ? "You can still write about it."
                  : "Try other words, or clear the filters."
                : "Write a sentence or a whole page. Entries are kept in your pod, for you alone."
            }
            primaryAction={
              <Button onClick={() => newEntry(oneDay)}>
                {oneDay
                  ? "Write about this day"
                  : filtering
                    ? "New entry"
                    : "Write your first entry"}
              </Button>
            }
            secondaryAction={
              filtering && (
                <Button variant="outline" onClick={() => filter({ search: "", ...cleared })}>
                  Clear filters
                </Button>
              )
            }
          />
        ) : (
          <>
            {memories.length > 0 && !filtering && (
              <section className="jn-memories" aria-label="On this day">
                <h2>On this day</h2>
                <div className="jn-side-list">{memoryList}</div>
              </section>
            )}
            {filtering && (
              <div className="jn-row">
                <p className="jn-muted" role="status">
                  {filtered.length} {filtered.length === 1 ? "entry" : "entries"}
                </p>
                {oneDay && oneDay <= today && (
                  <Button variant="outline" size="sm" onClick={() => newEntry(oneDay)}>
                    Write about this day
                  </Button>
                )}
              </div>
            )}
            <div className="jn-timeline">
              {[...groups].map(([date, group]) => {
                const relative = relativeDay(date, today);
                return (
                  <section
                    key={date}
                    className="jn-day"
                    aria-label={`Entries for ${dayName(date, today)}`}
                  >
                    <h2>
                      {relative && <span>{relative}</span>} {dayName(date, today)}
                    </h2>
                    <div className="jn-day-entries">
                      {group.map((entry) => (
                        <EntryCard
                          key={entry.url}
                          entry={entry}
                          terms={terms}
                          actions={actions}
                          locale={dateLocale()}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        )}
        <div ref={sentinel}>
          {view === "timeline" && filtered.length > limit && (
            <Button variant="outline" onClick={() => setLimit((value) => value + PAGE)}>
              Show older entries
            </Button>
          )}
        </div>
        <button
          type="button"
          className="jn-fab suite-in-sidebar"
          aria-label="New entry"
          onClick={() => newEntry()}
        >
          <Plus size={24} aria-hidden="true" />
        </button>
      </div>
      {writings.map(({ key, id, entry, start, photos, day, stale }) => (
        <Editor
          key={key}
          id={id}
          entry={entry}
          start={start}
          startPhotos={photos}
          day={day}
          stale={stale}
          open={openKey === key}
          close={(rest) => closeWriting(key, rest)}
          updateClosed={(rest) => updateClosed(key, rest)}
          moved={(next) => patchWriting(key, { id: next })}
          returnFocus={() => focusReturn.current?.focus()}
        />
      ))}
      {reminding && (
        <WritingReminder
          active={active}
          onClose={() => setReminding(false)}
          last={lastReminder}
          onSaved={setLastReminder}
        />
      )}
      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} />}
      {view !== "deleted" && printing && (
        <PrintView
          entries={printing}
          done={(missing) => {
            setPrinting(undefined);
            if (missing)
              toast.warning(
                `${missing} ${missing === 1 ? "photo" : "photos"} couldn't be read and ${missing === 1 ? "was" : "were"} left out.`,
              );
          }}
        />
      )}
      {selected && (
        <Reader
          entry={selected}
          earlier={order[place + 1]}
          later={order[place - 1]}
          linkTarget={linkTarget}
          viewing={viewing > 0 ? viewing - 1 : undefined}
          view={viewPhoto}
          go={(entry) => go({ entry: entryName(entry.url) }, "replace")}
          close={closeReader}
          edit={() => {
            editEntry(selected);
            closeReader();
          }}
          remove={(entry) => {
            remove(entry);
            closeReader();
          }}
          showTag={(tag) => {
            pushed.current = false;
            filter({ ...cleared, search: "", tag });
          }}
          returnFocus={() => {
            if (!writing.current) focusReturn.current?.focus();
          }}
        />
      )}
    </AppFrame>
  );
}
/** "today at 17:47", or the day's name. */
function changedAt(date: Date, timeZone: string, today: string): string {
  const day = dayKey(date, timeZone);
  return `${relativeDay(day, today)?.toLowerCase() ?? dayName(day, today)} at ${timeOfDay(date)}`;
}
const cleared = { mood: undefined, tag: undefined, place: undefined, day: undefined };

/** The tags or places in use, the most used first. */
function Filters({
  label,
  title,
  icon: Icon,
  values,
  chosen,
  choose,
}: {
  label: string;
  title: string;
  icon: typeof Tag;
  values: readonly [string, number][];
  chosen: string | undefined;
  choose: (value: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (!values.length) return null;
  const listed = all ? values : values.filter(([value], at) => at < LISTED || value === chosen);
  return (
    <section aria-label={label}>
      <h2>{title}</h2>
      <div className="jn-side-list">
        {listed.map(([value, count]) => (
          <Button
            key={value}
            variant={chosen === value ? "secondary" : "ghost"}
            aria-pressed={chosen === value}
            onClick={() => choose(value)}
          >
            <Icon size={18} aria-hidden="true" />
            <span className="jn-memory-title">{value}</span>
            <span className="jn-count">{count}</span>
          </Button>
        ))}
        {values.length > LISTED && (
          <Button variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${values.length}`}
          </Button>
        )}
      </div>
    </section>
  );
}

interface CardActions {
  open: (entry: JournalEntry) => void;
  show: <K extends "mood" | "tag" | "place">(key: K, value: NonNullable<EntryFilters[K]>) => void;
}
const EntryCard = memo(function EntryCard({
  entry,
  terms,
  actions: { open, show },
}: {
  entry: JournalEntry;
  terms: readonly string[];
  actions: CardActions;
  /** Only so that a change of language draws the card again. */
  locale: string | undefined;
}) {
  const heading = entryHeading(entry);
  const words = matchExcerpt(markdownToPlainText(entry.text), terms, 260);
  const images = entry.images ?? [];
  return (
    <article className="jn-entry">
      <div className="jn-entry-words">
        <h3>
          <button type="button" dir="auto" className="jn-open" onClick={() => open(entry)}>
            <Highlight text={heading} terms={terms} />
          </button>
        </h3>
        {/* Without a title the heading already is the opening words. */}
        {words && (entry.title || words !== heading) && (
          <p className="jn-excerpt" dir="auto">
            <Highlight text={words} terms={terms} />
          </p>
        )}
        <div className="jn-facts">
          {isWaitingEntry(entry) && <span>Waiting to sync</span>}
          <time dateTime={entry.created.toISOString()}>{timeOfDay(entry.created)}</time>
          {entry.mood && (
            <button
              type="button"
              className="jn-tag"
              aria-label={`Show ${entry.mood} days`}
              onClick={() => entry.mood && show("mood", entry.mood)}
            >
              <MoodIcon mood={entry.mood} size={16} />
              {moodName(entry.mood)}
            </button>
          )}
          {entry.location && (
            <button
              type="button"
              className="jn-tag"
              aria-label={`Show entries from ${entry.location}`}
              onClick={() => entry.location && show("place", entry.location)}
            >
              <MapPin size={14} aria-hidden="true" />
              <Highlight text={entry.location} terms={terms} />
            </button>
          )}
          {entry.tags?.map((tag) => (
            <button key={tag} type="button" className="jn-tag" onClick={() => show("tag", tag)}>
              #<Highlight text={tag} terms={terms} />
            </button>
          ))}
        </div>
      </div>
      {images.length > 0 && (
        <div className="jn-thumbs">
          {images.slice(0, images.length > 3 ? 2 : 3).map((url, index) => (
            <Photo key={url} url={url} number={index + 1} thumb />
          ))}
          {images.length > 3 && (
            <span className="jn-thumb jn-thumb-more">+{images.length - 2}</span>
          )}
        </div>
      )}
    </article>
  );
});
