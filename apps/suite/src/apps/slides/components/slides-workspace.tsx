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
} from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { AppFrame } from "@/shell/app-frame";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { deckFromSearch, deckHref } from "../lib/deck-link";
import { UNTITLED } from "../lib/templates";
import { useSlides } from "../state/slides-context";
import { DeckEditor } from "./deck-editor";
import { DeckLibrary } from "./deck-library";
import { OpenDeck } from "./open-deck";

/** The address bar names the open presentation, so reload, Back and copied links work. */
function useOpenDeck() {
  const { store, decks } = useSlides();
  const linked = deckFromSearch(useSearchParams()?.toString() ?? "");
  const url = linked && store.resolveUrl(linked);
  // A new presentation gets its address when it first saves; Back must not return to the old one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: decks change when an address does.
  useEffect(() => {
    if (linked && url && url !== linked) history.replaceState(null, "", deckHref(url));
  }, [linked, url, decks]);
  const open = useCallback((next: string) => history.pushState(null, "", deckHref(next)), []);
  const close = useCallback(() => history.pushState(null, "", "/slides"), []);
  return { linked, url, open, close };
}
export function SlidesWorkspace() {
  const { decks, store, repository, conflict, conflicts } = useSlides();
  const { linked, url, open, close } = useOpenDeck();
  const item = url ? decks.find((entry) => entry.url === url) : undefined;
  useEffect(() => {
    if (!linked) setDocumentTitle("Slides · Solid Suite");
  }, [linked]);
  // One key while a presentation is open, even when saving gives it a new address: remounting
  // would lose the cursor.
  const shown = useRef("");
  if (url && store.resolveUrl(shown.current) !== url) shown.current = url;
  return (
    <>
      {!url ? (
        <AppFrame app="slides" flush sidebar={null}>
          <DeckLibrary onOpen={open} />
        </AppFrame>
      ) : item && url.startsWith(repository.container) ? (
        <DeckEditor key={shown.current} item={item} onBack={close} onOpen={open} />
      ) : (
        <OpenDeck key={shown.current} url={url} onBack={close} onOpen={open} />
      )}
      <Dialog open={Boolean(conflict)} onOpenChange={() => {}}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {`“${conflict?.local.name.trim() || UNTITLED}” was changed somewhere else`}
            </DialogTitle>
            <DialogDescription>
              Someone, or another of your devices, saved it while you were editing. You can keep
              your version as a separate presentation, or drop it and use theirs.
              {conflicts.length > 1 && ` There are ${conflicts.length - 1} more to decide on next.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => store.resolveConflict(false)}>
              Use theirs
            </Button>
            <Button
              onClick={() => {
                const kept = store.resolveConflict(true);
                if (kept) open(kept);
              }}
            >
              Keep mine as a copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
