// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Bringing files into the library, one or thousands. A file that can't be added never holds up
 * the others, and songs join the library in groups while the rest is still on its way.
 */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { mapConcurrent } from "@/lib/parallel";
import { LyricsError, parseLrc } from "../lyrics";
import { type SongDetails, songDetails } from "../metadata/details";
import type { AudioMetadata } from "../metadata/metadata";
import {
  type CoverImage,
  extractAudioCover,
  extractAudioLyrics,
  extractAudioMetadata,
} from "../metadata/metadata";
import { MusicWriteError } from "../model";
import { deleteUnused } from "./catalog";
import { loadLibrary, type MusicOwner, musicRoot, provision } from "./library";
import { usingMusicFiles } from "./media-use";
import {
  createMusicBinary,
  formats,
  linkOwnedSongs,
  OwnedRecordingConflictError,
  type OwnedSong,
  ownedId,
  SongIndex,
  UnconfirmedMusicBinary,
} from "./owned";

/** A song to add. Its bytes are only read when its turn comes. */
export interface MusicFile {
  /** Folders and name, as the person chose them. */
  readonly path: string;
  readonly type: string;
  /** Where the file already is in the pod: it is linked, not copied. */
  readonly url?: string;
  read(): Promise<ArrayBuffer>;
  /** What is known about the song without looking into the file, and comes before its tags. */
  readonly tags?: Partial<AudioMetadata>;
  /** The .lrc file beside it. */
  readonly lyrics?: (() => Promise<string | undefined>) | undefined;
  /** The picture of its folder, for a file that holds none. */
  readonly cover?: (() => Promise<CoverImage | undefined>) | undefined;
  /** It comes from a server, whose answer says why it can't be read. */
  readonly remote?: boolean;
  /** Its bytes are not needed any more. */
  release?(): void;
}
export type ImportProblem =
  | "unreadable"
  | "lyrics"
  | "conflict"
  | "offline"
  | "denied"
  | "unshared"
  | "full"
  | "failed";
/** Problems that every other file would meet as well. */
const STOPS: ReadonlySet<ImportProblem> = new Set(["offline", "denied", "unshared", "full"]);

export interface ImportFailure {
  readonly file: MusicFile;
  readonly problem: ImportProblem;
  readonly error: unknown;
}
export interface ImportOutcome {
  /** The library's identities for the songs that were added. */
  readonly added: readonly string[];
  /** The identities of songs that were there already. */
  readonly existing: readonly string[];
  readonly failed: readonly ImportFailure[];
  /** Files left behind when an upload stopped or the library refused it. */
  readonly retained?: readonly string[];
  /** Files that were not reached because the person stopped. */
  readonly left: readonly MusicFile[];
}
export interface ImportOptions {
  readonly fetch: typeof globalThis.fetch;
  readonly storage: string;
  readonly owner: MusicOwner;
  readonly signal?: AbortSignal | undefined;
  onProgress?(done: number, name: string): void;
  /** Runs a write to the library in turn with the person's other changes. */
  commit?(save: () => Promise<void>): Promise<void>;
  /** Told of each file before it is stored: it may be among the files of a deleted song. */
  needed?(urls: readonly string[]): Promise<void>;
}

const UPLOADS_AT_ONCE = 3;
/** New songs appear at least this often; a big folder is written in about this many groups. */
const COMMIT_AFTER_MS = 10_000;
const COMMITS = 20;
const COMMIT_AT_LEAST = 10;

class UnreadableFileError extends Error {}
/** Someone else's file that the person may not open, or not any more. */
export class NoLongerSharedError extends Error {}
export function importProblem(error: unknown): ImportProblem {
  if (error instanceof UnreadableFileError) return "unreadable";
  if (error instanceof NoLongerSharedError) return "unshared";
  if (error instanceof LyricsError) return "lyrics";
  if (error instanceof OwnedRecordingConflictError) return "conflict";
  // What a browser's fetch throws when there is no answer at all.
  if (error instanceof TypeError) return "offline";
  if (error instanceof MusicWriteError) {
    if (error.status === 0) return "offline";
    if (error.status === 401 || error.status === 403) return "denied";
    // Some servers answer a pod that has reached its limit as if the file were too large.
    if (error.status === 507 || error.status === 413) return "full";
  }
  return "failed";
}

const nameOf = (path: string) => path.split("/").at(-1) as string;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const pictureUrl = (base: string, type: CoverImage["type"]) =>
  `${base}-cover.${{ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type]}`;
async function coverFor(file: MusicFile, bytes: ArrayBuffer) {
  return (await extractAudioCover(bytes)) ?? file.cover?.();
}
const wordsType = "text/plain;charset=utf-8";
const wordsBytes = (text: string) => new TextEncoder().encode(text).buffer;
async function fileId(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}
async function readTags(file: MusicFile) {
  const bytes = await file.read().catch((error: unknown) => {
    // A local file that can't be read has gone or is not ours to open; a pod's answer says why.
    throw file.url || file.remote ? error : new UnreadableFileError();
  });
  const metadata = await extractAudioMetadata(bytes).catch(() => {
    throw new UnreadableFileError();
  });
  // Every playable file has a length, except some recordings that a browser made itself.
  if (!metadata.duration && !/webm|ogg/u.test(file.type)) throw new UnreadableFileError();
  return { ...metadata, ...file.tags };
}

interface FoundFile {
  readonly url: string;
  readonly type: string;
  readonly read: () => Promise<ArrayBuffer>;
}
/** A song whose files are in the pod, waiting for its place in the library. */
interface Uploaded {
  readonly file: MusicFile;
  readonly song: OwnedSong;
  /** Files that this import wrote, to take back if the library can't be changed. */
  readonly written: readonly [string, string][];
  /** Files that were there already, and what to store if they have gone meanwhile. */
  readonly found: readonly FoundFile[];
  /** Tells its doubles how it ended: with the song's identity, or the reason that it failed. */
  readonly claim: PromiseWithResolvers<string>;
}

export async function importMusic(
  files: readonly MusicFile[],
  options: ImportOptions,
): Promise<ImportOutcome> {
  const discard = new Map<string, string>();
  const retained = new Set<string>();
  const { storage, fetch } = options;
  const outcome = await usingMusicFiles(storage, () =>
    importSongs(files, options, discard, retained),
  );
  // One fresh read for the entire batch, after every successful song has
  // been published and our own reservation has been released.
  if (discard.size) {
    const files = [...discard.keys()];
    const remaining = await deleteUnused(
      fetch,
      storage,
      files,
      Object.fromEntries(discard),
      (url) => retained.add(url),
      options.owner,
    ).catch(() => files);
    for (const url of remaining) retained.add(url);
  }
  return { ...outcome, ...(retained.size && { retained: [...retained] }) };
}

async function importSongs(
  files: readonly MusicFile[],
  {
    fetch,
    storage,
    owner,
    signal,
    onProgress,
    commit = (save) => save(),
    needed = async () => {},
  }: ImportOptions,
  discarded: Map<string, string>,
  retained: Set<string>,
): Promise<ImportOutcome> {
  const index = new SongIndex(await loadLibrary(fetch, storage));
  const now = new Date();
  const added: string[] = [];
  const existing: string[] = [];
  const failed: ImportFailure[] = [];
  const left: MusicFile[] = [];
  const cancelled = new Error("Import stopped");
  const removeUnused = (written: readonly [string, string][]) => {
    for (const [url, version] of written) discarded.set(url, version);
  };
  /** Songs of this import by identity, and their doubles, which end the way the song does. */
  const claims = new Map<string, PromiseWithResolvers<string>>();
  const doubles: Promise<unknown>[] = [];
  /** Albums that have a picture, or are about to get one. */
  const covered = new Set<string>();
  let done = 0;
  let stopped: Omit<ImportFailure, "file"> | undefined;
  let provisioned: Promise<void> | undefined;
  const prepare = () => (provisioned ??= provision(fetch, storage, owner));
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  /** Only an exact, content-addressed match can be repaired with these bytes. */
  async function storeAgain(found: readonly FoundFile[], justVerified: boolean) {
    let repaired = false;
    for (const { url, type, read } of found) {
      const reply = await scoped(url, { method: "HEAD", cache: "no-store" }).catch(
        (error: unknown) => {
          // A byte-for-byte match was just seen. A lost HEAD reply alone doesn't undo that.
          if (justVerified) return undefined;
          throw error;
        },
      );
      if (!reply || reply.status === 200) continue;
      if (reply.status !== 404 && reply.status !== 410)
        throw new MusicWriteError(reply.status, reply.headers.get("etag"));
      await prepare();
      await createMusicBinary(fetch, storage, url, await read(), type, needed);
      repaired = true;
    }
    return repaired;
  }
  let waiting: Uploaded[] = [];
  let saving: Promise<void> = Promise.resolve();
  let committedAt = Date.now();

  /** Files in a row that were too large. One alone may be, but then a smaller one still fits. */
  let tooLarge = 0;
  const fail = (file: MusicFile, error: unknown) => {
    file.release?.();
    if (error === cancelled) {
      left.push(file);
      return;
    }
    const problem = importProblem(error);
    failed.push({ file, problem, error });
    if (error instanceof MusicWriteError && error.status === 413 && ++tooLarge < 2) return;
    if (STOPS.has(problem)) stopped ??= { problem, error };
  };
  /** Whether to go on with this file; if not, it is accounted for. */
  const goesOn = (file: MusicFile) => {
    if (signal?.aborted) left.push(file);
    else if (stopped) failed.push({ file, ...stopped });
    else return true;
    file.release?.();
    return false;
  };
  const discard = (songs: readonly Uploaded[]) =>
    removeUnused(songs.flatMap(({ written }) => written));
  const flush = () => {
    const songs = waiting;
    waiting = [];
    committedAt = Date.now();
    if (!songs.length) return;
    saving = saving.then(async () => {
      try {
        let linked: Awaited<ReturnType<typeof linkOwnedSongs>> = [];
        await commit(async () => {
          linked = await linkOwnedSongs(
            fetch,
            storage,
            songs.map(({ song }) => song),
          );
        });
        const refused: Uploaded[] = [];
        for (const [place, result] of linked.entries()) {
          const song = songs[place] as Uploaded;
          if (typeof result === "string") {
            // Until now nothing in the library named these, so another device may have deleted them.
            try {
              await storeAgain(song.found, true);
            } catch (error) {
              fail(song.file, error);
              song.claim.reject(error);
              continue;
            }
            added.push(result);
            song.claim.resolve(result);
          } else {
            refused.push(song);
            fail(song.file, result);
            song.claim.reject(result);
          }
        }
        discard(refused);
      } catch (error) {
        discard(songs);
        for (const { file, claim } of songs) {
          fail(file, error);
          claim.reject(error);
        }
      }
    });
  };

  async function upload(file: MusicFile, details: SongDetails): Promise<void> {
    const bytes = file.url ? undefined : await file.read();
    let lyrics = await file.lyrics?.();
    if (lyrics !== undefined) parseLrc(lyrics);
    else if (bytes)
      // Words in the file itself are a bonus: whatever is wrong with them, the song is still good.
      lyrics = await extractAudioLyrics(bytes)
        .then((text) => {
          if (text) parseLrc(text);
          return text;
        })
        .catch(() => undefined);
    const ending = formats[file.type] as string;
    const base = `${musicRoot(storage)}files/${bytes ? await fileId(bytes) : ""}`;
    const contentUrl = file.url ?? `${base}.${ending}`;
    const known = index.song(contentUrl, details);
    const pending = known && claims.get(known.id);
    if (pending) {
      doubles.push(
        pending.promise.then(
          (id) => existing.push(id),
          (error) => fail(file, error),
        ),
      );
      return;
    }
    if (known?.contentUrl && (!bytes || known.contentUrl !== contentUrl)) {
      existing.push(known.id);
      return;
    }
    const targetId = known?.id ?? ownedId(storage, contentUrl);
    // From here on another copy of this song in the same folder is a double.
    if (!known?.contentUrl) index.claim(targetId, { contentUrl, details });
    const claim = Promise.withResolvers<string>();
    claim.promise.catch(() => {});
    claims.set(targetId, claim);
    try {
      if (known?.contentUrl && bytes) {
        // Linking the song may have succeeded even though putting its file back failed.
        const linked: FoundFile[] = [{ url: contentUrl, type: file.type, read: async () => bytes }];
        const image = known.albumId && index.albumById(known.albumId)?.imageUrl;
        if (image?.startsWith(`${base}-cover.`)) {
          const cover = await coverFor(file, bytes);
          if (cover && pictureUrl(base, cover.type) === image) {
            const read = async () => cover.bytes.buffer;
            linked.push({ url: image, type: cover.type, read });
          }
        }
        if (lyrics !== undefined && known.lyricsUrl === `${base}.lrc`) {
          const text = lyrics;
          linked.push({
            url: known.lyricsUrl,
            type: wordsType,
            read: async () => wordsBytes(text),
          });
        }
        const repaired = await storeAgain(linked, false);
        (repaired ? added : existing).push(known.id);
        claim.resolve(known.id);
        return;
      }
      const stored = await store();
      tooLarge = 0;
      // Asked for only now: a group can have left while this file was on its way.
      waiting.push({ ...stored, file, claim });
    } catch (error) {
      claim.reject(error);
      throw error;
    }
    if (
      waiting.length >= Math.max(COMMIT_AT_LEAST, files.length / COMMITS) ||
      Date.now() - committedAt > COMMIT_AFTER_MS
    )
      flush();
    async function store() {
      await prepare();
      const written: [string, string][] = [];
      const found: FoundFile[] = [];
      const write = async (
        url: string,
        body: ArrayBuffer,
        type: string,
        read: FoundFile["read"] = async () => body,
      ) => {
        let version = "";
        const created = await createMusicBinary(fetch, storage, url, body, type, needed, (etag) => {
          version = etag;
        }).catch((error: unknown) => {
          if (error instanceof UnconfirmedMusicBinary) {
            retained.add(url);
            if (signal?.aborted) throw cancelled;
          }
          throw error;
        });
        if (created) written.push([url, version]);
        else found.push({ url, type, read });
        if (signal?.aborted) throw cancelled;
      };
      const album = known?.albumId ?? `${details.albumArtist}\u0000${details.album}`;
      const wanted =
        bytes &&
        !covered.has(album) &&
        !(known?.albumId ? index.albumById(known.albumId) : index.album(details))?.imageUrl;
      let coverUrl: string | undefined;
      let lyricsUrl: string | undefined;
      if (wanted) covered.add(album);
      try {
        if (bytes) await write(contentUrl, bytes, file.type, () => file.read());
        const cover = wanted ? await coverFor(file, bytes) : undefined;
        if (cover) {
          coverUrl = pictureUrl(base, cover.type);
          await write(coverUrl, cover.bytes.buffer, cover.type);
        } else if (wanted) covered.delete(album);
        if (bytes && lyrics !== undefined && !known?.lyricsUrl) {
          lyricsUrl = `${base}.lrc`;
          await write(lyricsUrl, wordsBytes(lyrics), wordsType);
        }
      } catch (error) {
        if (wanted) covered.delete(album);
        removeUnused(written);
        throw error;
      }
      return {
        song: { contentUrl, details, coverUrl, lyricsUrl, targetId, added: now },
        written,
        found,
      };
    }
  }

  // Tags are read a folder at a time, because the songs of an album explain each other.
  const order = new Map(files.map((file, index) => [file, index]));
  const asChosen = (a: { file: MusicFile }, b: { file: MusicFile }) =>
    (order.get(a.file) as number) - (order.get(b.file) as number);
  const byFolder = Map.groupBy(files, ({ path }) => albumFolder(path));
  for (const group of byFolder.values()) {
    const tagged: { file: MusicFile; metadata: Awaited<ReturnType<typeof readTags>> }[] = [];
    await mapConcurrent(
      group,
      async (file) => {
        if (!goesOn(file)) return;
        try {
          tagged.push({ file, metadata: await readTags(file) });
        } catch (error) {
          fail(file, error);
          onProgress?.(++done, nameOf(file.path));
        }
      },
      UPLOADS_AT_ONCE,
    );
    tagged.sort(asChosen);
    const details = songDetails(
      tagged.map(({ file, metadata }) => ({ path: file.path, metadata })),
    );
    const queue = tagged.map(({ file }, place) => [file, details[place] as SongDetails] as const);
    await Promise.all(
      Array.from({ length: Math.min(UPLOADS_AT_ONCE, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const [file, song] = next;
          if (!goesOn(file)) continue;
          try {
            await upload(file, song);
          } catch (error) {
            fail(file, error);
          }
          onProgress?.(++done, nameOf(file.path));
        }
      }),
    );
  }
  flush();
  await saving;
  await Promise.all(doubles);
  // Concurrent reads and repairs can finish in either order. Retry in the order chosen.
  failed.sort(asChosen);
  return { added, existing, failed, left };
}

/** The folder of an album, whose discs can have folders of their own. */
function albumFolder(path: string): string {
  return folderOf(path).replace(/(^|\/)(?:disc|disk|cd)\s*\d+[^/]*\/$/iu, "$1");
}
