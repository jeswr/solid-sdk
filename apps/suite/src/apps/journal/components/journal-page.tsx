// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  calculateStreak,
  dayKey,
  type JournalEntry,
  type Mood,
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
  Input,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import {
  BookOpen,
  CalendarDays,
  Download,
  Ellipsis,
  LockKeyhole,
  Plus,
  Search,
  Smile,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Highlight } from "@/apps/bookmarks/components/highlight";
import { useUrlQuery } from "@/apps/bookmarks/components/use-url-query";
import { matchExcerpt, searchTerms } from "@/apps/bookmarks/lib/highlight";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useShortcut } from "@/shell/shortcuts/provider";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { JournalDraft } from "../lib/drafts";
import {
  dayName,
  type EntryFilters,
  entryHeading,
  entryMoods,
  entryTags,
  filterEntries,
  relativeDay,
  timeOfDay,
} from "../lib/entries";
import { useDrafts, useJournal } from "../state/journal-context";
import { JournalCalendar } from "./calendar";
import { Editor } from "./editor";
import { MoodIcon, moodName } from "./mood";
import { MoodsView } from "./moods-view";
import { Photo } from "./photo";
import { PrivacyRepair } from "./privacy-repair";
import { Reader } from "./reader";
import { downloadMarkdown, UnsavedChanges } from "./unsaved-changes";

const VIEWS = [
  { key: "timeline", label: "Entries", icon: BookOpen },
  { key: "calendar", label: "Calendar", icon: CalendarDays },
  { key: "moods", label: "Moods", icon: Smile },
] as const;
type View = (typeof VIEWS)[number]["key"];
const PAGE = 20;
const noFilters: EntryFilters = { search: "" };
/** An entry's own file name: its address in the page carries nothing about its words. */
const entryName = (url: string) => url.slice(url.lastIndexOf("/") + 1);

interface Writing {
  id: string;
  entry?: JournalEntry;
  draft?: JournalDraft;
  day?: string;
  /** The entry has changed in the pod since this draft was started. */
  stale?: boolean;
}

export function JournalPage() {
  const {
    entries,
    loading,
    error,
    saving,
    failed,
    skipped,
    needsPrivacy,
    privacyMessage,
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
  const view: View = VIEWS.find(({ key }) => key === params.get("view"))?.key ?? "timeline";
  const reading = params.get("entry");
  /** Whether this page opened the reader, so closing it can step back rather than add a step. */
  const pushed = useRef(false);
  const [filters, setFilters] = useState(noFilters);
  const [limit, setLimit] = useState(PAGE);
  /** A new entry stays mounted when closed, with its photos, until it is saved or discarded. */
  const [fresh, setFresh] = useState<Writing>();
  const [freshOpen, setFreshOpen] = useState(false);
  const [editing, setEditing] = useState<Writing>();
  const [discarding, setDiscarding] = useState<string>();
  const focusReturn = useRef<HTMLElement | null>(null);
  const writing = useRef(false);
  writing.current = freshOpen || editing !== undefined;
  const search = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = dayKey(now, timeZone);
  const streak = calculateStreak(entries, now, timeZone).current;
  const memories = onThisDay(entries, now, timeZone);
  const filtered = useMemo(
    () => filterEntries(entries, filters, timeZone),
    [entries, filters, timeZone],
  );
  const terms = searchTerms(filters.search);
  const filtering = Boolean(filters.search || filters.mood || filters.tag || filters.day);
  const selected = reading ? entries.find((entry) => entryName(entry.url) === reading) : undefined;
  // Turn pages through what is listed, or everything when the entry came from elsewhere.
  const order = selected && filtered.includes(selected) ? filtered : entries;
  const place = selected ? order.indexOf(selected) : -1;
  const linkTarget = saving > 0 || failed.length > 0 || fresh || editing ? "_blank" : "_self";
  const unsafe = saving > 0 || failed.some((edit) => edit.photos?.length);

  useEffect(() => {
    if (!unsafe) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsafe]);
  useEffect(() => {
    const refresh = () => drafts.refresh();
    addEventListener("storage", refresh);
    return () => removeEventListener("storage", refresh);
  }, [drafts]);
  useEffect(() => {
    // Saved just before the page closed: the pod has this entry, so its draft is done.
    for (const draft of stored)
      if (
        entries.some(
          (entry) =>
            entry.etag &&
            entry.text === draft.text &&
            (entry.title ?? "") === draft.title &&
            entry.created.getTime() === Date.parse(draft.created) &&
            !draft.entry,
        )
      )
        drafts.remove(draft.id);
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

  const go = (next: { view?: View; entry?: string | null }, mode: "push" | "replace" | "back") => {
    const query = new URLSearchParams(params);
    if (next.view === "timeline") query.delete("view");
    else if (next.view) query.set("view", next.view);
    if (next.entry) query.set("entry", next.entry);
    else if (next.entry === null) query.delete("entry");
    setAddress(query.toString(), mode);
  };
  const filter = (patch: Partial<EntryFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setLimit(PAGE);
    if (view !== "timeline" || reading) go({ view: "timeline", entry: null }, "replace");
  };
  const toggle = <K extends "mood" | "tag" | "day">(key: K, value: NonNullable<EntryFilters[K]>) =>
    filter({ [key]: filters[key] === value ? undefined : value });
  const rememberFocus = () => {
    focusReturn.current = document.activeElement as HTMLElement;
  };
  const openEntry = (entry: JournalEntry) => {
    rememberFocus();
    pushed.current = true;
    go({ entry: entryName(entry.url) }, "push");
  };
  const closeReader = () => {
    go({ entry: null }, pushed.current ? "back" : "replace");
    pushed.current = false;
  };
  const newEntry = (day?: string) => {
    rememberFocus();
    // Reopen what was closed unsaved, unless a day was picked for a new entry.
    if (!fresh || day) setFresh({ id: crypto.randomUUID(), ...(day ? { day } : {}) });
    setFreshOpen(true);
  };
  const resume = (draft: JournalDraft) => {
    rememberFocus();
    if (!draft.entry) {
      if (fresh?.id !== draft.id) setFresh({ id: draft.id, draft });
      setFreshOpen(true);
      return;
    }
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
    setEditing({ id, entry, draft, stale });
  };
  const discard = (id: string) => {
    drafts.remove(id);
    if (fresh?.id === id) setFresh(undefined);
    setDiscarding(undefined);
  };
  const ready = () => !isShortcutLayerTarget(document.activeElement);
  useShortcut({
    id: "journal.new",
    keys: "c",
    label: "New entry",
    group: "Journal",
    when: ready,
    run: newEntry,
  });
  useShortcut({
    id: "journal.search",
    keys: "/",
    label: "Search your journal",
    group: "Journal",
    when: ready,
    run: () => search.current?.focus(),
  });

  const groups = Map.groupBy(filtered.slice(0, limit), (entry) => dayKey(entry.created, timeZone));
  const tags = entryTags(entries);
  const memoryList = memories.map((entry) => (
    <Button key={entry.url} variant="ghost" onClick={() => openEntry(entry)}>
      <span className="jn-memory-title">{entryHeading(entry)}</span>
      <span className="jn-count">{entry.created.getFullYear()}</span>
    </Button>
  ));
  const sidebar = (
    <div className="jn-sidebar">
      <JournalCalendar
        mini
        entries={entries}
        timeZone={timeZone}
        selected={filters.day ?? ""}
        select={(day) => toggle("day", day)}
      />
      {memories.length > 0 && (
        <section aria-label="On this day">
          <h2>On this day</h2>
          <div className="jn-side-list">{memoryList}</div>
        </section>
      )}
      {entries.some((entry) => entry.mood) && (
        <section aria-label="Filter by mood">
          <h2>Moods</h2>
          <div className="jn-side-list">
            {entryMoods(entries).map(([mood, count]) => (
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
      {tags.length > 0 && (
        <section aria-label="Filter by tag">
          <h2>Tags</h2>
          <div className="jn-side-list">
            {tags.map(([tag, count]) => (
              <Button
                key={tag}
                variant={filters.tag === tag ? "secondary" : "ghost"}
                aria-pressed={filters.tag === tag}
                onClick={() => toggle("tag", tag)}
              >
                <span className="jn-memory-title">{tag}</span>
                <span className="jn-count">{count}</span>
              </Button>
            ))}
          </div>
        </section>
      )}
      {entries.length > 0 && (
        <p className="jn-muted jn-totals">
          {entries.length} {entries.length === 1 ? "entry" : "entries"},{" "}
          {entries
            .reduce((total, entry) => total + wordCount(entry.text), 0)
            .toLocaleString("en-GB")}{" "}
          words
          {/* Only ever good news: a missed day is not mentioned. */}
          {streak > 1 && <span>{streak} days in a row</span>}
        </p>
      )}
    </div>
  );
  const chips: { key: "day" | "mood" | "tag"; label: string }[] = [
    ...(filters.day ? [{ key: "day" as const, label: dayName(filters.day, today) }] : []),
    ...(filters.mood ? [{ key: "mood" as const, label: moodName(filters.mood) }] : []),
    ...(filters.tag ? [{ key: "tag" as const, label: `#${filters.tag}` }] : []),
  ];
  return (
    <AppFrame app="journal" sidebar={sidebar}>
      <div className="jn-page">
        <header className="jn-header">
          <div>
            <AppHeading>Journal</AppHeading>
            <p className="jn-private">
              <LockKeyhole size={14} aria-hidden="true" />
              Only you can see this
            </p>
          </div>
          <div className="jn-step">
            <Button onClick={() => newEntry()}>
              <Plus size={18} aria-hidden="true" />
              New entry
            </Button>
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
                  disabled={
                    loading ||
                    error ||
                    skipped > 0 ||
                    saving > 0 ||
                    failed.length > 0 ||
                    !entries.length
                  }
                  onSelect={() => downloadMarkdown(entries, "my-journal.md")}
                >
                  <Download aria-hidden="true" />
                  Export as Markdown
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
        {connection !== "online" && (
          <div className="jn-notice" role="status">
            You're offline. You can keep writing: unsaved words stay in this browser. Save them once
            you're connected.
          </div>
        )}
        <div role="status" className="jn-muted jn-saving">
          {saving
            ? `Saving ${saving === 1 ? "your entry" : `${saving} entries`}…`
            : failed.length
              ? "Some changes haven't been saved to your pod."
              : ""}
        </div>
        <UnsavedChanges />
        {!(freshOpen || editing) &&
          stored.map((draft) => (
            <section key={draft.id} className="jn-notice jn-draft" aria-label="Unsaved draft">
              <div>
                <strong>
                  {draft.entry ? "Unsaved changes to" : "Unsaved draft:"} “{entryHeading(draft)}”
                </strong>
                <p className="jn-muted">
                  Last changed{" "}
                  {(
                    relativeDay(dayKey(new Date(draft.updated), timeZone), today) ??
                    dayName(dayKey(new Date(draft.updated), timeZone), today)
                  ).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}{" "}
                  at {timeOfDay(new Date(draft.updated))}. Kept in this browser only.
                </p>
              </div>
              {discarding === draft.id ? (
                <div className="jn-step">
                  <Button variant="outline" onClick={() => setDiscarding(undefined)}>
                    Keep draft
                  </Button>
                  <Button variant="destructive" onClick={() => discard(draft.id)}>
                    Discard for good
                  </Button>
                </div>
              ) : (
                <div className="jn-step">
                  <Button onClick={() => resume(draft)}>Continue writing</Button>
                  <Button variant="ghost" onClick={() => setDiscarding(draft.id)}>
                    Discard
                  </Button>
                </div>
              )}
            </section>
          ))}
        {skipped > 0 && (
          <div className="jn-notice" role="alert">
            {skipped} {skipped === 1 ? "entry was" : "entries were"} left out because private access
            couldn't be verified. Check their permissions in Drive. Export is paused until all
            entries are private.
          </div>
        )}
        <div className="jn-toolbar">
          <fieldset className="jn-tabs" aria-label="Journal view">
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
          <search className="jn-with-icon jn-search">
            <Search size={16} aria-hidden="true" />
            <Input
              ref={search}
              type="search"
              aria-label="Search your journal"
              placeholder="Search"
              value={filters.search}
              onChange={(event) => filter({ search: event.target.value })}
            />
          </search>
        </div>
        {chips.length > 0 && (
          <fieldset className="jn-chips" aria-label="Filters">
            {chips.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className="jn-chip"
                aria-label={`Clear filter: ${label}`}
                onClick={() => filter({ [key]: undefined })}
              >
                {label}
                <X size={14} aria-hidden="true" />
              </button>
            ))}
          </fieldset>
        )}
        {loading ? (
          <LoadingSkeleton preset="list" label="Loading journal entries" />
        ) : error ? (
          <ErrorState
            error="unreachable"
            actions={{
              retry: () => {
                void controller.load();
              },
            }}
          >
            <p>
              We couldn't refresh your journal. Reconnect and try again. Export is paused until all
              entries are available.
            </p>
            {privacyMessage && <p>{privacyMessage}</p>}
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
            select={(day) => filter({ ...cleared, search: "", day })}
          />
        ) : view === "moods" ? (
          <MoodsView entries={entries} now={now} timeZone={timeZone} />
        ) : !filtered.length ? (
          <EmptyState
            variant={filtering ? "no-results" : "first-use"}
            headingLevel={2}
            title={
              filters.day && !filters.search && !filters.mood && !filters.tag
                ? `Nothing written on ${dayName(filters.day, today)}`
                : filtering
                  ? "No entries match"
                  : "No entries yet"
            }
            body={
              filtering
                ? filters.day
                  ? "You can still write about it."
                  : "Try other words, or clear the filters."
                : "Write a sentence or a whole page. Entries are kept in your pod, for you alone."
            }
            primaryAction={
              <Button onClick={() => newEntry(filtering ? filters.day : undefined)}>
                {filters.day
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
              <p className="jn-muted" role="status">
                {filtered.length} {filtered.length === 1 ? "entry" : "entries"}
              </p>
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
                          open={() => openEntry(entry)}
                          showMood={(mood) => toggle("mood", mood)}
                          showTag={(tag) => toggle("tag", tag)}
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
      </div>
      {fresh && (
        <Editor
          key={fresh.id}
          {...fresh}
          returnFocus={() => focusReturn.current?.focus()}
          open={freshOpen}
          close={(saved) => {
            setFreshOpen(false);
            if (saved) setFresh(undefined);
          }}
        />
      )}
      {editing && (
        <Editor
          key={editing.id}
          {...editing}
          open
          close={() => setEditing(undefined)}
          returnFocus={() => focusReturn.current?.focus()}
        />
      )}
      {selected && (
        <Reader
          entry={selected}
          earlier={order[place + 1]}
          later={order[place - 1]}
          linkTarget={linkTarget}
          go={(entry) => go({ entry: entryName(entry.url) }, "replace")}
          close={closeReader}
          edit={() => {
            const draft = stored.find((item) => item.entry?.url === selected.url);
            if (draft) resume(draft);
            else setEditing({ id: crypto.randomUUID(), entry: selected });
            closeReader();
          }}
          remove={(entry) => {
            controller.remove(entry);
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
const cleared = { mood: undefined, tag: undefined, day: undefined };

function EntryCard({
  entry,
  terms,
  open,
  showMood,
  showTag,
}: {
  entry: JournalEntry;
  terms: readonly string[];
  open: () => void;
  showMood: (mood: Mood) => void;
  showTag: (tag: string) => void;
}) {
  const heading = entryHeading(entry);
  const words = matchExcerpt(markdownToPlainText(entry.text), terms, 260);
  const images = entry.images ?? [];
  return (
    <article className="jn-entry">
      <div className="jn-entry-words">
        <h3>
          <button type="button" className="jn-open" onClick={open}>
            <Highlight text={heading} terms={terms} />
          </button>
        </h3>
        {/* Without a title the heading already is the opening words. */}
        {(entry.title || words !== heading) && (
          <p className="jn-excerpt">
            <Highlight text={words} terms={terms} />
          </p>
        )}
        <div className="jn-facts">
          <time dateTime={entry.created.toISOString()}>{timeOfDay(entry.created)}</time>
          {entry.mood && (
            <button
              type="button"
              className="jn-tag"
              aria-label={`Show ${entry.mood} days`}
              onClick={() => entry.mood && showMood(entry.mood)}
            >
              <MoodIcon mood={entry.mood} size={16} />
              {moodName(entry.mood)}
            </button>
          )}
          {entry.location && (
            <span>
              <Highlight text={entry.location} terms={terms} />
            </span>
          )}
          {entry.tags?.map((tag) => (
            <button key={tag} type="button" className="jn-tag" onClick={() => showTag(tag)}>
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
}
