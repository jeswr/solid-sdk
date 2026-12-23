// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import { type EntryData, exportMarkdown } from "@jeswr/solid-journal";
import { Button, SafeMarkdown } from "@jeswr/suite-ui";
import { useJournal } from "../state/journal-context";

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
export function UnsavedChanges() {
  const { failed, controller } = useJournal();
  if (!failed.length) return null;
  return (
    <div className="jn-notice" role="alert">
      <p>Your words are kept in this browser. New photos are kept until you close this tab.</p>
      {failed.some((edit) => !edit.conflict) && (
        <Button onClick={() => controller.retryFailed()}>Retry unsaved changes</Button>
      )}
      {failed.map((edit) => (
        <section
          key={edit.id}
          aria-label={`${edit.conflict ? "Conflict" : "Unsaved change"}: ${edit.data?.title || "Untitled entry"}`}
        >
          <p>
            {edit.conflict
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
          {edit.conflict && (
            <Button onClick={() => controller.overwriteFailed(edit.id)}>
              {edit.key.startsWith("draft:") ? "Save as new entry" : "Overwrite"}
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
