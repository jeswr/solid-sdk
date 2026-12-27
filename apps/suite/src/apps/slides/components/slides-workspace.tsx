// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { mayLeave } from "@/shell/lib/leave-warning";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { deckFromSearch, deckHref } from "../lib/deck-link";
import { downloadMarkdown } from "../lib/export";
import { UNTITLED } from "../lib/templates";
import { type SlidesOpening, useSlides } from "../state/slides-context";
import { DeckEditor } from "./deck-editor";
import { DeckLibrary } from "./deck-library";
import { OpenDeck, Opening } from "./open-deck";
import { copyDeckPictures } from "./use-copy-deck";

const open = (url: string) => history.pushState(null, "", deckHref(url));
const close = () => history.pushState(null, "", "/slides");

/** The presentation the address bar names, so reload, Back and copied links work. */
function LinkedDeck({ linked }: { linked: string }) {
  const { store, repository, decks } = useSlides();
  const url = store.resolveUrl(linked);
  // A new presentation gets its address when it first saves; Back must not return to the old one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: decks change when an address does.
  useEffect(() => {
    if (url !== linked) history.replaceState(null, "", deckHref(url));
  }, [linked, url, decks]);
  const item = decks.find((entry) => entry.url === url);
  // One key while a presentation is open, even when saving gives it a new address: remounting
  // would lose the cursor.
  const shown = useRef(url);
  if (store.resolveUrl(shown.current) !== url) shown.current = url;
  return item && url.startsWith(repository.container) ? (
    <DeckEditor key={shown.current} item={item} onBack={close} onOpen={open} />
  ) : (
    <OpenDeck key={shown.current} url={url} onBack={close} onOpen={open} />
  );
}
/** `opening` is set until the account's presentations have loaded. */
export function SlidesWorkspace({ opening }: { opening?: SlidesOpening | undefined }) {
  const params = useSearchParams();
  const linked = deckFromSearch(params?.toString() ?? "");
  useEffect(() => {
    if (!linked) setDocumentTitle("Slides · Solid Suite");
  }, [linked]);
  return (
    <>
      {linked && !opening?.error ? (
        opening ? (
          <Opening />
        ) : (
          <LinkedDeck linked={linked} />
        )
      ) : (
        // One frame while the list loads and after, so a search typed meanwhile stays.
        <AppFrame app="slides" flush sidebar={null}>
          {opening ? <LibraryOpening {...opening} /> : <DeckLibrary onOpen={open} />}
        </AppFrame>
      )}
      {!opening && <ConflictDialog linked={linked} />}
    </>
  );
}
function LibraryOpening({ error, retry }: SlidesOpening) {
  return (
    <div className="sld-library">
      <header>
        <AppHeading>Presentations</AppHeading>
      </header>
      {error ? (
        <ErrorState
          error={error}
          actions={{ retry }}
          body={
            error === "forbidden"
              ? "Your storage doesn't let Slides open your presentations. Any unsaved drafts stay on this device."
              : "Reconnect to open your presentations. Any unsaved drafts stay on this device."
          }
        >
          {error === "forbidden" && <Button onClick={retry}>Try again</Button>}
        </ErrorState>
      ) : (
        <LoadingSkeleton preset="grid" label="Opening presentations" />
      )}
    </div>
  );
}
function ConflictDialog({ linked }: { linked: string | null }) {
  const slides = useSlides();
  const { store, conflict, conflicts, deviceError } = slides;
  const missing = conflict?.missing;
  const closing =
    missing &&
    linked &&
    store.resolveUrl(linked) === conflict.url &&
    slides.decks.some((item) => item.url === conflict.url && item.deck === conflict.local);
  const decide = (keep: boolean) => {
    if (!conflict || (closing && !mayLeave())) return;
    const kept = store.resolveConflict(keep);
    if (kept) {
      if (closing || mayLeave()) open(kept);
      void copyDeckPictures(slides, conflict.url, kept, conflict.local);
    } else if (closing) close();
  };
  return (
    <Dialog open={Boolean(conflict)} onOpenChange={() => {}}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {`“${conflict?.local.name.trim() || UNTITLED}” ${missing ? "can’t be found" : "was changed somewhere else"}`}
          </DialogTitle>
          <DialogDescription>
            {missing ? (
              "It may have been moved to Trash. Keep a copy to save your latest changes."
            ) : (
              <>
                These changes can’t be combined. Keep yours as a copy to save both.
                {conflict &&
                  conflict.local.name !== conflict.remote.deck.name &&
                  ` The other version is called “${conflict.remote.deck.name.trim() || UNTITLED}”.`}{" "}
                Using the saved version discards your changes.
              </>
            )}
            {conflicts.length > 1 && ` There are ${conflicts.length - 1} more to decide on next.`}
          </DialogDescription>
        </DialogHeader>
        {deviceError && <p role="alert">Keep this page open. Your changes are not backed up.</p>}
        {conflict && conflict.local.slides.length > 0 && (
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const left = downloadMarkdown(conflict.local);
                if (left) toast.info(left);
              }}
            >
              Download my version
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button onClick={() => decide(true)}>Keep mine as a copy</Button>
          <Button variant={missing ? "destructive" : "outline"} onClick={() => decide(false)}>
            {missing ? "Discard my changes" : "Use saved version"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
