// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Archive, ArchiveRestore, Mic, Pin, PinOff, RotateCcw, Trash2, Users } from "lucide-react";
import { memo, useEffect, useId, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { cardTextExcerpt } from "../lib/excerpt";
import { noteImages, noteRecordings } from "../lib/images";
import type { StoredNote } from "../lib/model/store";
import { noteText } from "../lib/model/text";
import { isQueuedNote } from "../lib/offline/capture-queue";
import { hasQueuedChange, type NoteChange } from "../lib/offline/change-queue";
import { fromMatch, matchSpans, type Sought, splitAt } from "../lib/organise/matches";
import { clock, isRecording, readLabel, spokenLength } from "../lib/recordings";
import type { NoteRepeat } from "../lib/reminders/repeat";
import { cardChecklist, checklistItems, textBesideChecklist } from "../lib/ui/checklist";
import { getPendingDrafts } from "../state/draft-registry";
import { useNotesContext } from "../state/notes-context";
import { offerReminderPermission } from "../state/reminders";
import { type NoteMove, useMoveWithUndo } from "../state/undo-move";
import { useLongPress } from "../state/use-long-press";
import { useNearViewport } from "../state/use-near-viewport";
import { ColourPicker, ConfirmDialog, LabelChips, LabelPicker } from "./controls";
import { NoteCover } from "./note-cover";
import { NoteDocsActions } from "./note-docs-actions";
import { ReminderChip, ReminderPicker } from "./reminder-picker";
import { ShareNote } from "./share-note";

/** A card shows the first lines; the grapheme cap bounds one very long line. */
const EXCERPT_LINES = 8;
/** Beside a checklist the items matter more, so its text keeps to a few lines. */
const EXCERPT_LINES_WITH_ITEMS = 3;
const EXCERPT_GRAPHEMES = 400;
const OFFLINE_SAVED =
  "Saved on this device. The change will be made in your notes when you're back online.";

/**
 * The text under a card's title; a first line that only repeats the title is left out. A search
 * shows the text around what it found.
 */
export function cardExcerpt(title: string, text: string, limit: number, sought?: Sought): string {
  const lines = text.split("\n");
  const first = lines[0] as string;
  if (title && (first === title || (title.endsWith("…") && first.startsWith(title.slice(0, -1)))))
    lines.shift();
  const start = cardTextExcerpt(lines.slice(0, limit).join("\n"), EXCERPT_GRAPHEMES);
  if (!sought) return start;
  const around = fromMatch(lines.join("\n"), sought, start.length);
  return cardTextExcerpt(around.split("\n").slice(0, limit).join("\n"), EXCERPT_GRAPHEMES);
}

/** Text with the words of a search marked in it. */
function Marked({ text, sought }: { text: string; sought: Sought | undefined }) {
  if (!sought) return text;
  return splitAt(text, matchSpans(text, sought)).map((part, index) =>
    part.match ? <mark key={`${index.toString()}-${part.text}`}>{part.text}</mark> : part.text,
  );
}

/** That the note has recordings, and how long they are together. */
function RecordingsChip({ recordings }: { recordings: readonly { seconds?: number }[] }) {
  const known = recordings.every(({ seconds }) => seconds !== undefined);
  const total = recordings.reduce((sum, { seconds = 0 }) => sum + seconds, 0);
  const many = recordings.length > 1;
  return (
    <span className="notes-recording-chip">
      <Mic size={14} aria-hidden="true" />
      <span aria-hidden="true">
        {[many && `${recordings.length}`, known && clock(total)].filter(Boolean).join(" · ") ||
          "Recording"}
      </span>
      <span className="sr-only">
        {many ? `${recordings.length} recordings` : "Recording"}
        {known && `, ${spokenLength(total)}`}
      </span>
    </span>
  );
}

interface CardTextProps {
  id: string;
  title: string;
  body: string;
  labels: readonly string[];
  reminder: string | undefined;
  repeat: NoteRepeat | undefined;
  now: Date | undefined;
  shared: boolean;
  queued: boolean;
  changing: boolean;
  unsaved: "failed" | "conflict" | "read-only" | undefined;
  disabled: boolean;
  itemsDisabled: boolean;
  podRoot: string;
  fetchImpl: typeof fetch;
  sought: Sought | undefined;
  onOpen: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onToggle: (index: number) => void;
}

/**
 * What a card says. It redraws only when that changes: the list redraws for every save and
 * selection, and with hundreds of notes their text must not be laid out again each time.
 */
const CardText = memo(
  function CardText(props: CardTextProps) {
    const { id, title, body, podRoot } = props;
    const [files, setFiles] = useState<ReturnType<typeof noteImages>>([]);
    useEffect(() => {
      setFiles(noteImages(body, podRoot));
    }, [body, podRoot]);
    const { sought } = props;
    const picture =
      sought && files.find(({ src, alt }) => !isRecording(src) && matchSpans(alt, sought).length);
    const cover = picture ?? files.find(({ src }) => !isRecording(src));
    const recordings = files.filter(({ src }) => isRecording(src)).map(({ alt }) => readLabel(alt));
    // An item ticked here stays where it is until the card is drawn afresh, so that a slip of
    // the finger can be put right.
    const [recent, setRecent] = useState<ReadonlySet<number>>(new Set());
    const items = checklistItems(body);
    const found = new Set(
      sought
        ? items.flatMap((item, index) => (matchSpans(item.text, sought).length ? [index] : []))
        : [],
    );
    const list = cardChecklist(items, recent, found);
    const excerpt = cardExcerpt(
      title,
      items.length ? textBesideChecklist(body) : noteText(body),
      items.length ? EXCERPT_LINES_WITH_ITEMS : EXCERPT_LINES,
      sought,
    );
    const heading = title || (!(items.length || excerpt) && recordings[0]?.name);
    const matchingName =
      sought &&
      recordings.find(({ name }) => name !== heading && matchSpans(name, sought).length)?.name;
    const description =
      picture && cardExcerpt(heading || "", picture.alt, EXCERPT_LINES_WITH_ITEMS, sought);
    return (
      <>
        <button
          type="button"
          className="notes-card-body"
          disabled={props.disabled}
          onClick={props.onOpen}
        >
          {cover && <NoteCover {...cover} fetchImpl={props.fetchImpl} />}
          <h3
            dir="auto"
            id={id}
            className={title || !(items.length || excerpt) ? undefined : "sr-only"}
          >
            {heading ? <Marked text={heading} sought={sought} /> : "Untitled note"}
          </h3>
          {description && (
            <p dir="auto" className="notes-excerpt">
              <Marked text={description} sought={sought} />
            </p>
          )}
          {matchingName && (
            <p className="notes-excerpt">
              <Mic size={14} aria-hidden="true" /> <Marked text={matchingName} sought={sought} />
            </p>
          )}
          {excerpt && (
            <p dir="auto" className="notes-excerpt">
              <Marked text={excerpt} sought={sought} />
            </p>
          )}
        </button>
        {items.length > 0 && (
          <ul className="notes-checklist-preview">
            {list.shown.map(({ item, index }) => (
              <li key={`task-${index.toString()}`} data-indent={item.indent ? "true" : undefined}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={item.text || `Item ${index + 1}`}
                    checked={item.checked}
                    disabled={props.itemsDisabled}
                    onChange={() => {
                      setRecent((current) => new Set([...current, index]));
                      props.onToggle(index);
                    }}
                  />
                  <span data-checked={item.checked} dir="auto">
                    {item.text ? <Marked text={item.text} sought={sought} /> : "Empty item"}
                  </span>
                </label>
              </li>
            ))}
            {(list.more > 0 || list.ticked > 0) && (
              <li className="notes-more-items">
                {[list.more ? `+${list.more} more` : "", list.ticked ? `${list.ticked} ticked` : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            )}
          </ul>
        )}
        <div className="notes-card-meta">
          {props.queued && <span className="notes-device-chip">Saved on this device</span>}
          {props.changing && <span className="notes-device-chip">Change waiting</span>}
          {props.unsaved && (
            <span className="notes-device-chip">
              {props.unsaved === "read-only"
                ? "You don't have access to edit this note. Your changes are on this device."
                : props.unsaved === "failed"
                  ? "Not saved to your pod yet"
                  : "Open to review changes"}
            </span>
          )}
          {recordings.length > 0 && <RecordingsChip recordings={recordings} />}
          <ReminderChip
            value={props.reminder}
            repeat={props.repeat}
            {...(props.now ? { now: props.now } : {})}
          />
          <LabelChips labels={props.labels} />
          {props.shared && (
            <span className="notes-shared-indicator">
              <Users size={14} aria-hidden="true" />
              Shared
            </span>
          )}
        </div>
      </>
    );
  },
  (before, after) =>
    (Object.keys(after) as (keyof CardTextProps)[]).every((key) =>
      key === "labels"
        ? before.labels.length === after.labels.length &&
          before.labels.every((label, index) => label === after.labels[index])
        : Object.is(before[key], after[key]),
    ),
);

export function NoteCard({
  note,
  now = new Date(),
  selection,
  reorder,
  sought,
}: {
  note: StoredNote;
  now?: Date;
  selection?: {
    checked: boolean;
    active: boolean;
    busy: boolean;
    toggle: (range: boolean) => void;
  };
  /** The search this card is a result of; the same object for as long as the search is. */
  sought?: Sought | undefined;
  /** Moves among the cards of this section; absent where the list has an order of its own. */
  reorder?: { earlier?: (() => void) | undefined; later?: (() => void) | undefined } | undefined;
}) {
  const {
    prefs,
    openNote,
    pin,
    colour,
    attempt,
    mutations,
    create,
    session,
    sharedNotes,
    refreshSharing,
    wantSharing,
    toggleItem,
    unsaved,
    store,
    offlineChanges,
  } = useNotesContext();
  const connection = useConnectionState();
  const id = useId();
  const { moveWithUndo } = useMoveWithUndo();
  const [sharing, setSharing] = useState<StoredNote>();
  const [deleting, setDeleting] = useState<StoredNote>();
  const pending = note.etag === null && note.url.includes("/pending-");
  const [busy, setBusy] = useState(false);
  const pinned = prefs.pinned.includes(note.url);
  const run = (work: () => Promise<unknown>) => {
    if (busy || pending) return;
    setBusy(true);
    attempt(async () => {
      try {
        return await work();
      } finally {
        setBusy(false);
      }
    });
  };
  /** Offline, a move waits on this device like the selection toolbar's moves. */
  const relocate = (action: NoteMove) =>
    run(async () => {
      if (connection === "online") return moveWithUndo(note, action);
      offlineChanges.queue([note], { type: action });
      toast.success(OFFLINE_SAVED);
    });
  const card = useRef<HTMLElement>(null);
  const near = useNearViewport(card, busy);
  const asksSharing = near && note.etag !== null;
  useEffect(() => {
    if (asksSharing) wantSharing?.([note.url]);
  }, [asksSharing, wantSharing, note.url]);
  const open = (event: React.MouseEvent, opener: HTMLElement) => {
    if (selection && (selection.active || event.shiftKey)) selection.toggle(event.shiftKey);
    else openNote(note, opener);
  };
  // The text keeps the same two handlers for as long as it says the same thing.
  const latest = useRef({ open, toggle: (_index: number) => {} });
  latest.current = {
    open,
    toggle: (index) => toggleItem(note, index),
  };
  const [handlers] = useState(() => ({
    onOpen: (event: React.MouseEvent<HTMLButtonElement>) =>
      latest.current.open(event, event.currentTarget),
    onToggle: (index: number) => latest.current.toggle(index),
  }));
  const press = useLongPress(() => {
    if (selection && !selection.busy && !busy && !pending) selection.toggle(false);
  });
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the card's title is a button that does the same
    <article
      ref={card}
      className="notes-card"
      data-note-url={note.url}
      data-selected={selection?.checked || undefined}
      aria-labelledby={id}
      data-note-colour={prefs.colours[note.url] ?? "default"}
      aria-busy={pending || busy}
      {...press.handlers}
      onClick={(event) => {
        const target = event.target as Element;
        // Menus and dialogs of this card render elsewhere in the page but bubble through here.
        if (busy || pending || !event.currentTarget.contains(target)) return;
        if (target.closest("a, button, input, label")) return;
        const opener = event.currentTarget.querySelector<HTMLElement>(".notes-card-body");
        if (opener) open(event, opener);
      }}
    >
      {selection && (
        <label className="notes-card-select">
          <input
            type="checkbox"
            aria-label={`Select ${note.title || "Untitled note"}`}
            checked={selection.checked}
            disabled={selection.busy || busy || pending}
            onChange={(event) => selection.toggle((event.nativeEvent as MouseEvent).shiftKey)}
          />
          <span aria-hidden="true">✓</span>
        </label>
      )}
      <CardText
        id={id}
        title={note.title}
        body={note.body}
        labels={note.labels}
        reminder={note.reminder}
        repeat={note.repeat}
        now={note.reminder ? now : undefined}
        shared={sharedNotes?.[note.url] === true}
        queued={isQueuedNote(note)}
        changing={hasQueuedChange(note)}
        unsaved={unsaved?.(note.url)}
        disabled={busy || pending}
        itemsDisabled={busy || pending || !!note.readOnly || note.location === "trashed"}
        podRoot={session.storageUrl}
        fetchImpl={session.fetch}
        sought={sought}
        {...handlers}
      />
      {!note.readOnly && near && (
        <div className="notes-card-actions">
          {note.location === "trashed" ? (
            <>
              <IconButton
                label="Restore note"
                variant="ghost"
                disabled={busy || pending}
                onClick={() => relocate("restore")}
              >
                <RotateCcw size={17} aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Delete forever"
                variant="ghost"
                disabled={busy || pending || connection !== "online"}
                onClick={() => setDeleting(note)}
              >
                <Trash2 size={17} aria-hidden="true" />
              </IconButton>
            </>
          ) : (
            <>
              <IconButton
                label={pinned ? "Unpin note" : "Pin note"}
                aria-pressed={pinned}
                variant="ghost"
                disabled={pending}
                onClick={() => pin(note.url)}
              >
                {pinned ? (
                  <PinOff size={17} aria-hidden="true" />
                ) : (
                  <Pin size={17} aria-hidden="true" />
                )}
              </IconButton>
              <ColourPicker
                disabled={busy || pending}
                value={prefs.colours[note.url] ?? "default"}
                onChange={(value) => colour(note.url, value)}
              />
              <IconButton
                label={note.location === "archived" ? "Unarchive note" : "Archive note"}
                variant="ghost"
                disabled={busy || pending}
                onClick={() => relocate(note.location === "archived" ? "unarchive" : "archive")}
              >
                {note.location === "archived" ? (
                  <ArchiveRestore size={17} aria-hidden="true" />
                ) : (
                  <Archive size={17} aria-hidden="true" />
                )}
              </IconButton>
              <ReminderPicker
                disabled={busy || pending}
                value={note.reminder}
                repeat={note.repeat}
                note={note}
                onChange={(reminder, repeat) =>
                  run(async () => {
                    await mutations.save(note, {
                      reminder,
                      ...(repeat ? { repeat } : {}),
                    });
                    if (reminder) offerReminderPermission(session.webId);
                  })
                }
              />
              <LabelPicker
                disabled={busy || pending}
                value={note.labels}
                onChange={(labels) =>
                  connection === "online"
                    ? run(() => mutations.save(note, { labels }))
                    : run(async () => {
                        // Offline, the added and removed labels wait on this device as one change,
                        // so storage keeps all of them or none.
                        const changes: NoteChange[] = [
                          ...labels
                            .filter((name) => !note.labels.includes(name))
                            .map((label) => ({ type: "addLabel" as const, label })),
                          ...note.labels
                            .filter((name) => !labels.includes(name))
                            .map((label) => ({ type: "removeLabel" as const, label })),
                        ];
                        if (changes.length) offlineChanges.queue([note], changes);
                        toast.success(OFFLINE_SAVED);
                      })
                }
              />
              <NoteDocsActions
                disabled={busy || pending}
                recordings={
                  note.body.includes("<img") &&
                  noteRecordings(note.body, session.storageUrl).length > 0
                }
                run={(work) =>
                  run(async () => {
                    const saved = await getPendingDrafts(session.webId).flush(note, (...args) =>
                      store.save(...args),
                    );
                    await work(saved);
                  })
                }
              >
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() =>
                    run(() =>
                      create(
                        { title: note.title, body: note.body, labels: note.labels },
                        false,
                        prefs.colours[note.url] ?? "default",
                      ),
                    )
                  }
                >
                  Make a copy
                </Button>
                {reorder && (
                  <>
                    <Button variant="ghost" disabled={!reorder.earlier} onClick={reorder.earlier}>
                      Move earlier
                    </Button>
                    <Button variant="ghost" disabled={!reorder.later} onClick={reorder.later}>
                      Move later
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() =>
                    run(async () => {
                      const saved = await getPendingDrafts(session.webId).flush(note, (...args) =>
                        store.save(...args),
                      );
                      // The list's copy can lack what another device added since, a picture say.
                      const latest = await store.read(saved.url);
                      if (!latest) throw new Error("This note isn't here any more");
                      setSharing(latest);
                    })
                  }
                >
                  Share
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() => relocate("trash")}
                >
                  Delete
                </Button>
              </NoteDocsActions>
            </>
          )}
        </div>
      )}
      {sharing && (
        <ShareNote
          note={sharing}
          session={session}
          onClose={() => {
            setSharing(undefined);
            refreshSharing?.(sharing.url);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          permanent
          title="Delete forever"
          description="This note will be permanently deleted from your pod."
          close={() => setDeleting(undefined)}
          confirm={() => mutations.deleteForever(deleting)}
        />
      )}
    </article>
  );
}
