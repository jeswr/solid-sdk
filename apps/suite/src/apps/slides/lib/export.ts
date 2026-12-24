// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/** Downloading a presentation. Each function resolves to what to tell the person, if anything. */
import { type Deck, deckToMarkdown } from "@jeswr/solid-slides";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { PodSession } from "@/lib/session/pod-session";
import { isChosen, loadPicture, picturePlace } from "./data/pictures";
import { collectPptxImages, deckToPptx, PPTX_TYPE, pptxExportWarning } from "./pptx";
import { UNTITLED } from "./templates";

export function fileName(deck: Pick<Deck, "name">, extension: string): string {
  const name = deck.name
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120);
  return `${name || UNTITLED}.${extension}`;
}
function saveFile(blob: Blob, name: string) {
  const url = downloadBlobUrl(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function downloadMarkdown(deck: Deck) {
  saveFile(
    new Blob([deckToMarkdown(deck)], { type: "text/markdown;charset=utf-8" }),
    fileName(deck, "md"),
  );
}
/** `url` is the presentation's own address, which decides whose pictures may be read. */
export async function downloadPptx(
  deck: Deck,
  session: PodSession,
  url: string,
): Promise<string | undefined> {
  const { images, skipped } = await collectPptxImages(deck, async (image) => {
    const place = picturePlace(session, url, "image", image);
    // Exporting must not contact another site that the person hasn't agreed to.
    if (place === "outside" && !isChosen(session, image)) throw new Error("Picture not loaded");
    return (await loadPicture(session, place, "image", image)).picture;
  });
  saveFile(
    new Blob([deckToPptx(deck, images).slice()], { type: PPTX_TYPE }),
    fileName(deck, "pptx"),
  );
  return pptxExportWarning(deck, skipped);
}
