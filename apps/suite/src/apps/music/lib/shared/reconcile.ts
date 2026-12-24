// AUTHORED-BY Claude Opus 5.6
/**
 * Makes a shared folder match its playlist or album. It can run at any time, stop at any moment
 * and run on several devices at once:
 * - a copy gets a name that is used once, so nobody else's cleaning up can touch it;
 * - the description names a file only when it is there, and is only replaced as it was read;
 * - a file is deleted only after the stored description has stopped naming it.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { mapConcurrent } from "@/lib/parallel";
import { loadLibrary, type MusicOwner } from "../data/library";
import { audioType, formats } from "../data/owned";
import { MusicWriteError } from "../model";
import { sharedFolder } from "./address";
import { goneStatus, ListConflictError, openFolder, type SharedFolder } from "./folder";
import type { SharedLink, SharingStore } from "./links";
import { filesOf, fingerprintOf, type SharedList, type SharedSong } from "./list";
import { keyed, wantedList } from "./wanted";

export interface SharedProgress {
  /** Songs that people can play now, of all songs in the list. */
  readonly done: number;
  readonly total: number;
}
export interface ReconcileOutcome {
  /** ended: it is no longer shared. unfilled: its folder has gone. removed: the list has gone. */
  readonly state: "complete" | "stopped" | "ended" | "unfilled" | "removed";
  /** Songs whose own file could not be found, so there was nothing to copy. */
  readonly missing: number;
  readonly progress?: SharedProgress;
}
export interface ReconcileOptions {
  readonly fetch: typeof globalThis.fetch;
  readonly storage: string;
  readonly links: SharingStore;
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: (progress: SharedProgress) => void;
}
export type SharingOwner = MusicOwner;

const AT_ONCE = 3;
/** The description is written after this many songs, or this long, so that people can start. */
const SONGS_AT_LEAST = 9;
const AT_MOST_MS = 12_000;
const ROUNDS = 12;
/** Copies that nothing named within this time were left by a page that closed. */
const ABANDONED_MS = 60 * 60_000;
/** After a long sleep another device may have taken this one's copies for abandoned. */
const TRUSTED_MS = 20 * 60_000;

const IMAGES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
};
type Role = "audio" | "cover" | "lyrics";
/** The type a copy is stored with and the ending of its name; undefined is not copied. */
function copyType(role: Role, url: string, stored: string): [string, string] | undefined {
  if (role === "lyrics") return ["text/plain", "lrc"];
  if (role === "cover") return IMAGES[stored] ? [stored, IMAGES[stored]] : undefined;
  const type = audioType(new URL(url).pathname, stored);
  return type ? [type, formats[type] as string] : undefined;
}

/** Copies that this page has seen the description give up, in case deleting them failed. */
const given = new Set<string>();

export async function reconcile(
  id: string,
  { fetch, storage, links, signal, onProgress }: ReconcileOptions,
): Promise<ReconcileOutcome> {
  const originals = createPodScopedFetch(storage, { fetch });
  const absent = new Set<string>();
  let conflicts = 0;
  const current = async (): Promise<SharedLink | undefined> => {
    const link = (await links.load()).lists[id];
    return link?.active && link.ready && !link.ending ? link : undefined;
  };
  for (let rounds = 1; ; ) {
    const link = await current();
    if (!link) return { state: "ended", missing: 0 };
    const folder = openFolder(fetch, sharedFolder(storage, link.folder));
    const stored = await folder.description();
    const there = await folder.files();
    if (!there) return { state: "unfilled", missing: 0 };
    // Read after the description, so that it is at least as new. A library that can't be read
    // completely throws here: a song that failed to load must not look like one that was removed.
    const library = await loadLibrary(fetch, storage);
    const wanted = await wantedList(library, storage, id, link.key);
    if (!wanted) return { state: "removed", missing: 0 };
    try {
      const run = await fill(folder, stored, there, wanted.list, link);
      const { missing, progress } = run;
      if (run.stopped) return { state: "stopped", missing, progress };
      // The library may have changed meanwhile, so it is compared once more.
      if (run.changed && rounds++ < ROUNDS) continue;
      // Whatever it can't delete now is found again another time.
      await sweep(folder, there).catch(() => {});
      return { state: "complete", missing, progress };
    } catch (error) {
      if (!(error instanceof ListConflictError) || ++conflicts > ROUNDS) throw error;
      // Two devices that copy at once take turns instead of getting in each other's way.
      await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 400));
    }
  }

  async function fill(
    folder: SharedFolder,
    former: StoredState,
    there: ReadonlyMap<string, unknown>,
    wanted: SharedList,
    link: SharedLink,
  ) {
    let stored = former;
    let changed = false;
    /** The copy of each original, by the beginning of its name. */
    const copies = new Map<string, string>();
    for (const name of filesOf(stored.list))
      if (there.has(name)) copies.set(name.slice(0, name.indexOf("-")), name);
    const prefixes = new Map<string, string>();
    for (const original of filesOf(wanted)) prefixes.set(original, await keyed(link.key, original));
    const prefixOf = (original: string) => prefixes.get(original) as string;
    const copyOf = (original: string | undefined) =>
      original === undefined ? undefined : copies.get(prefixOf(original));
    /** The list as far as its files are in the folder. */
    const described = (): SharedList => ({
      ...wanted,
      songs: wanted.songs.map((song) => withFiles(song, copyOf)),
      albums: wanted.albums.map(({ cover, ...album }) => {
        const copy = copyOf(cover);
        return copy ? { ...album, cover: copy } : album;
      }),
    });
    const progress = (): SharedProgress => ({
      done: wanted.songs.filter(({ audio }) => copyOf(audio)).length,
      total: wanted.songs.length,
    });
    /** Names what has been copied, then deletes what is no longer named. */
    async function commit(written: readonly string[]): Promise<void> {
      const next = described();
      if (!stored.list || fingerprintOf(next) !== fingerprintOf(stored.list)) {
        const named = filesOf(next);
        // Also when the answer gets lost: it may have been saved.
        for (const name of filesOf(stored.list))
          if (!named.has(name)) given.add(`${folder.url}${name}`);
        try {
          stored = await folder.describe(next, stored);
        } catch (error) {
          // Someone else's description stands, and it doesn't name these.
          if (error instanceof ListConflictError) await discard(folder, written);
          throw error;
        }
        changed = true;
        conflicts = 0;
      }
      onProgress?.(progress());
      const kept = filesOf(stored.list);
      for (const url of given) {
        if (!url.startsWith(folder.url) || kept.has(url.slice(folder.url.length))) continue;
        await folder.remove(url);
        given.delete(url);
      }
    }

    // Songs that left the list go first, and the new order shows before anything is copied.
    await commit([]);
    const files = ({ audio, cover, lyrics, album }: SharedSong) => {
      const albumCover = wanted.albums.find(({ key }) => key === album)?.cover;
      return (
        [
          ["audio", audio],
          ["cover", cover],
          ["cover", albumCover],
          ["lyrics", lyrics],
        ] as const
      )
        .flatMap(([role, original]) => (original ? [{ role, original }] : []))
        .filter(({ original }) => !copyOf(original) && !absent.has(original));
    };
    const byKey = new Map(wanted.songs.map((song) => [song.key, song]));
    const waiting = [...new Set(wanted.order)]
      .map((key) => byKey.get(key) as SharedSong)
      .filter((song) => files(song).length);
    const missing = () => wanted.songs.filter(({ audio }) => absent.has(audio as string)).length;
    let next = 0;
    while (next < waiting.length && !link.paused && !signal?.aborted) {
      const started = Date.now();
      const from = next;
      const written: string[] = [];
      let failure: unknown;
      while (
        next < waiting.length &&
        !signal?.aborted &&
        failure === undefined &&
        next - from < SONGS_AT_LEAST &&
        Date.now() - started < AT_MOST_MS
      ) {
        const group = waiting.slice(next, next + AT_ONCE);
        const wantedFiles = new Map(
          group.flatMap(files).map((file) => [file.original, file] as const),
        );
        await mapConcurrent(
          [...wantedFiles.values()],
          async ({ role, original }) => {
            const prefix = prefixOf(original);
            const name = await copy(folder, role, original, prefix);
            if (!name) return;
            written.push(name);
            copies.set(prefix, name);
          },
          AT_ONCE,
        ).catch((error: unknown) => {
          // What did arrive is still named below, so it is there when this is tried again.
          failure = error;
        });
        next += group.length;
      }
      const late = Date.now() - started > TRUSTED_MS;
      if (late || !(await current())) {
        await discard(folder, written);
        // The next round finds out what has become of the list.
        throw new ListConflictError();
      }
      await commit(written);
      if (failure !== undefined && !signal?.aborted) throw failure;
    }
    const stopped = next < waiting.length || Boolean(signal?.aborted && !complete());
    return { changed, stopped, missing: missing(), progress: progress() };

    function complete() {
      return waiting.every((song) => !files(song).length);
    }
  }

  /** One file under a name of its own, or undefined when there is nothing to copy. */
  async function copy(
    folder: SharedFolder,
    role: Role,
    original: string,
    prefix: string,
  ): Promise<string | undefined> {
    const response = await originals(original, signal ? { signal } : {});
    if (goneStatus(response.status)) {
      absent.add(original);
      return undefined;
    }
    if (!response.ok) throw new MusicWriteError(response.status, null);
    const stored = (response.headers.get("content-type") ?? "").split(";")[0] as string;
    const type = copyType(role, original, stored.trim().toLowerCase());
    if (!type) {
      absent.add(original);
      await response.body?.cancel();
      return undefined;
    }
    const name = `${prefix}-${crypto.randomUUID().replaceAll("-", "")}.${type[1]}`;
    await folder.put(name, await response.blob(), type[0], signal);
    return name;
  }
}
type StoredState = Awaited<ReturnType<SharedFolder["description"]>>;

function withFiles(
  { audio, cover, lyrics, ...song }: SharedSong,
  copyOf: (original: string | undefined) => string | undefined,
): SharedSong {
  const files = Object.entries({
    audio: copyOf(audio),
    cover: copyOf(cover),
    lyrics: copyOf(lyrics),
  }).filter(([, name]) => name);
  return { ...song, ...Object.fromEntries(files) };
}
/** Best effort: whatever stays behind is found by `sweep`. */
async function discard(folder: SharedFolder, names: readonly string[]): Promise<void> {
  await Promise.allSettled(names.map((name) => folder.remove(`${folder.url}${name}`)));
}
/** Deletes what a page that closed too early left in the folder. */
async function sweep(
  folder: SharedFolder,
  before: ReadonlyMap<string, Date | undefined>,
): Promise<void> {
  const old = [...before].filter(
    ([, written]) => written && Date.now() - written.getTime() > ABANDONED_MS,
  );
  if (!old.length) return;
  const named = filesOf((await folder.description()).list);
  await discard(
    folder,
    old.flatMap(([name]) => (named.has(name) ? [] : name)),
  );
}

/** Whether the folder already says what the library now says, from one small read. */
export async function matches(
  fetch: typeof globalThis.fetch,
  storage: string,
  link: SharedLink,
  wanted: SharedList,
): Promise<boolean> {
  const { list } = await openFolder(fetch, sharedFolder(storage, link.folder)).description();
  if (!list) return false;
  const named = async (original: string | undefined, name: string | undefined) =>
    original === undefined
      ? name === undefined
      : name?.startsWith(`${await keyed(link.key, original)}-`) === true;
  const songs = new Map(list.songs.map((song) => [song.key, song]));
  for (const { key, audio, cover, lyrics } of wanted.songs) {
    const song = songs.get(key);
    if (
      !song ||
      !(await named(audio, song.audio)) ||
      !(await named(cover, song.cover)) ||
      !(await named(lyrics, song.lyrics))
    )
      return false;
  }
  const bare = (from: SharedList): SharedList => ({
    ...from,
    songs: from.songs.map((song) => withFiles(song, () => undefined)),
    albums: from.albums.map(({ cover: _, ...album }) => album),
  });
  return fingerprintOf(bare(list)) === fingerprintOf(bare(wanted));
}
