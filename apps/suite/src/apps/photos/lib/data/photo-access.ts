// AUTHORED-BY Claude Opus 5.6
import type { Photo } from "@jeswr/solid-photos";
import type {
  ShareRole,
  ShareWriteOptions,
  SharingAdapter,
  SharingState,
} from "../../../../shell/share/types";
import { ShareError } from "../../../../shell/share/types";

/** Upload's item, original and thumbnail names (see model/upload.ts and purgePhoto's check). */
const ITEM = /^([a-zA-Z0-9][a-zA-Z0-9_-]*)\.ttl$/;
const ORIGINAL = /^(jpg|png|webp|tif|heic|avif|mp4|mov|webm)$/;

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
    ORIGINAL.test(photo.contentUrl.slice(original.length))
      ? [photo.contentUrl]
      : []),
    ...(photo.thumbnailUrl === `${root}thumbs/${id}.webp` ? [photo.thumbnailUrl] : []),
  ];
}

/** A change of who can view some photos, to repeat on each of their files. */
export type AccessChange =
  | { readonly type: "person"; readonly webId: string; readonly view: boolean }
  | { readonly type: "link"; readonly view: boolean };

/** The changes that give the files everyone who can already open the album. */
export function existingAccess(state: SharingState): AccessChange[] {
  return [
    ...state.people
      .filter(({ role }) => role !== "owner")
      .map(({ webId }) => ({ type: "person" as const, webId, view: true })),
    ...(state.general.mode === "link" ? [{ type: "link" as const, view: true }] : []),
  ];
}
function hasAccess(state: SharingState, change: AccessChange): boolean {
  return change.type === "link"
    ? state.general.mode === "link"
    : state.people.some(({ webId }) => webId === change.webId);
}
/**
 * Repeats a change on each file, several at a time. A file that already matches is left alone,
 * so a wider role given to it on purpose is never narrowed. Returns the files that could not be
 * changed; the others keep what they were given, and repeating the call finishes the rest.
 */
export async function changeAccess(
  files: readonly string[],
  changes: readonly AccessChange[],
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
            if (hasAccess(state, change) === change.view) continue;
            const options = change.view ? {} : { narrowOnly: true };
            if (change.type === "person")
              await access.setPerson(file, change.webId, change.view ? "viewer" : null, options);
            else
              await access.setGeneral(
                file,
                change.view ? { mode: "link", role: "viewer" } : { mode: "restricted" },
                options,
              );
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
 * Shares an album or a photo to view. The dialog waits only for the album's or the photo's own
 * document; `onChange` then repeats the change on the photos' files, however many there are.
 */
export class PhotoSharingAdapter implements SharingAdapter {
  readonly supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  constructor(
    private readonly target: string,
    private readonly access: SharingAdapter,
    /** What to call people whose access rules only hold an address. */
    private readonly names: () => Promise<ReadonlyMap<string, string>>,
    private readonly onChange: (change: AccessChange) => void,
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
    await this.access.setPerson(url, webId, role, options);
    this.onChange({ type: "person", webId, view: role !== null });
  }
  async setGeneral(url: string, general: SharingState["general"], options?: ShareWriteOptions) {
    this.check(url);
    if (general.mode === "link" && general.role !== "viewer") throw new ShareError("unsupported");
    if (general.mode !== "link" && general.mode !== "restricted")
      throw new ShareError("unsupported");
    await this.access.setGeneral(url, general, options);
    this.onChange({ type: "link", view: general.mode === "link" });
  }
}
