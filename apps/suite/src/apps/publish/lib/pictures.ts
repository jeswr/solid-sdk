// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** What Publish accepts as a picture, and how large it keeps one. */
import { escapeHtml } from "@jeswr/solid-publish";
import { pictureSource } from "./body/schema";

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const PICTURE_ACCEPT = TYPES.join(",");
/** Wide enough for a cover on a sharp screen, small enough for a phone on a train. */
const LARGEST_SIDE = 2000;
export const LARGEST_FILE = 40 * 1024 * 1024;

export function pictureProblem(file: Pick<File, "type" | "size" | "name">): string | undefined {
  if (!TYPES.includes(file.type))
    return `“${file.name}” can't be used here. Choose a JPEG, PNG, WebP or GIF picture.`;
  if (file.size > LARGEST_FILE) return `“${file.name}” is too large. Choose one under 40 MB.`;
  return undefined;
}
export function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LARGEST_SIDE / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
/** The private folder a site keeps its pictures in. */
export const pictureFolder = (siteUrl: string) => new URL("images/", siteUrl).href;
const PICTURE_FILE = /[\w-][\w.-]{0,191}\.(?:png|jpe?g|gif|webp)/i;
const DIRECT_PICTURE = new RegExp(`^${PICTURE_FILE.source}$`, "i");
export const isOwnPicture = (url: string, siteUrl: string) => {
  const folder = pictureFolder(siteUrl);
  return url.startsWith(folder) && DIRECT_PICTURE.test(url.slice(folder.length));
};
/** The private pictures some Markdown or finished HTML shows. */
export function ownPictures(text: string, siteUrl: string): string[] {
  const folder = pictureFolder(siteUrl).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const candidates = text.match(
    new RegExp(`${folder}${PICTURE_FILE.source}(?![\\w.\\-/?%#])`, "gi"),
  );
  return [...new Set(candidates)].filter((url) => isOwnPicture(url, siteUrl));
}
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** A preview can't sign in to storage, so its pictures travel inside it. */
export function withPictures(
  html: string,
  siteUrl: string,
  loaded: ReadonlyMap<string, string>,
): string {
  return ownPictures(html, siteUrl).reduce(
    (page, url) => page.replaceAll(url, escapeHtml(loaded.get(url) ?? BLANK)),
    html,
  );
}
/**
 * Pasted HTML without the pictures of other websites: each one would tell that website who is
 * reading, and would vanish when that website changes. Reports how many were left out.
 */
export function ownPastedHtml(html: string, siteUrl: string): { html: string; dropped: number } {
  let dropped = 0;
  const document = new DOMParser().parseFromString(html, "text/html");
  for (const image of document.querySelectorAll("img"))
    if (!isOwnPicture(pictureSource(image), siteUrl)) {
      image.remove();
      dropped++;
    }
  return { html: dropped ? document.body.innerHTML : html, dropped };
}
