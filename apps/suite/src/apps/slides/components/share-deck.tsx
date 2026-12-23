// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useMemo } from "react";
import { ShareDialog, wacShareCapabilities } from "../../../shell/share";
import { deckHref } from "../lib/deck-link";
import { DeckSharingAdapter, deckDrawings, deckImages } from "../lib/sharing";
import { useSlides } from "../state/slides-context";

/** Sharing covers the presentation file only, so the dialog says what it leaves out: images and drawings. */
export const SHARE_IMAGES_NOTICE =
  "Images are separate files in your pod and are not shared with this presentation. Share each one from Drive so the people you add can see it.";
export const SHARE_DRAWINGS_NOTICE =
  "Drawings are separate whiteboard files in your pod and are not shared with this presentation either. Share each board, with its canvas file, from Drive so the people you add can see it.";
export const SHARE_OPEN_NOTICE =
  "Slides can't open presentations from another person's pod yet. People you add can read this file in your pod with another app.";

export function ShareDeck({
  url,
  title,
  onClose,
}: {
  url: string;
  title: string;
  onClose: () => void;
}) {
  const { session, decks } = useSlides();
  const adapter = useMemo(() => new DeckSharingAdapter(session, url), [session, url]);
  const deck = decks.find((entry) => entry.url === url)?.deck;
  const images = deck ? deckImages(deck, session.storageUrl) : [];
  const drawings = deck ? deckDrawings(deck, session.storageUrl) : [];
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={url}
      name={title}
      kind="document"
      adapter={adapter}
      caps={wacShareCapabilities}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={new URL(deckHref(url), window.location.href).href}
      notice={
        <>
          {images.length > 0 && (
            <>
              <p>{SHARE_IMAGES_NOTICE}</p>
              <ul aria-label="Images to share separately">
                {images.map((image) => (
                  <li key={image}>{image}</li>
                ))}
              </ul>
            </>
          )}
          {drawings.length > 0 && (
            <>
              <p>{SHARE_DRAWINGS_NOTICE}</p>
              <ul aria-label="Drawings to share separately">
                {drawings.map((drawing) => (
                  <li key={drawing}>{drawing}</li>
                ))}
              </ul>
            </>
          )}
          <p>{SHARE_OPEN_NOTICE}</p>
        </>
      }
    />
  );
}
