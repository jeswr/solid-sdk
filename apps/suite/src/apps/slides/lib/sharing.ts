// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { Deck } from "@jeswr/solid-slides";
import { ShareError } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
/**
 * Shares one presentation file through its own access rules. Unlike a spreadsheet, a deck is a
 * single resource, so the policy covers that file only: never its folder, and not the image
 * files its slides point at.
 */
export class DeckSharingAdapter extends VerifiedWacSharingAdapter {
  constructor(
    session: Session,
    private readonly deck: string,
  ) {
    super(session);
  }
  override async load(url: string, signal: AbortSignal) {
    if (url !== this.deck || url.endsWith("/")) throw new ShareError("unsupported");
    return super.load(url, signal);
  }
}
/** The files in the signed-in pod that a deck's slides link to, each listed once, in slide order. */
function linkedFiles(deck: Deck, storageUrl: string, field: "image" | "drawing"): string[] {
  return [
    ...new Set(
      deck.slides.flatMap((slide) => {
        const url = slide[field];
        return url && isWithinPodScope(storageUrl, url) ? [url] : [];
      }),
    ),
  ];
}
/** The images in the signed-in pod that a deck's slides show, each listed once, in slide order. */
export function deckImages(deck: Deck, storageUrl: string): string[] {
  return linkedFiles(deck, storageUrl, "image");
}
/**
 * The drawings in the signed-in pod that a deck's slides link to, each listed once. Sharing the
 * deck does not share them, so the share dialog lists them beside the images.
 */
export function deckDrawings(deck: Deck, storageUrl: string): string[] {
  return linkedFiles(deck, storageUrl, "drawing");
}
