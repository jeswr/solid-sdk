// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type EntryData, exportMarkdown, type JournalEntry } from "@jeswr/solid-journal";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  SafeMarkdown,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { BIN_DAYS } from "@/lib/bin";
import { dateLocale } from "@/lib/dates";
import { strongVersion } from "@/lib/session/edit-scope";
import { useConnectionState } from "@/shell/sync/connection-state";
import { draftHasPhotos, draftHasWords } from "../lib/drafts";
import { useJournal } from "../state/journal-context";
import type { FailedEdit } from "../state/journal-controller";
import { Photo } from "./photo";

export function downloadMarkdown(entries: readonly EntryData[], name: string) {
  const url = URL.createObjectURL(
    new Blob([exportMarkdown(entries)], { type: "text/markdown;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Changes the pod did not take, with what the person can do about each. */
export function UnsavedChanges({ edit: write }: { edit: (failed: FailedEdit) => void }) {
  const { failed, controller, drafts, entries, loading, error, skipped } = useJournal();
  if (!failed.length) return null;
  const complete = !loading && !error && !skipped;
  /** Deleted elsewhere: every retry and overwrite would be refused. */
  const gone = (edit: FailedEdit) =>
    complete &&
    edit.data !== null &&
    edit.existing !== undefined &&
    !entries.some((entry) => entry.url === edit.existing?.url);
  const stored = failed.every(
    (edit) =>
      !edit.data ||
      (edit.draft !== undefined && draftHasWords(drafts.stored(edit.draft), edit.data)),
  );
  const photos = failed.some((edit) => edit.photos?.length);
  const missingLinks = failed.some(
    ({ data, draft }) => data && !draftHasPhotos(draft ? drafts.stored(draft) : undefined, data),
  );
  return (
    <div className="jn-notice" role="alert">
      <p>
        {stored
          ? `Your words are kept in this browser until you sign out.${photos ? " New photos are kept until you close this tab." : ""}`
          : "This browser can't store your words. They are kept until you close this tab."}
      </p>
      {missingLinks && <p>Some photo links are only in this tab. Save before you close it.</p>}
      {failed.some((edit) => !edit.conflict && !gone(edit)) && (
        <Button onClick={() => controller.retryFailed()}>Retry unsaved changes</Button>
      )}
      {failed.map((edit) => (
        <section
          key={edit.id}
          aria-label={`${edit.conflict || gone(edit) ? "Conflict" : "Unsaved change"}: ${edit.data?.title || "Untitled entry"}`}
        >
          <p>
            {gone(edit)
              ? "This entry was deleted somewhere else. Your version is kept below."
              : edit.conflict
                ? edit.key.startsWith("draft:")
                  ? "The space reserved for this draft changed. You can save it as a new entry."
                  : "This entry changed on another device. Your version is kept below."
                : (edit.privacyMessage ??
                  "This change couldn't be saved. You can retry or discard it.")}
          </p>
          {edit.data && (
            <SafeMarkdown className="jn-prose" linkTarget="_blank">
              {edit.data.text}
            </SafeMarkdown>
          )}
          {!edit.data && <p>Your change: delete this entry.</p>}
          {edit.privacyMessage && (edit.conflict || gone(edit)) && <p>{edit.privacyMessage}</p>}
          {gone(edit) ? (
            <Button onClick={() => controller.saveFailedAsNew(edit.id)}>Save as new entry</Button>
          ) : edit.conflict && edit.key.startsWith("draft:") ? (
            <Button onClick={() => controller.overwriteFailed(edit.id)}>Save as new entry</Button>
          ) : edit.conflict ? (
            <Review edit={edit} />
          ) : null}
          {edit.data && !gone(edit) && (
            <Button variant="outline" onClick={() => write(edit)}>
              Edit
            </Button>
          )}
          <Button variant="outline" onClick={() => controller.discardFailed(edit.id)}>
            Discard mine
          </Button>
          {edit.data && <p className="jn-muted">Discarding your changes can't be undone.</p>}
        </section>
      ))}
      <Button
        variant="outline"
        onClick={() =>
          downloadMarkdown(
            failed.flatMap((item) => (item.data ? [item.data] : [])),
            "unsaved-journal.md",
          )
        }
      >
        Download unsaved words
      </Button>
    </div>
  );
}

function Version({ value, pending = 0 }: { value: EntryData; pending?: number }) {
  const photos = (value.images?.length ?? 0) + pending;
  return (
    <>
      {value.title && <p dir="auto">{value.title}</p>}
      <p className="whitespace-pre-wrap" dir="auto">
        {value.text}
      </p>
      <p className="jn-facts">
        {[
          value.created.toLocaleString(dateLocale()),
          value.mood,
          value.location,
          value.weather,
          ...(value.tags ?? []).map((tag) => `#${tag}`),
          photos ? (photos === 1 ? "1 photo" : `${photos} photos`) : undefined,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {value.images?.length ? (
        <ul className="jn-attachments">
          {value.images.map((url, index) => (
            <li key={url}>
              <Photo url={url} number={index + 1} thumb />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The choice belongs to the version displayed when the comparison opened. */
function Review({ edit }: { edit: FailedEdit }) {
  const { controller, entries, error, loading } = useJournal();
  const online = useConnectionState() === "online";
  const current = entries.find((entry) => entry.url === edit.key);
  const [review, setReview] = useState<{ entry: JournalEntry | undefined }>();
  const changed = review?.entry?.etag !== current?.etag;
  const checked = online && !loading && !error && strongVersion(current?.etag);
  return (
    <Dialog
      open={!!review}
      onOpenChange={(open) => setReview(open ? { entry: current } : undefined)}
    >
      <DialogTrigger asChild>
        <Button>Review versions</Button>
      </DialogTrigger>
      <DialogContent className="suite-conflict-dialog max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>Review versions</DialogTitle>
          <DialogDescription>
            {edit.data
              ? "Choose Keep both to save your version as a new entry. Overwriting the other version can't be undone."
              : `If your pod has a bin, the entry stays in Recently deleted for ${BIN_DAYS} days. Otherwise deletion can't be undone.`}
          </DialogDescription>
        </DialogHeader>
        {edit.data && (
          <section>
            <h3 className="font-semibold">On this device</h3>
            <Version value={edit.data} pending={edit.photos?.length ?? 0} />
          </section>
        )}
        {changed ? (
          <>
            <p role="alert">This entry changed again. Check the latest version.</p>
            <Button variant="outline" onClick={() => setReview({ entry: current })}>
              Check again
            </Button>
          </>
        ) : (
          <>
            {current && !error && (
              <section>
                <h3 className="font-semibold">In your pod</h3>
                <Version value={current} />
              </section>
            )}
            {!checked && (
              <p role="status">
                {online
                  ? "We couldn't check the saved version. It won't be replaced."
                  : "Reconnect to check the saved version."}
              </p>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {edit.data && (
            <Button onClick={() => controller.saveFailedAsNew(edit.id)}>Keep both</Button>
          )}
          {!changed && checked && (
            <Button
              variant="outline"
              onClick={() => controller.overwriteFailed(edit.id, review?.entry)}
            >
              {edit.data ? "Overwrite" : "Delete this version"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setReview(undefined)}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
