// AUTHORED-BY Claude Opus 5.6
import type { Photo } from "@jeswr/solid-photos";
import type {
  ShareRole,
  ShareWriteOptions,
  SharingAdapter,
  SharingState,
} from "../../../../shell/share/types";
import { ShareError } from "../../../../shell/share/types";
import { isOriginalExtension, thumbnailUrls } from "../model/upload";

/** The name that an upload gives a photo's document (see model/upload.ts). */
const ITEM = /^([a-zA-Z0-9][a-zA-Z0-9_-]*)\.ttl$/;

/**
 * The files that a viewer needs to see a photo in this library: its document, original and
 * thumbnail. The document names its files, and anyone who can edit it could change them, so only
 * this photo's own original and thumbnail count, never another photo's or another document.
 * Photos imported by reference (e.g. Google Photos) are not in the library and have none.
 */
export function photoFiles(
  root: string,
  item: string,
  photo: Pick<Photo, "contentUrl" | "thumbnailUrl">,
): string[] {
  const items = `${root}items/`;
  const id = item.startsWith(items) && ITEM.exec(item.slice(items.length))?.[1];
  if (!id) return [];
  const original = `${root}originals/${id}.`;
  return [
    item,
    ...(photo.contentUrl.startsWith(original) &&
    isOriginalExtension(photo.contentUrl.slice(original.length))
      ? [photo.contentUrl]
      : []),
    ...(photo.thumbnailUrl && thumbnailUrls(root, id).includes(photo.thumbnailUrl)
      ? [photo.thumbnailUrl]
      : []),
  ];
}

/**
 * The same files, found by their names among everything in the library's folders. It needs no
 * photo's document, so it also finds the files of a photo in the trash or one that can't be read.
 */
export function libraryFiles(root: string, urls: readonly string[]) {
  const stored = new Set(urls);
  const originals = new Map<string, string[]>();
  for (const url of urls) {
    if (!url.startsWith(`${root}originals/`)) continue;
    const name = url.slice(`${root}originals/`.length);
    const dot = name.lastIndexOf(".");
    if (dot > 0 && isOriginalExtension(name.slice(dot + 1)))
      originals.set(name.slice(0, dot), [...(originals.get(name.slice(0, dot)) ?? []), url]);
  }
  return (item: string): string[] => {
    const id = item.startsWith(`${root}items/`) && ITEM.exec(item.slice(`${root}items/`.length));
    if (!id) return [];
    const name = id[1] as string;
    return [item, ...(originals.get(name) ?? []), ...thumbnailUrls(root, name)].filter((url) =>
      stored.has(url),
    );
  };
}

/** A change of who can view some photos, to repeat on each of their files. */
export type AccessChange =
  | { readonly type: "person"; readonly webId: string; readonly view: boolean }
  | { readonly type: "link"; readonly view: boolean };

/** Someone who may now view the photos. */
export type NewShare = { type: "person"; webId: string } | { type: "link" };
function hasAccess(state: SharingState, change: NewShare): boolean {
  return change.type === "link"
    ? state.general.mode === "link"
    : state.people.some(({ webId }) => webId === change.webId);
}
/**
 * Repeats a new share on each file, several at a time. A file that already matches is left alone,
 * so a wider role given to it on purpose is never narrowed. Returns the files that could not be
 * changed; the others keep what they were given, and repeating the call finishes the rest.
 */
export async function giveAccess(
  files: readonly string[],
  changes: readonly NewShare[],
  adapter: () => SharingAdapter,
  progress: (done: number) => void = () => {},
  concurrency = 6,
): Promise<string[]> {
  const failed: string[] = [];
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, async () => {
      while (next < files.length) {
        const file = files[next++] as string;
        try {
          // One adapter for each file: an adapter runs its own writes one after another.
          const access = adapter();
          const state = await access.load(file, new AbortController().signal);
          for (const change of changes) {
            if (hasAccess(state, change)) continue;
            if (change.type === "person") await access.setPerson(file, change.webId, "viewer");
            else await access.setGeneral(file, { mode: "link", role: "viewer" });
          }
        } catch {
          failed.push(file);
        }
        progress(++done);
      }
    }),
  );
  return failed;
}

/**
 * Shares an album or a photo to view. `follow` makes the change to the album's or the photo's own
 * document and sees to the photos' files, however many there are.
 */
export class PhotoSharingAdapter implements SharingAdapter {
  readonly supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  constructor(
    private readonly target: string,
    private readonly access: SharingAdapter,
    /** What to call people whose access rules only hold an address. */
    private readonly names: () => Promise<ReadonlyMap<string, string>>,
    private readonly follow: (change: AccessChange, write: () => Promise<void>) => Promise<void>,
  ) {}
  private check(url: string) {
    if (url !== this.target) throw new ShareError("unsupported");
  }
  async load(url: string, signal: AbortSignal) {
    this.check(url);
    const [state, names] = await Promise.all([this.access.load(url, signal), this.names()]);
    return {
      ...state,
      people: state.people.map((person) => {
        const name = person.name ?? names.get(person.webId);
        return name ? { ...person, name } : person;
      }),
    };
  }
  async setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    options?: ShareWriteOptions & { expires?: Date; purpose?: string },
  ) {
    this.check(url);
    if (role !== null && role !== "viewer") throw new ShareError("unsupported");
    await this.follow({ type: "person", webId, view: role !== null }, () =>
      this.access.setPerson(url, webId, role, options),
    );
  }
  async setGeneral(url: string, general: SharingState["general"], options?: ShareWriteOptions) {
    this.check(url);
    if (general.mode === "link" && general.role !== "viewer") throw new ShareError("unsupported");
    if (general.mode !== "link" && general.mode !== "restricted")
      throw new ShareError("unsupported");
    await this.follow({ type: "link", view: general.mode === "link" }, () =>
      this.access.setGeneral(url, general, options),
    );
  }
}
