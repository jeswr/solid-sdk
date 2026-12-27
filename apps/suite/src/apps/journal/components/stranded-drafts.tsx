// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useSyncExternalStore } from "react";
import type { StrandedDraft } from "../lib/drafts";
import { entryHeading } from "../lib/entries";
import { useJournal } from "../state/journal-context";
import { DraftActions } from "./draft-actions";
import { downloadMarkdown } from "./unsaved-changes";

/**
 * Drafts from before this account moved to another storage. Nothing here is saved anywhere until
 * the person chooses to carry on with it, as a new entry in the storage they use now.
 */
export function StrandedDrafts({ resume }: { resume: (stranded: StrandedDraft) => void }) {
  const { drafts } = useJournal();
  const stranded = useSyncExternalStore(drafts.subscribe, drafts.getStranded, drafts.getStranded);
  if (!stranded.length) return null;
  return (
    <section className="jn-notice" aria-label="Drafts from your earlier storage">
      <p>
        You wrote {stranded.length === 1 ? "a draft" : `${stranded.length} drafts`} before your
        account moved to another storage. {stranded.length === 1 ? "It is" : "They are"} only in
        this browser, until you sign out.
      </p>
      {stranded.map((item) => (
        <div key={item.key} className="jn-draft">
          <div>
            <strong>
              “
              {entryHeading({
                title: item.draft.title,
                text: item.draft.text,
                images: item.draft.images,
              })}
              ”
            </strong>
            <p className="jn-muted">
              Written for {new URL(item.storageUrl).host}
              {item.draft.images.length > 0 && ". Its photos stay in that storage."}
            </p>
          </div>
          <DraftActions
            resumeLabel="Continue as a new entry"
            resume={() => resume(item)}
            discard={() => {
              if (!drafts.dropStranded(item.key, item.draft))
                toast.error("This browser couldn't discard that draft. Check it and try again.");
            }}
          />
        </div>
      ))}
      <Button
        variant="outline"
        onClick={() =>
          downloadMarkdown(
            stranded.map(({ draft: { mood, created, ...draft } }) => ({
              ...draft,
              created: new Date(created),
              ...(mood ? { mood } : {}),
            })),
            "earlier-drafts.md",
          )
        }
      >
        Download these words
      </Button>
    </section>
  );
}
