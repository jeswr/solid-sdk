// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useState, useSyncExternalStore } from "react";
import type { StrandedDraft } from "../lib/drafts";
import { entryHeading } from "../lib/entries";
import { useJournal } from "../state/journal-context";
import { downloadMarkdown } from "./unsaved-changes";

/**
 * Drafts from before this account moved to another storage. Nothing here is saved anywhere until
 * the person chooses to carry on with it, as a new entry in the storage they use now.
 */
export function StrandedDrafts({ resume }: { resume: (stranded: StrandedDraft) => void }) {
  const { drafts } = useJournal();
  const stranded = useSyncExternalStore(drafts.subscribe, drafts.getStranded, drafts.getStranded);
  const [discarding, setDiscarding] = useState<string>();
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
            <strong>“{entryHeading(item.draft)}”</strong>
            <p className="jn-muted">Written for {new URL(item.storageUrl).host}</p>
          </div>
          {discarding === item.key ? (
            <div className="jn-step">
              <Button variant="outline" onClick={() => setDiscarding(undefined)}>
                Keep draft
              </Button>
              <Button variant="destructive" onClick={() => drafts.dropStranded(item.key)}>
                Discard for good
              </Button>
            </div>
          ) : (
            <div className="jn-step">
              <Button onClick={() => resume(item)}>Continue as a new entry</Button>
              <Button variant="ghost" onClick={() => setDiscarding(item.key)}>
                Discard
              </Button>
            </div>
          )}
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
