// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Skeleton } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { bulkFailureMessage, bulkNeedsConnection } from "../lib/bulk";
import { hasNoteReminder, selectNotes } from "../lib/model/query";
import type { NoteFailure, StoredNote } from "../lib/model/store";
import { isQueuedNote } from "../lib/offline/capture-queue";
import {
  matchesNoteSearch,
  type NoteSearchFilters,
  serializeNoteSearch,
} from "../lib/search-filters";
import { keepOrder, moveCard } from "../lib/ui/card-order";
import { focusCapture } from "../state/focus-capture";
import { useNotesContext } from "../state/notes-context";
import { useNotesSelection } from "../state/use-notes-selection";
import { CaptureBar } from "./capture-bar";
import { ConfirmDialog } from "./controls";
import { NoteCard } from "./note-card";
import { NoteFailures } from "./note-failures";
import { NotesBoard } from "./notes-board";
import { NotesListMenu } from "./notes-list-menu";
import { NotesShortcuts } from "./notes-shortcuts";
import { NotesAvailability, NotesEmptyState, NotesLoadError, type NotesView } from "./notes-states";
import { SearchFilters } from "./search-filters";
import { NotesSelectionToolbar } from "./selection-toolbar";

/** About two screens of cards on a large window. */
const FIRST_CARDS = 60;
const MORE_CARDS = 60;

export function NotesGrid({
  view = "active",
  label,
  query = "",
  filters,
}: {
  view?: NotesView;
  label?: string;
  query?: string;
  filters?: NoteSearchFilters;
}) {
  const {
    notes,
    prefs,
    updatePrefs,
    active,
    archived,
    trashed,
    refresh,
    store,
    session,
    labels = [],
    sharedNotes = {},
    collaborators = {},
    sharingPending = false,
    wantAllSharing,
  } = useNotesContext();
  const search = filters ?? { q: query };
  const searchContext = { prefs, podRoot: session.storageUrl, sharedNotes, collaborators };
  const browsing = view === "search" && !serializeNoteSearch(search);
  // A sharing filter cannot report "none" until discovery has looked at every note.
  const checkingShares = view === "search" && !!search.shared && sharingPending;
  const [choosing, setChoosing] = useState(false);
  const wantsShares = view === "search" && (!!search.shared || choosing);
  useEffect(() => {
    wantAllSharing?.(wantsShares);
    return () => wantAllSharing?.(false);
  }, [wantAllSharing, wantsShares]);
  const workspace = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  const hasReminders = notes.some((note) => note.location !== "trashed" && hasNoteReminder(note));
  useEffect(() => {
    if (!hasReminders) return;
    const update = () => setNow(Date.now());
    update();
    const timer = setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [hasReminders]);
  const [emptying, setEmptying] = useState<StoredNote[]>();
  const [failures, setFailures] = useState<NoteFailure[]>([]);
  const location = view === "archived" || view === "trashed" ? view : "active";
  const resource = location === "archived" ? archived : location === "trashed" ? trashed : active;
  const searching = view === "search";
  const combined = searching || view === "reminders";
  const loading = combined
    ? (active.loading && !active.data) || (archived.loading && !archived.data)
    : resource.loading && !resource.data;
  const error = combined ? active.error || archived.error : resource.error;
  // A first offline visit has no saved list. A failed read must not hide a note just
  // captured here, or expose older cards from a list the pod no longer lets us read.
  const available = loading || error ? notes.filter(isQueuedNote) : notes;
  const candidates = searching
    ? available.filter((note) => matchesNoteSearch(note, { ...search, q: "" }, searchContext))
    : available;
  const select = (close: boolean) => {
    const result = selectNotes(candidates, prefs, {
      location: view === "reminders" ? "reminders" : location,
      ...(label === undefined ? {} : { labels: [label] }),
      query: searching ? search.q : "",
      podRoot: searchContext.podRoot,
      close,
      now,
    });
    if (searching)
      result.others.push(
        ...selectNotes(candidates, prefs, {
          location: "archived",
          query: search.q,
          podRoot: searchContext.podRoot,
          close,
        }).others,
      );
    return result;
  };
  const exact = select(false);
  // A half-remembered word is often one slip away from the right one.
  const similar =
    searching && !!search.q && !loading && !exact.pinned.length && !exact.others.length;
  const selected = similar ? select(true) : exact;
  const wanted = searching ? search.q : "";
  const sought = useMemo(
    () => (wanted ? { query: wanted, close: similar } : undefined),
    [wanted, similar],
  );
  const sections = selected.sections ?? [
    { title: "Pinned", notes: selected.pinned },
    { title: selected.pinned.length ? "Others" : "Notes", notes: selected.others },
  ];
  // Nothing is shown on the empty search landing, so nothing there may be acted on.
  const visible = browsing ? [] : sections.flatMap((section) => section.notes);
  const nowDate = useMemo(() => new Date(now), [now]);
  /** Showing the ticks before anything is ticked, for people who can't press and hold. */
  const [selecting, setSelecting] = useState(false);
  // Only the main list has an order of its own: labels follow it, other views sort by date.
  const canReorder = view === "active" && !loading && !error;
  const arrange = (urls: readonly string[]) =>
    updatePrefs((value) => ({
      ...value,
      order: keepOrder(urls, value.order, new Set(notes.map((note) => note.url))),
    }));
  /** What the last move did, for screen readers. */
  const [placed, setPlaced] = useState("");
  /** Swap a card with its neighbour in the same section, keeping focus on it. */
  const moveBy = (url: string, step: 1 | -1, focus = true) => {
    if (!canReorder) return;
    const urls = sections
      .map((section) => section.notes.map((note) => note.url))
      .find((list) => list.includes(url));
    const from = urls?.indexOf(url) ?? -1;
    if (!urls || from + step < 0 || from + step >= urls.length) return;
    arrange(moveCard(urls, from, from + step));
    const said = `Moved to ${from + step + 1} of ${urls.length}`;
    // The same words twice are only heard twice when they differ.
    setPlaced((last) => (last === said ? `${said}\u00a0` : said));
    // From the toolbar, focus stays on the button for the next step; the card is only shown.
    requestAnimationFrame(() => {
      if (focus) focusCard(url);
      else
        workspace.current
          ?.querySelector(`[data-note-url="${CSS.escape(url)}"]`)
          ?.scrollIntoView?.({ block: "nearest" });
    });
  };
  const bulk = useNotesSelection(
    visible,
    JSON.stringify([view, label, serializeNoteSearch(search)]),
  );
  // When the selection toolbar unmounts while it holds focus (action done, selection cleared),
  // focus would drop to the page body; hand it to the page heading that replaces it instead.
  const heading = useRef<HTMLHeadingElement>(null);
  const refocusHeading = useRef(false);
  const hasSelection = bulk.selected.length > 0;
  useEffect(() => {
    if (hasSelection || !refocusHeading.current) return;
    refocusHeading.current = false;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) heading.current?.focus();
  }, [hasSelection]);
  // The ticks go again once a selection was made and cleared, or the view changed.
  const hadSelection = useRef(false);
  useEffect(() => {
    if (hadSelection.current && !hasSelection) setSelecting(false);
    hadSelection.current = hasSelection;
  }, [hasSelection]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another view starts without ticks
  useEffect(() => setSelecting(false), [view, label]);
  const [focused, setFocused] = useState<string>();
  // Cards are drawn as far as the person has read, so a long list opens as fast as a short one.
  const place = JSON.stringify([view, label, serializeNoteSearch(search)]);
  const [reach, setReach] = useState({ place, cards: FIRST_CARDS });
  const drawn =
    typeof IntersectionObserver === "undefined"
      ? Number.POSITIVE_INFINITY
      : reach.place === place
        ? reach.cards
        : FIRST_CARDS;
  const more = useRef<HTMLDivElement>(null);
  const unread = visible.length > drawn;
  useEffect(() => {
    const element = more.current;
    if (!unread || !element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setReach({ place, cards: drawn + MORE_CARDS });
      },
      { rootMargin: "1200px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [unread, place, drawn]);
  const focusCard = (url: string) => {
    setFocused(url);
    const index = visible.findIndex((note) => note.url === url);
    if (index >= drawn) flushSync(() => setReach({ place, cards: index + MORE_CARDS }));
    const card = [...document.querySelectorAll<HTMLElement>(".notes-card")].find(
      (element) => element.dataset.noteUrl === url,
    );
    card?.querySelector<HTMLButtonElement>(".notes-card-body")?.focus();
  };
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') &&
        !bulk.busy
      ) {
        bulk.selection.clear();
        setSelecting(false);
      }
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [bulk.busy, bulk.selection.clear]);
  const count = sections.reduce((sum, section) => sum + section.notes.length, 0);
  const title =
    view === "reminders"
      ? "Reminders"
      : view === "archived"
        ? "Archive"
        : view === "trashed"
          ? "Trash"
          : view === "label"
            ? label
            : searching
              ? "Search notes"
              : "Notes";
  return (
    <div
      ref={workspace}
      className="notes-workspace"
      data-view={prefs.view}
      data-selecting={selecting || hasSelection || undefined}
      onFocusCapture={(event) => {
        const card = event.target.closest<HTMLElement>(".notes-card");
        if (card) setFocused(card.dataset.noteUrl);
      }}
    >
      <NotesShortcuts
        notes={visible}
        state={bulk}
        focused={focused}
        focus={focusCard}
        {...(canReorder ? { reorder: moveBy } : {})}
      />
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {bulk.selected.length} selected
      </p>
      <p className="sr-only" role="status">
        {placed}
      </p>
      {bulk.selected.length ? (
        <NotesSelectionToolbar
          state={bulk}
          moveBy={canReorder ? (url, step) => moveBy(url, step, false) : undefined}
          onUnmountWithFocus={() => {
            refocusHeading.current = true;
          }}
        />
      ) : (
        <header className="notes-page-heading">
          <h1 ref={heading} tabIndex={-1}>
            {selecting ? "Select notes" : title}
          </h1>
          {searching && search.q && <p>Results for “{search.q}”</p>}
          <div className="notes-page-actions">
            {selecting ? (
              <>
                <Button variant="outline" onClick={bulk.selectAll}>
                  Select all
                </Button>
                <Button variant="outline" onClick={() => setSelecting(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <NotesListMenu
                {...(visible.length ? { onSelect: () => setSelecting(true) } : {})}
                {...(canReorder && prefs.order?.length
                  ? { onNewestFirst: () => updatePrefs((value) => ({ ...value, order: [] })) }
                  : {})}
              />
            )}
          </div>
        </header>
      )}
      {bulk.failure && (
        <div className="notes-bulk-failure">
          <p role="alert">
            {bulkFailureMessage(
              bulk.failure.failed.length,
              bulk.failure.total,
              bulk.failure.action,
            )}
          </p>
          <Button
            disabled={bulk.busy || (!bulk.online && bulkNeedsConnection(bulk.failure.action.type))}
            onClick={bulk.retry}
          >
            Retry failed notes
          </Button>
          <NoteFailures
            failures={bulk.failure.failed.map(({ note, error }) => ({ url: note.url, error }))}
          />
        </div>
      )}
      <NotesAvailability />
      {searching && !loading && !error && (
        <SearchFilters
          filters={search}
          notes={notes}
          labels={labels}
          context={searchContext}
          sharingPending={sharingPending}
          onShow={setChoosing}
        />
      )}
      {searching && !browsing && !loading && !error && (
        <p role="status" aria-live="polite" aria-atomic="true" className="notes-search-count">
          {checkingShares
            ? "Checking which notes are shared…"
            : similar && count > 0
              ? `No note has “${search.q}”. ${count === 1 ? "1 note has" : `${count} notes have`} a similar word.`
              : `${count} ${count === 1 ? "note" : "notes"} found`}
        </p>
      )}
      {(view === "active" || view === "label") && (
        <CaptureBar key={label ?? "active"} {...(label === undefined ? {} : { label })} />
      )}
      {view === "trashed" && (
        <div className="notes-trash-banner">
          <p>Notes in Trash are deleted after 30 days.</p>
          {count > 0 && !bulk.online && <p role="status">Reconnect to delete notes forever.</p>}
          {count > 0 && (
            <Button
              variant="outline"
              disabled={!bulk.online}
              onClick={() => setEmptying(notes.filter((note) => note.location === "trashed"))}
            >
              Empty trash
            </Button>
          )}
        </div>
      )}
      <NoteFailures failures={failures} />
      {visible.length > 0 && (loading || !!error) && (
        <div className="notes-availability" role="status">
          {loading ? (
            "Loading your other notes…"
          ) : (
            <>
              Your other notes couldn't be loaded.
              <Button variant="outline" size="sm" onClick={() => void refresh()}>
                Retry
              </Button>
            </>
          )}
        </div>
      )}
      {loading && !visible.length ? (
        <div className="notes-grid" role="status" aria-label="Loading notes" aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="notes-skeleton">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-20 w-full" />
            </div>
          ))}
        </div>
      ) : error && !visible.length ? (
        <NotesLoadError error={error} retry={() => void refresh()} />
      ) : browsing ? null : count === 0 ? (
        checkingShares ? null : (
          <NotesEmptyState view={view} onCreate={focusCapture} />
        )
      ) : (
        sections
          .filter((section) => section.notes.length > 0)
          .map((section, order, shown) => ({
            ...section,
            // How many of this section's cards are drawn, after those of the sections above.
            cards: Math.max(
              0,
              drawn - shown.slice(0, order).reduce((sum, { notes }) => sum + notes.length, 0),
            ),
          }))
          .filter((section) => section.cards > 0)
          .map((section) => (
            <section key={section.title} aria-label={section.title}>
              <h2 className={section.title === "Notes" ? "sr-only" : "notes-section-heading"}>
                {section.title}
              </h2>
              <NotesBoard
                urls={section.notes.map((note) => note.url)}
                drawn={section.cards}
                list={prefs.view === "list"}
                onReorder={canReorder ? arrange : undefined}
                // Holding the card toggled it; moving it puts the selection back.
                onLift={(url) => {
                  if (!bulk.busy)
                    bulk.selection.select(url, [url], { toggle: true, additive: true });
                }}
              >
                {section.notes.slice(0, section.cards).map((note, index) => (
                  <NoteCard
                    key={note.url}
                    note={note}
                    now={nowDate}
                    sought={sought}
                    reorder={
                      canReorder
                        ? {
                            earlier: index > 0 ? () => moveBy(note.url, -1) : undefined,
                            later:
                              index < section.notes.length - 1
                                ? () => moveBy(note.url, 1)
                                : undefined,
                          }
                        : undefined
                    }
                    selection={{
                      checked: bulk.selection.selectedKeys.has(note.url),
                      active: selecting || bulk.selected.length > 0,
                      busy: bulk.busy,
                      toggle: (range) => {
                        if (!bulk.busy)
                          bulk.selection.select(
                            note.url,
                            visible.map((note) => note.url),
                            { range, toggle: !range, additive: true },
                          );
                      },
                    }}
                  />
                ))}
              </NotesBoard>
            </section>
          ))
      )}
      {unread && <div ref={more} className="notes-more" aria-hidden="true" />}
      {(view === "active" || view === "label") && (
        <IconButton className="notes-fab" label="New note" onClick={focusCapture}>
          <Plus size={24} aria-hidden="true" />
        </IconButton>
      )}
      {emptying && (
        <ConfirmDialog
          permanent
          title="Empty trash"
          description="Permanently delete all notes in Trash? This cannot be undone."
          close={() => setEmptying(undefined)}
          confirm={async () => {
            const results = await Promise.allSettled(
              emptying.map((note) => store.deleteForever(note.url, note.etag)),
            );
            setFailures(
              results.flatMap((result, index) =>
                result.status === "rejected"
                  ? [{ url: (emptying[index] as StoredNote).url, error: result.reason }]
                  : [],
              ),
            );
            await refresh();
          }}
        />
      )}
    </div>
  );
}
