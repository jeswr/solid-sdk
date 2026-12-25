// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import type { LeftOut } from "./mp4.js";

/** What went with a video's location, for the person who uploads it. */
export function leftOutText(parts: readonly LeftOut[]): string {
  return [
    ...new Set(
      parts.map(({ what, why }) =>
        why === "position"
          ? `The ${what} were left out, because they hold a location.`
          : `The ${what} were left out, because they can't be checked for a location.`,
      ),
    ),
  ].join(" ");
}
/** What "Remove location" does and does not remove, in the words shown next to the option. */
export const REMOVE_LOCATION_HELP =
  "Removes location saved in a photo's or video's file information, and location in a video's separate tracks. Subtitles and chapters that hold a position are left out, and you are told. It does not remove places named in words, or location that is part of the picture itself (such as a map or coordinates shown on screen) or hidden inside the video stream's own data, which some camcorders and dashcams use. The file's name, the date and time it was taken and any caption are kept.";
