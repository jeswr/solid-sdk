// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { itemHref } from "../lib/links";
import { isUnsaved, type ReviewDraft, type ReviewDrafts } from "../state/review-drafts";

/** Copies the text, or shows it for copying where the browser doesn't allow that. */
function KeepText({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          void (async () => navigator.clipboard.writeText(text))().then(
            () => setState("copied"),
            () => setState("refused"),
          )
        }
      >
        {state === "copied" ? "Copied" : `Copy ${what}`}
      </Button>
      {state === "refused" && <p className="media-other-review">{text}</p>}
    </>
  );
}
function Unsaved({
  draft,
  drafts,
  offline,
}: {
  draft: ReviewDraft;
  drafts: ReviewDrafts;
  offline: boolean;
}) {
  const name = `'${draft.title}'`;
  const written = drafts.field === "review" ? "review of" : "private note about";
  const open = (
    <Button size="sm" variant="outline" asChild>
      <Link href={itemHref(draft)}>Open</Link>
    </Button>
  );
  if (draft.state === "gone")
    return (
      <>
        <p>
          {name} is no longer on your shelf, so your {written} it wasn't saved.
        </p>
        <KeepText text={draft.text} what={drafts.field === "review" ? "review" : "note"} />
        <Button size="sm" variant="ghost" onClick={() => drafts.take(draft)}>
          Discard
        </Button>
      </>
    );
  if (draft.state === "conflict")
    return (
      <>
        <p>
          Your {written} {name} was changed somewhere else, so your version isn't saved.
        </p>
        {open}
      </>
    );
  if (offline)
    return (
      <>
        <p>
          Your {written} {name} will be saved when you're back online.
        </p>
        {open}
      </>
    );
  return (
    <>
      <p>
        Couldn't save your {written} {name}. It is still here.
      </p>
      <Button size="sm" onClick={() => void drafts.retry(draft)}>
        Retry
      </Button>
      {open}
    </>
  );
}
/** Reviews, or private notes, that didn't reach the pod before their page was left. */
export function UnsavedReviews({
  drafts,
  offline,
  except,
}: {
  drafts: ReviewDrafts;
  offline: boolean;
  /** The item whose page is open, which says so itself. */
  except: MediaRecord | undefined;
}) {
  const all = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot);
  const open = except && drafts.find(except);
  return all
    .filter(
      (draft) =>
        draft !== open &&
        isUnsaved(draft) &&
        draft.state !== "saving" &&
        (offline || draft.state !== "idle"),
    )
    .map((draft) => (
      <div key={draft.id} className="media-notice" role="alert">
        <Unsaved draft={draft} drafts={drafts} offline={offline} />
      </div>
    ));
}
