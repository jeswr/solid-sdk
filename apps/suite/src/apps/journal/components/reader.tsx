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
  SafeMarkdown,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { isEditableTarget } from "@/shell/lib/shortcuts";
import { dayName, entryHeading, timeOfDay } from "../lib/entries";
import { MoodIcon, moodName } from "./mood";
import { Photo } from "./photo";

export function Reader({
  entry,
  earlier,
  later,
  linkTarget,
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
  go: (entry: JournalEntry) => void;
  close: () => void;
  edit: () => void;
  remove: (entry: JournalEntry) => void;
  showTag: (tag: string) => void;
  returnFocus: () => void;
}) {
  /** The version on screen when Delete was chosen, so a newer one is not deleted unseen. */
  const [deleting, setDeleting] = useState<JournalEntry>();
  const page = useRef<HTMLDivElement>(null);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const turn = (next: JournalEntry | undefined) => {
    if (!next) return;
    setDeleting(undefined);
    go(next);
    page.current?.scrollTo?.(0, 0);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        ref={page}
        className="jn-reader"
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
        <div>
          <DialogDescription>
            {dayName(dayKey(entry.created, zone), dayKey(new Date(), zone))},{" "}
            {timeOfDay(entry.created)}
          </DialogDescription>
          <DialogTitle className="jn-reader-title">{entryHeading(entry)}</DialogTitle>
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
        <SafeMarkdown className="jn-prose" linkTarget={linkTarget}>
          {entry.text}
        </SafeMarkdown>
        {entry.images?.map((url, index) => (
          <Photo key={url} url={url} number={index + 1} />
        ))}
        {entry.tags && entry.tags.length > 0 && (
          <div className="jn-tags">
            {entry.tags.map((tag) => (
              <button key={tag} type="button" className="jn-tag" onClick={() => showTag(tag)}>
                #{tag}
              </button>
            ))}
          </div>
        )}
        {deleting ? (
          <div className="jn-reader-actions">
            <p role="alert">Delete this entry? This cannot be undone.</p>
            <Button variant="outline" onClick={() => setDeleting(undefined)}>
              Keep entry
            </Button>
            <Button variant="destructive" onClick={() => remove(deleting)}>
              Delete permanently
            </Button>
          </div>
        ) : (
          <div className="jn-reader-actions">
            <Button variant="ghost" disabled={!entry.etag} onClick={() => setDeleting(entry)}>
              Delete entry
            </Button>
            <Button disabled={!entry.etag} onClick={edit}>
              Edit entry
            </Button>
          </div>
        )}
        {(earlier || later) && (
          <nav className="jn-turn" aria-label="Other entries">
            <Button variant="ghost" disabled={!earlier} onClick={() => turn(earlier)}>
              <ChevronLeft size={18} aria-hidden="true" />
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
              <ChevronRight size={18} aria-hidden="true" />
            </Button>
          </nav>
        )}
      </DialogContent>
    </Dialog>
  );
}
