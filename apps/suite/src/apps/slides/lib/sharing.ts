// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { Deck } from "@jeswr/solid-slides";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import type { SharingAdapter } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
/** A name Slides gave an uploaded picture: an identifier, then the file's own name. */
const UPLOAD = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[^/]*$/i;
/**
 * Whether a picture is one Slides uploaded beside this presentation. Only those are shared with
 * it: a slide can point at any file in the pod, and someone who can edit the presentation could
 * otherwise have its owner share a file they never meant to.
 */
export function isUploadedPicture(deck: string, url: string): boolean {
  const folder = new URL(".", deck).href;
  return url.startsWith(folder) && UPLOAD.test(url.slice(folder.length));
}
/** Shares a presentation, and the pictures uploaded to it, through each file's own access rules. */
export class DeckSharingAdapter extends DependentSharingAdapter {
  /** The pictures that are shared with the presentation. */
  readonly pictures: readonly string[];
  constructor(
    session: Session & { storageUrl: string },
    url: string,
    deck: Deck,
    access: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
    super(
      {
        target: url,
        dependents: deckImages(deck, session.storageUrl),
        storage: session.storageUrl,
        targetAllowed: (target) => !target.endsWith("/"),
        dependentAllowed: (picture) => isUploadedPicture(url, picture),
        noun: "Picture",
        unavailable: "images-unavailable",
      },
      access,
    );
    this.pictures = this.dependents;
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
 * deck does not share them, so the share dialog names them.
 */
export function deckDrawings(deck: Deck, storageUrl: string): string[] {
  return linkedFiles(deck, storageUrl, "drawing");
}
