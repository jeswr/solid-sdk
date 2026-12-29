// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { normalizePodBase } from "@jeswr/guarded-fetch";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { isRecording, readLabel } from "./recordings";

export const notesMediaContainer = (podRoot: string) =>
  new URL("notes/media/", normalizePodBase(podRoot)).href;

/** Only this account's Notes media or a Docs document's asset container may render. */
export function noteImageSource(source: string, podRoot: string): string | null {
  try {
    const url = new URL(source);
    const root = normalizePodBase(podRoot);
    if (/[\\\s]|%2f|%5c|%25/i.test(source)) return null;
    if (isDirectChild(url.href, notesMediaContainer(root))) return url.href;
    for (const directory of ["docs/", "pod-docs/"]) {
      const docs = new URL(directory, root);
      const relative = url.pathname.slice(docs.pathname.length).split("/");
      if (
        relative.length === 3 &&
        relative[1] === "assets" &&
        isDirectChild(`${docs.href}${relative[0]}`, docs.href) &&
        isDirectChild(url.href, `${docs.href}${relative[0]}/assets/`)
      )
        return url.href;
    }
  } catch {
    /* Invalid URLs are inert. */
  }
  return null;
}

/**
 * Reads the pictures of someone else's note: those in the folder that was opened with the account
 * through it, and any other as a stranger would.
 */
export const sharedImageFetch =
  (ownerRoot: string, account: typeof fetch, stranger: typeof fetch): typeof fetch =>
  (input, init) =>
    String(input).startsWith(notesMediaContainer(ownerRoot))
      ? account(input, init)
      : stranger(input, init);

/** How long a picture that is refused is asked for again, in ms from one answer to the next. */
const PICTURE_WAITS = [1500, 3000, 6000];
/**
 * A picture its owner has just added is shared a moment after the text that shows it, so a
 * refusal isn't final until it has been given for a few seconds.
 */
export const patientImageFetch =
  (http: typeof fetch): typeof fetch =>
  async (input, init) => {
    for (const wait of PICTURE_WAITS) {
      const response = await http(input, init);
      if (![401, 403, 404].includes(response.status)) return response;
      await new Promise((resolve) => setTimeout(resolve, wait));
      init?.signal?.throwIfAborted();
    }
    return http(input, init);
  };

/**
 * The files a note shows: pictures, and recordings (see `recordings.ts`), which stand in its HTML
 * as pictures do. DOMParser keeps hostile HTML inert; never project an unvalidated src into the UI. */
export function noteImages(html: string, podRoot: string): { src: string; alt: string }[] {
  if (typeof window === "undefined") return [];
  const parsed = new window.DOMParser().parseFromString(html, "text/html");
  return Array.from(parsed.querySelectorAll("img")).flatMap((image) => {
    const src = noteImageSource(image.getAttribute("src") ?? "", podRoot);
    return src ? [{ src, alt: image.getAttribute("alt") ?? "" }] : [];
  });
}

/** The text of someone else's note for a note of one's own, which can't show their files. */
export function withoutPictures(html: string) {
  const { body } = new window.DOMParser().parseFromString(html, "text/html");
  const images = [...body.querySelectorAll("img")];
  for (const image of images) image.remove();
  const recordings = images.filter((image) => isRecording(image.getAttribute("src") ?? "")).length;
  return {
    html: images.length ? body.innerHTML : html,
    pictures: images.length - recordings,
    // Counted apart, where there are any.
    ...(recordings ? { recordings } : {}),
  };
}

/** A template is used by other notes, and a recording of somebody's voice is for one. */
export function withoutRecordings(html: string): string {
  const { body } = new window.DOMParser().parseFromString(html, "text/html");
  const found = [...body.querySelectorAll("img[src]")].filter((image) =>
    isRecording(image.getAttribute("src") as string),
  );
  for (const recording of found) recording.remove();
  return found.length ? body.innerHTML : html;
}

export function firstNoteImage(html: string, podRoot: string) {
  return noteImages(html, podRoot).find(({ src }) => !isRecording(src));
}
export function noteRecordings(html: string, podRoot: string) {
  return noteImages(html, podRoot).flatMap(({ src, alt }) =>
    isRecording(src) ? [{ src, ...readLabel(alt) }] : [],
  );
}

// The capped reader lives with the Docs image upload, which shares it.
export {
  ByteLimitError,
  readCappedBlob,
  UnreadableBodyError,
} from "../../docs/lib/editor/capped-read";
