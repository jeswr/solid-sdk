// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck } from "@jeswr/solid-slides";
import { useMemo } from "react";
import { ShareDialog, wacShareCapabilities } from "../../../shell/share";
import { CommentSharingAdapter } from "../lib/comment-sharing";
import { CommentAccess } from "../lib/data/comment-access";
import { deckHref } from "../lib/deck-link";
import { DeckSharingAdapter, deckDrawings, deckImages } from "../lib/sharing";
import { useSlides } from "../state/slides-context";

const fileName = (url: string) => decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "");
/** What else people need to see every slide. Undefined when the presentation is all there is. */
export function shareNotice(
  pictures: readonly string[],
  elsewhere: readonly string[],
  drawings: readonly string[],
) {
  if (!pictures.length && !elsewhere.length && !drawings.length) return undefined;
  return (
    <>
      {pictures.length > 0 && (
        <p>
          {pictures.length === 1 ? "The picture" : `The ${pictures.length} pictures`} uploaded to
          this presentation {pictures.length === 1 ? "is" : "are"} shared with it. If you add
          pictures later, open Share again and choose Share pictures.
        </p>
      )}
      {elsewhere.length + drawings.length > 0 && (
        <>
          <p>
            These weren't uploaded to this presentation, so sharing it doesn't share them. Share
            them from Drive if people should see them:
          </p>
          <ul aria-label="Shared separately">
            {elsewhere.map((url) => (
              <li key={url}>{fileName(url)}</li>
            ))}
            {drawings.map((url) => (
              <li key={url}>{fileName(url)} (drawing)</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
export function ShareDeck({
  url,
  deck,
  onClose,
}: {
  url: string;
  deck: Deck;
  onClose: () => void;
}) {
  const { session, repository } = useSlides();
  // The dialog keeps the pictures it opened with; a change made meanwhile needs it opened again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  const adapter = useMemo(
    () => new DeckSharingAdapter(session, url, deck, () => repository.pictures(url)),
    [session, url, repository],
  );
  const sharing = useMemo(
    () => new CommentSharingAdapter(adapter, new CommentAccess(session, url)),
    [adapter, session, url],
  );
  const { pictures } = adapter;
  const elsewhere = deckImages(deck, session.storageUrl).filter(
    (image) => !pictures.includes(image),
  );
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={url}
      name={deck.name || "Untitled presentation"}
      kind="document"
      adapter={sharing}
      caps={wacShareCapabilities}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={new URL(deckHref(url), window.location.href).href}
      notice={shareNotice(pictures, elsewhere, deckDrawings(deck, session.storageUrl))}
      {...(pictures.length
        ? {
            additionalAction: {
              label: "Share pictures",
              run: () => adapter.shareDependents(new AbortController().signal),
            },
          }
        : {})}
    />
  );
}
