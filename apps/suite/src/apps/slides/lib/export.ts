// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/** Downloading a presentation. Each function resolves to what to tell the person, if anything. */
import { type Deck, deckToMarkdown, type Slide, slidePictures } from "@jeswr/solid-slides";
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
/** Answers what an app that reads Markdown won't show, or undefined if there is no such thing. */
export function downloadMarkdown(deck: Deck): string | undefined {
  saveFile(
    new Blob([deckToMarkdown(deck)], { type: "text/markdown;charset=utf-8" }),
    fileName(deck, "md"),
  );
  const holds = (test: (slide: Slide) => unknown) => deck.slides.some(test);
  const left = [
    ...(holds((slide) => slidePictures(slide).length) ? ["pictures"] : []),
    ...(holds((slide) => slide.drawing) ? ["drawings"] : []),
    ...(holds(({ objects }) => objects?.some((object) => !object.image))
      ? ["text boxes and shapes placed on slides"]
      : []),
  ];
  return left.length
    ? `Markdown holds the text of your slides. Their ${new Intl.ListFormat("en-GB").format(left)} only show if you import the file into Slides again.`
    : undefined;
}
/**
 * The PowerPoint file, and what to tell the person about it, if anything. `url` is the
 * presentation's own address, which decides whose pictures may be read.
 */
export async function makePptx(
  deck: Deck,
  session: PodSession,
  url: string,
): Promise<{ blob: Blob; warning: string | undefined }> {
  const { images, skipped } = await collectPptxImages(deck, async (image) => {
    const place = picturePlace(session, url, "image", image);
    // Exporting must not contact another site that the person hasn't agreed to.
    if (place === "outside" && !isChosen(session, image)) throw new Error("Picture not loaded");
    return (await loadPicture(session, place, "image", image)).picture;
  });
  return {
    blob: new Blob([deckToPptx(deck, images).slice()], { type: PPTX_TYPE }),
    warning: pptxExportWarning(deck, skipped),
  };
}
export async function downloadPptx(
  ...from: Parameters<typeof makePptx>
): Promise<string | undefined> {
  const { blob, warning } = await makePptx(...from);
  saveFile(blob, fileName(from[0], "pptx"));
  return warning;
}
