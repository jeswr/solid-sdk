// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck } from "@jeswr/solid-slides";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { DocumentVersionPanel } from "@/components/document-version-panel";
import type { DeckVersion } from "../lib/data/versions";
import { slideChanges } from "../lib/version-changes";
import { whenChanged } from "../lib/when";
import { useSlides } from "../state/slides-context";
import { ViewedSlide } from "./slide-stage";

const CHANGES = {
  same: undefined,
  changed: "Different now",
  gone: "Not in the current version",
} as const;

/** Earlier versions of a presentation: look through one, go back to it, or copy it. */
export function DeckHistory({
  url,
  deck,
  copying,
  onCopy,
  onClose,
}: {
  url: string;
  deck: Deck;
  copying: boolean;
  onCopy: (deck: Deck) => void;
  onClose: () => void;
}) {
  const { store, versions } = useSlides();
  const headingId = useId();
  const [entries, setEntries] = useState<DeckVersion[]>();
  const [listError, setListError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [opened, setOpened] = useState<{ url: string; deck?: Deck }>();
  const [restoring, setRestoring] = useState(false);
  const slides = useRef<HTMLElement>(null);
  const now = useRef(Date.now()).current;
  // A new presentation gets its lasting address with its first save.
  const address = store.resolveUrl(url);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the explicit retry signal.
  useEffect(() => {
    let live = true;
    setEntries(undefined);
    setListError(false);
    versions.list(address).then(
      (found) => live && setEntries(found),
      () => live && setListError(true),
    );
    return () => {
      live = false;
    };
  }, [versions, address, attempt]);

  useEffect(() => {
    const version = entries?.find((entry) => entry.url === selected);
    setOpened(undefined);
    if (!version) return;
    let live = true;
    versions.open(address, version).then(
      (found) => live && setOpened({ url: version.url, deck: found }),
      () => live && setOpened({ url: version.url }),
    );
    return () => {
      live = false;
    };
  }, [versions, address, entries, selected]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each version is looked at from its first slide.
  useEffect(() => {
    if (slides.current) slides.current.scrollTop = 0;
  }, [selected]);

  const shown = selected ? opened?.deck : deck;
  const changes = selected && opened?.deck ? slideChanges(opened.deck, deck) : undefined;
  const restore = async (version: Deck) => {
    setRestoring(true);
    try {
      // What is on screen becomes a version of its own first, so going back loses nothing.
      if (!(await store.settle(url))) throw new Error("The presentation isn't saved yet");
      await versions.keep(address, { now: true });
      if (!store.restoreVersion(url, deck, version)) {
        toast.error(
          "The presentation changed while you were looking. Check the latest version and try again.",
        );
        setRestoring(false);
        return;
      }
      toast.success(
        "Went back to the earlier version. Undo, or version history, brings the other back.",
      );
      onClose();
    } catch {
      toast.error(
        "Couldn't keep a copy of the current version, so nothing was changed. Check your connection and try again.",
      );
      setRestoring(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !restoring && onClose()}>
      <DialogContent className="sld-history" aria-describedby={`${headingId}-about`}>
        <DialogHeader>
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription id={`${headingId}-about`}>
            While you work, Slides keeps the presentation as it was about every ten minutes. Only
            you can see earlier versions.
          </DialogDescription>
        </DialogHeader>
        <div className="sld-history-parts">
          <section
            ref={slides}
            className="sld-history-slides"
            aria-label={selected ? "Slides in this version" : "Slides in the current version"}
            aria-busy={(selected && !opened) || undefined}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
            tabIndex={0}
          >
            {selected && !opened && <p role="status">Opening this version…</p>}
            {selected && opened && !opened.deck && (
              <p role="alert">
                This version couldn't be opened. Check your connection and try again.
              </p>
            )}
            {changes && (
              <p role="status" className="sld-history-summary">
                {changes.summary}
              </p>
            )}
            {shown && (
              <ol>
                {shown.slides.map((slide, at) => {
                  const change = CHANGES[changes?.slides.get(slide.id) ?? "same"];
                  return (
                    <li key={slide.id} data-changed={change ? "" : undefined}>
                      <p>
                        Slide {at + 1}
                        {change && <span> · {change}</span>}
                      </p>
                      <ViewedSlide slide={slide} deck={shown} />
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          <DocumentVersionPanel
            className="sld-history-list"
            headingId={headingId}
            heading={
              <h3 id={headingId} className="su-sr-only">
                Versions
              </h3>
            }
            entries={(entries ?? []).map((entry) => ({
              id: entry.url,
              created: entry.createdAt.toISOString(),
              author: `Before changes made ${whenChanged(entry.createdAt, now)}`,
            }))}
            selectedId={selected}
            choose={setSelected}
            close={onClose}
            closeLabel="Back to editing"
            listLabel={`Versions of ${deck.name}`}
            loading={!entries && !listError}
            {...(listError ? { error: "Couldn't load earlier versions." } : {})}
            emptyMessage={
              listError
                ? ""
                : "No earlier versions yet. The first one is kept the next time you change this presentation."
            }
            preview={
              listError && (
                <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
                  Try again
                </Button>
              )
            }
            restoreAction={
              opened?.deck && (
                <div className="sld-history-actions">
                  <Button disabled={restoring} onClick={() => void restore(opened.deck as Deck)}>
                    {restoring ? "Restoring…" : "Restore this version"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={copying || restoring}
                    onClick={() => onCopy(opened.deck as Deck)}
                  >
                    Make a copy
                  </Button>
                </div>
              )
            }
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
