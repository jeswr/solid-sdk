// AUTHORED-BY Claude Opus 5.6
import type { DecisionPreview } from "@jeswr/pod-access/requests-solid";

/** Pictures loaded before the owner asks for the rest. */
export const SHOWN_PICTURES = 12;

const THUMB = /\/photos\/thumbs\/([^/]+)\.webp$/;
/**
 * The files among `targets` that aren't folders or data: pictures, for every app that adds files one
 * by one. A photo's original is left out when its own small copy is shown.
 */
export function sharedPictures(
  targets: DecisionPreview["targets"],
  requested: readonly string[],
): string[] {
  const files = targets
    .map(({ url }) => url)
    .filter((url) => !requested.includes(url) && !url.endsWith("/") && !url.endsWith(".ttl"));
  const small = new Set(files.map((url) => THUMB.exec(url)?.[1]));
  return files.filter((url) => {
    const original = /\/photos\/originals\/([^/]+)\.[^./]+$/.exec(url)?.[1];
    return original === undefined || !small.has(original);
  });
}
