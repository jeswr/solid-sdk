// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type EntryData, exportMarkdown } from "@jeswr/solid-journal";
import { Button, SafeMarkdown } from "@jeswr/suite-ui";
import { draftHasWords } from "../lib/drafts";
import { useJournal } from "../state/journal-context";
import type { FailedEdit } from "../state/journal-controller";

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
  return (
    <div className="jn-notice" role="alert">
      <p>
        {stored
          ? `Your words are kept in this browser until you sign out.${photos ? " New photos are kept until you close this tab." : ""}`
          : "This browser can't store your words. They are kept until you close this tab."}
      </p>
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
          {gone(edit) ? (
            <Button onClick={() => controller.saveFailedAsNew(edit.id)}>Save as new entry</Button>
          ) : edit.conflict ? (
            <Button onClick={() => controller.overwriteFailed(edit.id)}>
              {edit.key.startsWith("draft:") ? "Save as new entry" : "Overwrite"}
            </Button>
          ) : null}
          {edit.data && !gone(edit) && (
            <Button variant="outline" onClick={() => write(edit)}>
              Edit
            </Button>
          )}
          <Button variant="outline" onClick={() => controller.discardFailed(edit.id)}>
            Discard mine
          </Button>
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
