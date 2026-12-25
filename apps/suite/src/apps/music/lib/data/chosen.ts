// AUTHORED-BY Claude Opus 5.6
/** What to add from the files or folders someone chose: a music folder holds more than songs. */
import type { DroppedFile } from "@jeswr/suite-ui";
import type { CoverImage } from "../metadata/metadata";
import type { MusicFile } from "./import";
import { audioType } from "./owned";

export interface ChosenMusic {
  readonly files: readonly MusicFile[];
  /** Songs in a form that browsers can't play, by name. */
  readonly unsupported: readonly string[];
}
const PLAYLIST = /\.(?:m3u8?|pls|cue|wpl|xspf|asx)$/iu;
const OTHER_AUDIO =
  /\.(?:wma|aiff?|aifc|ape|wv|dsf|dff|mpc|amr|ac3|dts|ra|mid|midi|m4p|m4b|mka|tta|caf|au)$/iu;
const LYRICS = /\.lrc$/iu;
/** In the order in which they are the likelier front cover. */
const COVERS = ["cover", "folder", "front", "album", "albumart", "artwork"];
const PICTURES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const MAX_COVER_BYTES = 15 * 1024 * 1024;

const stem = (path: string) => path.replace(/\.[^./]+$/u, "").toLocaleLowerCase();
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const parent = (path: string) => folder(path.slice(0, -1));
/** Files that the computer made for itself, such as `._Song.mp3` and `__MACOSX/`. */
const hidden = (path: string) =>
  path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX");

function coverOf({ file, path }: DroppedFile) {
  const type = PICTURES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];
  const rank = COVERS.indexOf(stem(path).slice(folder(path).length));
  if (!type || rank < 0 || file.size > MAX_COVER_BYTES) return undefined;
  return {
    rank,
    read: async (): Promise<CoverImage> => ({
      type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    }),
  };
}

export function chosenMusic(chosen: readonly DroppedFile[]): ChosenMusic {
  const visible = chosen.filter(({ path }) => !hidden(path));
  const lyrics = new Map<string, File>();
  const covers = new Map<string, NonNullable<ReturnType<typeof coverOf>>>();
  for (const entry of visible) {
    if (LYRICS.test(entry.path)) lyrics.set(stem(entry.path), entry.file);
    const cover = coverOf(entry);
    const at = folder(entry.path);
    if (cover && cover.rank < (covers.get(at)?.rank ?? COVERS.length)) covers.set(at, cover);
  }
  const files: MusicFile[] = [];
  const unsupported: string[] = [];
  for (const { file, path } of visible) {
    if (PLAYLIST.test(path)) continue;
    const type = audioType(file.name, file.type);
    if (type) {
      const words = lyrics.get(stem(path));
      const at = folder(path);
      files.push({
        path,
        type,
        read: () => file.arrayBuffer(),
        lyrics: words && (() => words.text()),
        // The discs of an album can share the picture of the folder around them.
        cover: (covers.get(at) ?? (at ? covers.get(parent(at)) : undefined))?.read,
      });
    } else if (OTHER_AUDIO.test(path) || file.type.startsWith("audio/"))
      unsupported.push(file.name);
  }
  // Folders are read in no order that means anything to a person.
  files.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  return { files, unsupported };
}
