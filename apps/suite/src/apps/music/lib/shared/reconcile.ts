// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
import { ShownError } from "../errors";
import { MusicWriteError } from "../model";
import { serializeMusic } from "../model/rdf";
import { sharedFile, sharedFolder } from "./address";
import { goneStatus, ListConflictError, openFolder, type SharedFolder } from "./folder";
import type { SharedLink, SharingStore } from "./links";
import { filesOf, fingerprintOf, type SharedList, type SharedSong, writeList } from "./list";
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
  readonly needed?: ((urls: readonly string[]) => Promise<void>) | undefined;
  readonly fetch: typeof globalThis.fetch;
  readonly storage: string;
  readonly links: SharingStore;
  readonly signal?: AbortSignal | undefined;
  /** Only takes out what has left the list, and copies nothing. */
  readonly onlyRemove?: boolean;
  readonly onProgress?: (progress: SharedProgress) => void;
}
export type SharingOwner = MusicOwner;

const AT_ONCE = 3;
/** So many copies that leave a folder are written down; `sweep` finds others if this page closes. */
const ANNOUNCED = 1_000;
/** The description is written after this many songs, or this long, so that people can start. */
const SONGS_AT_LEAST = 9;
const AT_MOST_MS = 12_000;
/** A long list has a large description, which is written after a part of the songs instead. */
const PART = 0.05;
const LONG_LIST = 500;
const LONG_AT_MOST_MS = 60_000;
/** What every reader of a description accepts, with room to spare. */
const MAX_DESCRIPTION = 15 * 1024 * 1024;
/** Fewer songs than this always fit. */
const MAY_BE_TOO_LONG = 500;
const ROUNDS = 12;
/** Copies that nothing named within this time were left by a page that closed. */
const ABANDONED_MS = 60 * 60_000;
/** The same where only this device's clock is known, which may be wrong by hours. */
const SURELY_ABANDONED_MS = 24 * 60 * 60_000;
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

/** Copies that this page has seen leave each folder, in case that could not be written down. */
const seen = new Map<string, Set<string>>();
function leavingFrom(folder: string, written: readonly string[] = []): Set<string> {
  const names = seen.get(folder) ?? new Set<string>();
  // Never anything but a file directly inside the folder.
  for (const name of written) if (sharedFile(folder, `${folder}${name}`) === name) names.add(name);
  seen.set(folder, names);
  return names;
}

/** Says so when the description would be larger than what others can read. */
export async function assertFits(folder: string, list: SharedList): Promise<void> {
  // The names of the copies, which all have this length.
  const copy = (original: string | undefined) => original && `${"a".repeat(57)}.mp3`;
  const songs = list.songs.map((song) => withFiles(song, copy));
  const albums = list.albums.map(({ cover: _, ...album }) => album);
  const text = await serializeMusic(writeList(folder, { ...list, songs, albums }));
  if (new Blob([text]).size > MAX_DESCRIPTION)
    throw new ShownError(
      `This ${list.kind} is too long to share. Share it in parts, as playlists with fewer songs.`,
    );
}

export async function reconcile(
  id: string,
  {
    fetch,
    storage,
    links,
    signal,
    onlyRemove = false,
    onProgress,
    needed = async () => {},
  }: ReconcileOptions,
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
    if (wanted.list.songs.length > MAY_BE_TOO_LONG) await assertFits(folder.url, wanted.list);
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
    let paused = onlyRemove || link.paused;
    const leaving = leavingFrom(folder.url, link.leaving);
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
    /** Written down first, so that whoever comes next deletes these if this page closes. */
    const announce = (names: readonly string[]) =>
      links.change(id, (now) => {
        const all = new Set([...(now?.leaving ?? []), ...names]);
        const leaving = new Set([...all].slice(0, ANNOUNCED));
        return now?.folder === link.folder && leaving.size > (now.leaving?.length ?? 0)
          ? { ...now, leaving: [...leaving] }
          : undefined;
      });
    /** Deletes what is no longer named, also for a page that closed before it could. */
    async function takeOut(): Promise<void> {
      const kept = filesOf(stored.list);
      const names = [...leaving].filter((name) => !kept.has(name));
      if (!names.length) return;
      const left: string[] = [];
      let failure: unknown;
      await mapConcurrent(names, (name) =>
        folder.remove(`${folder.url}${name}`).then(
          () => void left.push(name),
          (error: unknown) => {
            failure ??= error;
          },
        ),
      );
      for (const name of left) leaving.delete(name);
      if (left.length)
        await links
          .change(id, (now) => {
            if (!now?.leaving?.some((name) => left.includes(name))) return undefined;
            const { leaving: _, ...others } = now;
            const rest = now.leaving.filter((name) => !left.includes(name));
            return rest.length ? { ...others, leaving: rest } : others;
          })
          .catch(() => {
            // Asking for them once more does no harm.
          });
      if (failure !== undefined) throw failure;
    }
    /** Names what has been copied, then deletes what is no longer named. */
    async function commit(written: readonly string[]): Promise<void> {
      const next = described();
      if (!stored.list || fingerprintOf(next) !== fingerprintOf(stored.list)) {
        const named = filesOf(next);
        const gone = [...filesOf(stored.list)].filter((name) => !named.has(name));
        // Also when the answer gets lost: it may have been saved.
        for (const name of gone) leaving.add(name);
        // A pod that is too full to write this down may still take the shorter description.
        if (gone.length) await announce(gone).catch(() => {});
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
      await takeOut();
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
    const long = wanted.songs.length > LONG_LIST;
    const atMost = long ? LONG_AT_MOST_MS : AT_MOST_MS;
    let next = 0;
    while (next < waiting.length && !paused && !signal?.aborted) {
      const started = Date.now();
      const from = next;
      // The first songs can be played soon, however long the list is.
      const songs = from ? Math.max(SONGS_AT_LEAST, waiting.length * PART) : SONGS_AT_LEAST;
      const written: string[] = [];
      let failure: unknown;
      while (
        next < waiting.length &&
        !signal?.aborted &&
        failure === undefined &&
        next - from < songs &&
        Date.now() - started < atMost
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
      const now = await current();
      if (late || !now) {
        await discard(folder, written);
        // The next round finds out what has become of the list.
        throw new ListConflictError();
      }
      // Stopped in another tab, or on another device.
      paused = now.paused;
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
    if (response.status !== 200) throw new MusicWriteError(response.status, null);
    const stored = (response.headers.get("content-type") ?? "").split(";")[0] as string;
    const type = copyType(role, original, stored.trim().toLowerCase());
    if (!type) {
      absent.add(original);
      await response.body?.cancel();
      return undefined;
    }
    const name = `${prefix}-${crypto.randomUUID().replaceAll("-", "")}.${type[1]}`;
    const body = await response.blob();
    await needed([folder.url + name]);
    await folder.put(name, body, type[0], signal);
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
  const time = folder.serverTime();
  const [now, limit] = time ? [time, ABANDONED_MS] : [Date.now(), SURELY_ABANDONED_MS];
  const old = [...before].filter(([, written]) => written && now - written.getTime() > limit);
  if (!old.length) return;
  const named = filesOf((await folder.description()).list);
  await discard(
    folder,
    old.flatMap(([name]) => (named.has(name) ? [] : name)),
  );
}

/**
 * Whether the folder already holds what the library now says and nothing else, from two small
 * reads: a page that closed may have left copies there, and copies can go missing.
 */
export async function matches(
  fetch: typeof globalThis.fetch,
  storage: string,
  link: SharedLink,
  wanted: SharedList,
): Promise<boolean> {
  const folder = openFolder(fetch, sharedFolder(storage, link.folder));
  const { list } = await folder.description();
  if (!list || link.leaving) return false;
  const files = await folder.files();
  const names = filesOf(list);
  if (!files || files.size !== names.size || [...names].some((name) => !files.has(name)))
    return false;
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
