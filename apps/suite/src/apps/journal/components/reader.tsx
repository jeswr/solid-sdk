// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { dayKey, type JournalEntry } from "@jeswr/solid-journal";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  SafeMarkdown,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import { useRef } from "react";
import { isEditableTarget } from "@/shell/lib/shortcuts";
import { useConnectionState } from "@/shell/sync/connection-state";
import { dayName, entryHeading, timeOfDay } from "../lib/entries";
import { isWaitingEntry } from "../offline/entry";
import { MoodIcon, moodName } from "./mood";
import { Photo } from "./photo";
import { PhotoViewer } from "./photo-viewer";
import { useSwipe } from "./use-swipe";

export function Reader({
  entry,
  earlier,
  later,
  linkTarget,
  viewing,
  view,
  go,
  close,
  edit,
  remove,
  showTag,
  returnFocus,
}: {
  entry: JournalEntry;
  earlier: JournalEntry | undefined;
  later: JournalEntry | undefined;
  linkTarget: "_blank" | "_self";
  /** The photo shown over the whole screen, counted from 0. */
  viewing: number | undefined;
  view: (photo: number | undefined) => void;
  go: (entry: JournalEntry) => void;
  close: () => void;
  edit: () => void;
  remove: (entry: JournalEntry) => void;
  showTag: (tag: string) => void;
  returnFocus: () => void;
}) {
  const online = useConnectionState() === "online";
  const page = useRef<HTMLDivElement>(null);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const images = entry.images ?? [];
  const lastViewed = useRef(0);
  if (viewing !== undefined) lastViewed.current = viewing;
  const turn = (next: JournalEntry | undefined) => {
    if (!next) return;
    go(next);
    page.current?.scrollTo?.(0, 0);
  };
  // As the arrow keys and the buttons below: earlier is to the left.
  const swipe = useSwipe((by) => turn(by < 0 ? earlier : later));
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        ref={page}
        className="jn-reader"
        showCloseButton={false}
        {...swipe}
        onOpenAutoFocus={(event) => {
          // Start at the words, not at a button after them.
          event.preventDefault();
          page.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        onKeyDown={(event) => {
          if (isEditableTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey)
            return;
          if (event.key === "ArrowLeft") turn(earlier);
          else if (event.key === "ArrowRight") turn(later);
        }}
      >
        {/* Stays in reach however long the entry is. */}
        <header className="jn-reader-bar">
          <IconButton label="Close" variant="ghost" onClick={close}>
            <X size={20} aria-hidden="true" />
          </IconButton>
          <span className="jn-bar-space" />
          <IconButton
            label="Delete"
            variant="ghost"
            disabled={!entry.etag || !online || isWaitingEntry(entry)}
            onClick={() => remove(entry)}
          >
            <Trash2 size={18} aria-hidden="true" />
          </IconButton>
          <Button disabled={!entry.etag} onClick={edit}>
            Edit entry
          </Button>
        </header>
        <div>
          <DialogDescription>
            {dayName(dayKey(entry.created, zone), dayKey(new Date(), zone))},{" "}
            {timeOfDay(entry.created)}
          </DialogDescription>
          {(!online || isWaitingEntry(entry)) && (
            <p className="jn-muted">
              {isWaitingEntry(entry)
                ? "Waiting to sync. You can delete this entry once it syncs."
                : "Reconnect to delete this entry."}
            </p>
          )}
          {/* Without a title this repeats the first words, which are right below. */}
          <DialogTitle dir="auto" className={entry.title?.trim() ? "jn-reader-title" : "sr-only"}>
            {entryHeading(entry)}
          </DialogTitle>
          {(entry.mood || entry.location || entry.weather) && (
            <p className="jn-facts">
              {entry.mood && (
                <span className="jn-mood">
                  <MoodIcon mood={entry.mood} size={16} />
                  {moodName(entry.mood)}
                </span>
              )}
              {[entry.location, entry.weather].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {images.length === 1 && images[0] && (
          <Photo key={images[0]} url={images[0]} number={1} open={() => view(0)} />
        )}
        {images.length > 1 && (
          <ul className="jn-gallery" aria-label="Photos">
            {images.map((url, index) => (
              <li key={url}>
                <button
                  type="button"
                  className="jn-photo-open"
                  aria-label={`Open photo ${index + 1}`}
                  data-photo={index + 1}
                  onClick={() => view(index)}
                >
                  <Photo url={url} number={index + 1} thumb />
                </button>
              </li>
            ))}
          </ul>
        )}
        {entry.text && (
          <SafeMarkdown className="jn-prose" linkTarget={linkTarget}>
            {entry.text}
          </SafeMarkdown>
        )}
        {entry.tags && entry.tags.length > 0 && (
          <div className="jn-tags">
            {entry.tags.map((tag) => (
              <button key={tag} type="button" className="jn-tag" onClick={() => showTag(tag)}>
                #{tag}
              </button>
            ))}
          </div>
        )}
        {(earlier || later) && (
          <nav className="jn-turn" aria-label="Other entries">
            <Button variant="ghost" disabled={!earlier} onClick={() => turn(earlier)}>
              <ChevronLeft className="suite-rtl-mirror" size={18} aria-hidden="true" />
              <span>
                <small>Earlier</small>
                {earlier ? entryHeading(earlier) : "No earlier entries"}
              </span>
            </Button>
            <Button variant="ghost" disabled={!later} onClick={() => turn(later)}>
              <span>
                <small>Later</small>
                {later ? entryHeading(later) : "No later entries"}
              </span>
              <ChevronRight className="suite-rtl-mirror" size={18} aria-hidden="true" />
            </Button>
          </nav>
        )}
        {viewing !== undefined && images[viewing] && (
          <PhotoViewer
            images={images}
            index={viewing}
            day={dayKey(entry.created, zone)}
            show={view}
            close={() => view(undefined)}
            returnFocus={() =>
              page.current
                ?.querySelector<HTMLElement>(`[data-photo="${lastViewed.current + 1}"]`)
                ?.focus()
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
