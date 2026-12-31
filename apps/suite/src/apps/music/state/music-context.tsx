// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { UNDO_MS, undoHovered } from "@/apps/bookmarks/state/undo-window";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { reportUnsaved, type Unsaved } from "@/shell/lib/unsaved";
import { ensureSample } from "../demo/sample";
import {
  type AlbumDetails,
  editAlbum,
  editTrack,
  removeTracks,
  renameArtist,
  type TrackDetails,
} from "../lib/data/catalog";
import { loadHistory } from "../lib/data/history";
import { type ImportOutcome, importMusic, importProblem, type MusicFile } from "../lib/data/import";
import {
  type Library,
  loadLibrary,
  type MusicReadFailure,
  type MusicTrack,
  musicRoot,
  provision,
} from "../lib/data/library";
import { LikedSyncPendingError, retryLikedSync, setLiked } from "../lib/data/liked";
import {
  type DriveAudio,
  listDriveAudio,
  OwnedRecordingConflictError,
  readDriveAudio,
} from "../lib/data/owned";
import {
  createPlaylist,
  deletePlaylist,
  editedTracks,
  editPlaylist,
  listPlaylists,
  type MusicPlaylist,
  type PlaylistEdit,
} from "../lib/data/playlists";
import { type PreferencesSnapshot, preferencesStore } from "../lib/data/preferences";
import { type ScrobblePlan, saveScrobbles } from "../lib/data/scrobbles";
import { ShownError } from "../lib/errors";
import { type MusicDocument, MusicWriteError, type Playback } from "../lib/model";
import { sharedRoot } from "../lib/shared/address";
import { sharingStore } from "../lib/shared/links";
import { moveSharing } from "../lib/shared/sharing";
import { type SavedSmartPlaylist, type SmartSnapshot, smartStore } from "../lib/smart/saved";
import { type Added, type Adding, createAddingStore } from "../playback/adding";
import { PlaybackContext } from "../playback/store";
import { useDownloads } from "./downloads-context";
import type { TrashItem } from "./trash/item";
import { musicTrash, trashProblem } from "./trash/storage";
import { deletedFiles } from "./unfinished";

export interface MusicSnapshot {
  library: Library;
  playlists: MusicPlaylist[];
  history: Playback[];
  preferences: PreferencesSnapshot;
  /** Missing when they could not be read, so that a save cannot replace what is there. */
  smart?: SmartSnapshot | undefined;
  failures?: MusicReadFailure[];
  libraryError?: unknown;
  /** Read from this device's copy: only songs that are downloaded can be played. */
  offline?: boolean;
  /** Some of it is from this device's copy, so it can't say that a song is gone. */
  copied?: boolean;
  /** The files of the songs that are kept on this device. */
  downloaded?: ReadonlyMap<string, number>;
}
/** Without a connection, only what is on this device can be played. */
function withDownloads(snapshot: MusicSnapshot, kept: ReadonlyMap<string, number>): MusicSnapshot {
  if (!snapshot.offline) return kept.size ? { ...snapshot, downloaded: kept } : snapshot;
  const { library } = snapshot;
  const here = <T extends { contentUrl?: string | undefined }>(tracks: readonly T[]) =>
    tracks.map((track) =>
      track.contentUrl && !kept.has(track.contentUrl) ? { ...track, contentUrl: undefined } : track,
    );
  return {
    ...snapshot,
    downloaded: kept,
    library: {
      ...library,
      tracks: here(library.tracks),
      albums: library.albums.map((album) => ({
        ...album,
        tracks: here(album.tracks as MusicTrack[]),
      })),
      artists: library.artists.map((artist) => ({ ...artist, tracks: here(artist.tracks) })),
    },
  };
}
type Patch = (snapshot: MusicSnapshot) => MusicSnapshot;
type Work = (current: MusicSnapshot) => Promise<ConfirmedWrite> | Promise<void>;
type ConfirmedWrite = { apply: Patch; document?: Pick<MusicDocument, "url" | "etag"> };
/** What a change is about, for someone who has left Music when it fails. */
interface Subject extends Pick<Unsaved, "what" | "act"> {
  id: string;
  /** Which part of it `seen` reads, where a song's changes read different ones. */
  part?: "liked" | "details";
  /** Its content, compared before another try so that a newer change is never replaced. */
  seen: (snapshot: MusicSnapshot) => unknown;
  /** Whether an earlier try got there after all. Default: `seen` is what the change makes it. */
  there?: (snapshot: MusicSnapshot) => boolean;
}
const shownPlaylist = ({ name, description, tracks }: MusicPlaylist) => [name, description, tracks];
const playlistContent = (id: string) => (snapshot: MusicSnapshot) => {
  const found = snapshot.playlists.find((playlist) => playlist.id === id);
  return found && shownPlaylist(found);
};
/** What someone sees of these songs. A deletion takes only songs that still look like this. */
const shownSongs = (snapshot: MusicSnapshot | undefined, ids: ReadonlySet<string>) =>
  JSON.stringify(
    snapshot?.library.tracks.flatMap(({ id, title, artist, albumTitle }) =>
      ids.has(id) ? [[id, title, artist, albumTitle]] : [],
    ),
  );
type State = {
  status: "loading" | "ready" | "empty" | "error";
  snapshot?: MusicSnapshot;
  error?: unknown;
};
interface MusicContextValue extends State {
  saving: boolean;
  notice: string;
  refresh(): Promise<void>;
  like(id: string, loved: boolean): void;
  create(
    name: string,
    description: string,
    tracks?: readonly string[],
  ): Promise<string | undefined>;
  /** Whether the change was saved. A failure has already been shown. */
  edit(playlist: MusicPlaylist, edit: PlaylistEdit): Promise<boolean>;
  /** Takes the songs at these positions out of a playlist; the answer puts them back. */
  takeOut(playlist: MusicPlaylist, positions: readonly number[]): Promise<Undo | undefined>;
  /** Deletes at once; the answer puts the playlist back. */
  remove(playlist: MusicPlaylist): Promise<Undo | undefined>;
  artwork(enabled: boolean): void;
  /** Replace, add or (with only an id) delete a smart playlist. */
  saveSmart(
    playlist: SavedSmartPlaylist | { id: string },
    archived?: (item: TrashItem) => void,
  ): Promise<boolean>;
  readTrash: ReturnType<typeof musicTrash>["list"];
  restore(item: TrashItem): Promise<boolean>;
  editTrack(id: string, details: TrackDetails): Promise<boolean>;
  /** Answers with the album's identity, which is another one when two albums became one. */
  editAlbum(id: string, details: AlbumDetails): Promise<string | undefined>;
  renameArtist(id: string, name: string): Promise<boolean>;
  /** Deletes songs. Their files go once Undo is no longer offered. */
  removeTracks(ids: readonly string[]): Promise<DeletedSongs | undefined>;
  /** The pod storage root Music reads and writes. */
  storage: string;
  /** Saves imported listens, then reloads Music so they appear. */
  importListens(
    plan: ScrobblePlan,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ added: number; existing: number }>;
  /** Songs on their way into the library. */
  adding: Adding | undefined;
  /** How the last addition ended, until the next begins. */
  added: Added | undefined;
  /** Adds files one after another; the answer says how it went, file by file. */
  addFiles(files: readonly MusicFile[], unsupported?: readonly string[]): Promise<Added>;
  /** Leaves out the files that are not being added yet. */
  stopAdding(): void;
  /** The last addition ended elsewhere in the suite, and the person asked how. */
  showResult: boolean;
  /** Shows how the last addition ended as soon as Music is open again. */
  showWhenOpened(): void;
  /** Requests that also work after Music has closed, for songs that are being added. */
  lastingFetch: typeof globalThis.fetch;
  needed(urls: readonly string[]): Promise<void>;
  driveFiles(): Promise<DriveAudio[]>;
  readDrive(url: string): Promise<ArrayBuffer>;
  older(): Promise<void>;
  olderLoading: boolean;
  olderError: boolean;
}
/** Takes a change back. It rejects when that could not be saved. */
export type Undo = () => Promise<void>;
export interface DeletedSongs {
  /** Puts the songs back as they were. */
  readonly undo: Undo;
  /** Undo is being offered. `ended` is told when it has become too late for it. */
  offered(ended: () => void): void;
  /** Albums that went with their last song. */
  readonly albums: readonly string[];
}
/** The demo's music. Without a connection it can't be asked for, and what this device keeps is read. */
const prepared = (session: PodSession, needed: MusicContextValue["needed"]) =>
  ensureSample(session, undefined, needed).catch((error: unknown) => {
    if (!(error instanceof TypeError)) throw error;
  });
const Context = createContext<MusicContextValue | undefined>(undefined);
const LIKED_LATER = "Your Liked songs are saved. Other apps may show the earlier list for a while.";
const named = (kind: string, name: string | undefined) => (name ? `${kind} ${name}` : kind);
export function optimisticPlaylist(
  snapshot: MusicSnapshot,
  id: string,
  edit: PlaylistEdit,
): MusicSnapshot {
  return {
    ...snapshot,
    playlists: snapshot.playlists.map((playlist) => {
      if (playlist.id !== id) return playlist;
      if (edit.kind === "rename")
        return {
          ...playlist,
          ...(edit.name !== undefined ? { name: edit.name.trim() } : {}),
          ...(edit.description !== undefined ? { description: edit.description.trim() } : {}),
        };
      if (edit.kind !== "move") return { ...playlist, tracks: editedTracks(playlist.tracks, edit) };
      const tracks = [...playlist.tracks];
      const [track] = tracks.splice(edit.from, 1);
      if (track) tracks.splice(edit.to, 0, track);
      return { ...playlist, tracks };
    }),
  };
}

function withoutTracks(snapshot: MusicSnapshot, going: ReadonlySet<string>): MusicSnapshot {
  const { library } = snapshot;
  const left = <T extends { id: string }>(tracks: readonly T[]) =>
    tracks.filter(({ id }) => !going.has(id));
  return {
    ...snapshot,
    playlists: snapshot.playlists.map((playlist) => ({
      ...playlist,
      tracks: playlist.tracks.filter((id) => !going.has(id)),
    })),
    library: {
      ...library,
      tracks: left(library.tracks),
      albums: library.albums.flatMap((album) => {
        const tracks = left(album.tracks as MusicTrack[]);
        return tracks.length || !album.tracks.length ? { ...album, tracks } : [];
      }),
    },
  };
}

export function MusicProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const [ownWork] = useState(createAddingStore);
  // Standalone previews have nothing above Music, so there the work ends with it.
  const work = useContext(PlaybackContext)?.adding ?? ownWork;
  const { adding, added } = useSyncExternalStore(work.subscribe, work.getState, work.getState);
  const lastingFetch = useMemo(() => work.lastingFetch(session), [work, session]);
  const { files, trash } = useMemo(() => {
    const files = deletedFiles(session, {
      finishPending: (id, urls, versions) =>
        archive.finishPending(id, urls, versions, (kept) => {
          if (session.active?.() === false) return;
          const names = kept
            .slice(0, 3)
            .map((url) => url.split("/").at(-1))
            .join(", ");
          const more = kept.length > 3 ? ` and ${kept.length - 3} more` : "";
          toast.error(
            `Music couldn’t safely remove these files. Check music/files in your pod. ${names}${more}`,
          );
        }),
    });
    const archive = musicTrash({ ...session, fetch: lastingFetch }, files.needed);
    return { files, trash: archive };
  }, [session, lastingFetch]);
  const checkedTrash = useRef(false);
  useEffect(() => {
    if (!checkedTrash.current && state.snapshot && !state.snapshot.offline) {
      checkedTrash.current = true;
      void trash.list(true).catch(() => {
        checkedTrash.current = false;
      });
    }
  }, [state.snapshot, trash]);
  const [showResult, setShowResult] = useState(false);
  const baseline = useRef<MusicSnapshot | undefined>(undefined);
  const patches = useRef<{ id: number; apply: Patch; positionalFor?: string | undefined }[]>([]);
  const serial = useRef<Promise<unknown>>(Promise.resolve());
  const generation = useRef(0);
  const mounted = useRef(false);
  const counter = useRef(0);
  const months = useRef(13);
  const olderRequest = useRef<Promise<void> | undefined>(undefined);
  const dirty = useRef(false);
  const reconciliationPending = useRef(false);
  /** The content that the last successful retry left, by subject, and which change it was. */
  const retried = useRef(new Map<string, { at: number; content: string | undefined }>());
  const downloads = useDownloads();
  const latestDownloads = useRef(downloads);
  latestDownloads.current = downloads;
  const publish = useCallback(() => {
    if (!mounted.current || !baseline.current) return;
    const snapshot = withDownloads(
      patches.current.reduce((value, patch) => patch.apply(value), baseline.current),
      latestDownloads.current.kept,
    );
    setState({
      status: snapshot.libraryError ? "error" : snapshot.library.tracks.length ? "ready" : "empty",
      snapshot,
      error: snapshot.libraryError,
    });
    setSaving(patches.current.length > 0);
  }, []);
  const read = useCallback(
    async function read(): Promise<{ snapshot: MusicSnapshot; months: number }> {
      const range = months.current;
      const failures: MusicReadFailure[] = [];
      const report = (failure: MusicReadFailure) => failures.push(failure);
      let libraryError: unknown;
      const reading = await latestDownloads.current.reading(session.fetch);
      const [library, history, preferences, smart] = await Promise.all([
        loadLibrary(
          reading.fetch,
          session.storageUrl,
          report,
          baseline.current?.library.documents,
        ).catch((error: unknown): Library => {
          libraryError = error;
          report({ url: musicRoot(session.storageUrl), error, area: "library" });
          return (
            baseline.current?.library ?? {
              tracks: [],
              albums: [],
              artists: [],
              documents: new Map(),
              models: { tracks: [], albums: [], artists: [], playlists: [] },
            }
          );
        }),
        loadHistory(reading.fetch, session.storageUrl, new Date(), range, 0, report),
        preferencesStore(reading.fetch, session.storageUrl)
          .load()
          .catch((error: unknown) => {
            report({
              url: new URL("preferences.json", musicRoot(session.storageUrl)).href,
              error,
              area: "preferences",
            });
            return (
              baseline.current?.preferences ?? { value: { artwork: "none" as const }, etag: null }
            );
          }),
        smartStore(reading.fetch, session.storageUrl)
          .load()
          .catch((error: unknown) => {
            report({
              url: new URL("smart-playlists.json", musicRoot(session.storageUrl)).href,
              error,
              area: "preferences",
            });
            return baseline.current?.smart;
          }),
      ]);
      // A pagination request may have extended the range while this read was in flight.
      // Retry the complete snapshot so neither refresh nor write reconciliation drops it.
      if (range !== months.current) return read();
      if (!libraryError && !failures.length) latestDownloads.current.settle(library, reading);
      return {
        snapshot: {
          library,
          playlists:
            libraryError && baseline.current ? baseline.current.playlists : listPlaylists(library),
          history,
          preferences,
          smart,
          failures,
          libraryError,
          offline: reading.offline(),
          copied: reading.copied(),
        },
        months: range,
      };
    },
    [session],
  );
  const refresh = useCallback(async () => {
    if (patches.current.length) {
      dirty.current = true;
      return;
    }
    dirty.current = false;
    const request = ++generation.current;
    try {
      await prepared(session, files.needed);
      let loaded = await read();
      try {
        if (
          !loaded.snapshot.failures?.some((failure) => failure.area === "library") &&
          (await retryLikedSync(session.fetch, session.storageUrl, loaded.snapshot.library))
        ) {
          loaded = await read();
        }
      } catch {
        // Only the list for other apps is behind, and the next look tries again.
        setNotice(LIKED_LATER);
      }
      while (loaded.months !== months.current) loaded = await read();
      if (mounted.current && request === generation.current && !patches.current.length) {
        baseline.current = loaded.snapshot;
        reconciliationPending.current = false;
        publish();
        if (!loaded.snapshot.offline) void files.takeUp().catch(() => {});
      }
    } catch (error) {
      if (mounted.current && request === generation.current && !patches.current.length) {
        // A failed re-read must not erase music that was already visible or saved.
        setState((current) => ({
          ...current,
          status: reconciliationPending.current && baseline.current ? current.status : "error",
          error,
        }));
      }
    }
  }, [read, publish, session, files]);
  useEffect(() => {
    mounted.current = true;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    void prepared(session, files.needed).then(
      () => {
        if (live) void refresh();
      },
      (error: unknown) => {
        if (live) setState({ status: "error", error });
      },
    );
    const unsubscribe = session.subscribe((url) => {
      // Copies for other people are no news about the library.
      if (url.startsWith(sharedRoot(session.storageUrl)) || url.endsWith("/music/sharing.json"))
        return;
      const root = musicRoot(session.storageUrl);
      if (url.startsWith(`${root}playback/`) || url.startsWith(`${root}trash/`)) return;
      if (
        url.startsWith(root) ||
        // A folder above Music: what was read from it may be out of date, also after a page that
        // opened on saved answers has reached the pod.
        (url.endsWith("/") && root.startsWith(url)) ||
        url.startsWith(new URL("integrations/spotify/", session.storageUrl).href)
      ) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          void refresh();
        }, 100);
      }
    });
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    return () => {
      mounted.current = false;
      live = false;
      ++generation.current;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
    };
  }, [session, refresh, files]);

  const { kept } = downloads;
  const any = kept.size > 0;
  const hadAny = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: What is kept decides what is shown.
  useEffect(() => {
    publish();
    // The first download needs a copy of the library beside it.
    if (any && !hadAny.current && baseline.current) void refresh();
    hadAny.current = any;
  }, [kept, any, publish, refresh]);

  /** Closing the page would break off work that takes a while, and leave it half done. */
  async function uninterrupted<T>(work: () => Promise<T>): Promise<T> {
    const release = warnBeforeLeaving(undefined, { within: "/music" });
    try {
      return await work();
    } finally {
      release();
    }
  }
  function confirm({ apply, document }: ConfirmedWrite) {
    // Every writer installs its returned snapshot/ETag before any fallible refresh.
    // Queued writes always start from this confirmed baseline.
    ++generation.current;
    if (!baseline.current) return;
    const next = { ...apply(baseline.current) };
    if (document) {
      const documents = new Map(next.library.documents);
      const previous = documents.get(document.url);
      if (previous) documents.set(document.url, { ...previous, ...document });
      next.library = { ...next.library, documents };
      next.playlists = next.playlists.map((playlist) =>
        playlist.id.split("#")[0] === document.url
          ? { ...playlist, etag: document.etag }
          : playlist,
      );
    }
    baseline.current = next;
  }

  /** Read everything again after a change, so the next one starts from what is there now. */
  async function reconcile(): Promise<boolean> {
    try {
      let loaded = await read();
      while (loaded.months !== months.current) loaded = await read();
      if (loaded.snapshot.libraryError) throw loaded.snapshot.libraryError;
      baseline.current = loaded.snapshot;
      reconciliationPending.current = false;
      return true;
    } catch {
      return false;
    }
  }
  /** Save a group of new songs in turn with other changes, and show them. */
  function commit(save: () => Promise<void>): Promise<void> {
    const task = serial.current.then(async () => {
      ++generation.current;
      await save();
      if (!(await reconcile())) reconciliationPending.current = true;
      publish();
    });
    serial.current = task.catch(() => undefined);
    return task;
  }

  const turns = useRef(commit);
  turns.current = commit;
  useEffect(() => {
    const { showResult, close } = work.open((save) => turns.current(save));
    if (showResult) setShowResult(true);
    return close;
  }, [work]);

  /** What to tell someone who has left Music, with the way to try again. */
  function lost(
    subject: Subject,
    change: { at: number; base: MusicSnapshot; apply: Patch; work: Work },
    error: unknown,
  ): Unsaved {
    const { id, part = "all", what, act, seen, there } = subject;
    const key = `${part} ${id}`;
    const unsaved: Unsaved = { app: "Music", what, ...(act && { act }) };
    if (error instanceof MusicWriteError && error.status === 412)
      return { ...unsaved, changed: true };
    if (error instanceof OwnedRecordingConflictError || error instanceof ShownError)
      return { ...unsaved, detail: error.message };
    const { at, base, apply, work } = change;
    const content = (snapshot: MusicSnapshot) => JSON.stringify(seen(snapshot));
    const load = async () => {
      const { snapshot } = await read();
      if (snapshot.libraryError) throw snapshot.libraryError;
      baseline.current = snapshot;
      return snapshot;
    };
    return {
      ...unsaved,
      async retry() {
        const task = serial.current.then(async () => {
          const snapshot = await load();
          const now = content(snapshot);
          const before = content(base);
          const wanted = content(apply(base));
          if (there ? there(snapshot) : wanted !== before && now === wanted) return;
          const last = retried.current.get(key);
          if (now !== (last && last.at < at ? last.content : before))
            throw new MusicWriteError(412, null);
          try {
            confirm((await work(snapshot)) ?? { apply });
          } catch (cause) {
            if (!(cause instanceof LikedSyncPendingError)) throw cause;
          }
          await load().then(
            (saved) => retried.current.set(key, { at, content: content(saved) }),
            () => {},
          );
        });
        serial.current = task.catch(() => undefined);
        return task.then(
          () => undefined,
          (cause: unknown) => lost(subject, change, cause),
        );
      },
    };
  }

  function mutate(
    subject: Subject,
    apply: Patch,
    work: Work,
    success: string | (() => string),
    playlistId?: string,
    positional = false,
  ): Promise<boolean> {
    if (!baseline.current) return Promise.resolve(false);
    const id = ++counter.current;
    ++generation.current;
    patches.current.push({ id, apply, positionalFor: positional ? playlistId : undefined });
    publish();
    const task = serial.current.then(async () => {
      // A failed earlier edit invalidates positions captured from its optimistic order.
      const base = baseline.current;
      const tell = (error: unknown) => {
        if (base) reportUnsaved(session, lost(subject, { at: id, base, apply, work }, error));
      };
      if (!patches.current.some((patch) => patch.id === id)) {
        if (!mounted.current) tell(undefined);
        return false;
      }
      let ok = false;
      let message = typeof success === "string" ? success : "";
      try {
        if (!base) throw new Error("Music is unavailable");
        const committed = await work(base);
        confirm(committed ?? { apply });
        ok = true;
        message = typeof success === "string" ? success : success();
      } catch (error) {
        if (error instanceof LikedSyncPendingError) {
          confirm({ apply, document: error.document });
          ok = true;
          message = LIKED_LATER;
        } else {
          message =
            error instanceof OwnedRecordingConflictError || error instanceof ShownError
              ? error.message
              : error instanceof MusicWriteError && error.status === 412
                ? "This was changed somewhere else in the meantime. You see the latest now; try your change again."
                : subject.act === "delete" || subject.act === "put back"
                  ? trashProblem(error)
                  : "Couldn’t save your change. Please try again.";
          if (playlistId) {
            patches.current = patches.current.filter((patch) => patch.positionalFor !== playlistId);
            message +=
              " Your other moves and removals in this playlist were not made; please try them again.";
          }
          if (!mounted.current) tell(error);
        }
        if (mounted.current) toast.error(message);
      }
      // Reconciliation cannot turn a committed write into a failed save. Keep its
      // result (including fresh playlist ETags) and retry reads on refresh/focus.
      if (!(await reconcile()) && ok) {
        reconciliationPending.current = true;
        message = `${message.replace(/\.$/u, "")}. It is saved, but the latest from your pod couldn’t be loaded. Music tries again by itself.`;
      }
      if (mounted.current) setNotice(message);
      patches.current = patches.current.filter((patch) => patch.id !== id);
      publish();
      if (dirty.current && patches.current.length === 0) void refresh();
      return ok;
    });
    serial.current = task.catch(() => undefined);
    return task;
  }
  const value: MusicContextValue = {
    ...state,
    saving,
    notice,
    refresh,
    like(id, loved) {
      const apply: Patch = (snapshot) => ({
        ...snapshot,
        library: {
          ...snapshot.library,
          tracks: snapshot.library.tracks.map((track) =>
            track.id === id ? { ...track, loved } : track,
          ),
        },
      });
      const track = (snapshot?: MusicSnapshot) =>
        snapshot?.library.tracks.find((track) => track.id === id);
      void mutate(
        {
          id,
          part: "liked",
          what: named("song", track(baseline.current)?.title),
          seen: (snapshot) => track(snapshot)?.loved ?? false,
        },
        apply,
        async (snapshot) => {
          const document = await setLiked(
            session.fetch,
            session.storageUrl,
            snapshot.library,
            id,
            loved,
          );
          return { document, apply };
        },
        loved ? "Added to Liked songs" : "Removed from Liked songs",
      );
    },
    async create(name, description, tracks) {
      let id: string | undefined;
      const key = crypto.randomUUID();
      const created = await mutate(
        {
          id: key,
          what: named("playlist", name),
          seen: () => undefined,
          there: (snapshot) => snapshot.playlists.some((playlist) => playlist.id.includes(key)),
        },
        (snapshot) => snapshot,
        async () => {
          await provision(session.fetch, session.storageUrl, session);
          const playlist = await createPlaylist(
            session.fetch,
            session.storageUrl,
            key,
            name,
            description,
            tracks,
          );
          id = playlist.id;
          return {
            apply: (snapshot) => ({ ...snapshot, playlists: [...snapshot.playlists, playlist] }),
            document: { url: playlist.id.split("#")[0] as string, etag: playlist.etag },
          };
        },
        "Playlist created",
      );
      return created ? id : undefined;
    },
    edit(playlist, edit) {
      // Retain only fields changed from the caller's opening snapshot.
      if (edit.kind === "rename")
        edit = {
          kind: "rename",
          ...(edit.name !== undefined && edit.name.trim() !== playlist.name
            ? { name: edit.name.trim() }
            : {}),
          ...(edit.description !== undefined && edit.description.trim() !== playlist.description
            ? { description: edit.description.trim() }
            : {}),
        };
      if (
        (edit.kind === "move" && edit.from === edit.to) ||
        (edit.kind === "add" && !edit.tracks.length) ||
        (edit.kind === "rename" && edit.name === undefined && edit.description === undefined)
      )
        return Promise.resolve(true);
      return mutate(
        {
          id: playlist.id,
          what: named("playlist", playlist.name),
          seen: playlistContent(playlist.id),
        },
        (snapshot) => optimisticPlaylist(snapshot, playlist.id, edit),
        async (snapshot) => {
          const current = snapshot.playlists.find((p) => p.id === playlist.id) ?? playlist;
          if (
            edit.kind === "rename" &&
            ((edit.name !== undefined && current.name !== playlist.name) ||
              (edit.description !== undefined && current.description !== playlist.description))
          )
            throw new MusicWriteError(412, current.etag);
          // Also fence edits enqueued while a failed write is still reconciling:
          // their displayed positions may belong to the discarded optimistic order.
          if (
            (edit.kind === "move" || edit.kind === "remove") &&
            (current.tracks.length !== playlist.tracks.length ||
              current.tracks.some((id, index) => id !== playlist.tracks[index]))
          )
            throw new MusicWriteError(412, current.etag);
          const saved = await editPlaylist(session.fetch, session.storageUrl, current, edit);
          return {
            apply: (current) => ({
              ...current,
              playlists: current.playlists.map((p) => (p.id === saved.id ? saved : p)),
            }),
            document: { url: saved.id.split("#")[0] as string, etag: saved.etag },
          };
        },
        edit.kind === "move" ? `Moved song to position ${edit.to + 1}` : "Playlist saved",
        playlist.id,
        edit.kind === "move" || edit.kind === "remove",
      );
    },
    async takeOut(playlist, positions) {
      const songs = positions.flatMap((position) => {
        const track = playlist.tracks[position];
        return track ? [{ position, track }] : [];
      });
      const ids = () => new Set(baseline.current?.library.tracks.map(({ id }) => id));
      const before = ids();
      if (!(await value.edit(playlist, { kind: "remove", position: positions }))) return undefined;
      return async () => {
        // The playlist can have changed since, so the songs join what is in it now.
        const now = baseline.current?.playlists.find(({ id }) => id === playlist.id);
        const whole =
          !baseline.current?.copied &&
          !baseline.current?.failures?.some((failure) => failure.area === "library");
        const there = ids();
        // Without those that were deleted from the library in between.
        const left = songs.filter(({ track }) => !whole || !before.has(track) || there.has(track));
        if (!left.length) throw new ShownError("The songs are no longer in your library");
        if (!now || !(await value.edit(now, { kind: "insert", songs: left })))
          throw new Error("The songs were not put back");
      };
    },
    async remove(playlist) {
      let saved: TrashItem | undefined;
      const ok = await mutate(
        {
          id: playlist.id,
          what: named("playlist", playlist.name),
          act: "delete",
          seen: playlistContent(playlist.id),
        },
        (snapshot) => ({
          ...snapshot,
          playlists: snapshot.playlists.filter((p) => p.id !== playlist.id),
        }),
        async (snapshot) => {
          // The menu can stay open through a refresh. Delete only the list it showed, in the
          // version that our own earlier changes have given it by now.
          const now = snapshot.playlists.find(({ id }) => id === playlist.id);
          if (
            !now ||
            JSON.stringify(shownPlaylist(now)) !== JSON.stringify(shownPlaylist(playlist))
          )
            throw new MusicWriteError(412, now?.etag ?? null);
          await deletePlaylist(session.fetch, session.storageUrl, now, async (data) => {
            saved = (await trash.save({ kind: "playlist", data })).item;
          });
        },
        `Deleted “${playlist.name}”`,
        playlist.id,
      );
      if (!ok || !saved) return undefined;
      const kept = saved;
      return async () => {
        if (!(await value.restore(kept))) throw new Error("The playlist was not restored");
      };
    },
    artwork(enabled) {
      const preference = { artwork: enabled ? ("hot-link" as const) : ("none" as const) };
      void mutate(
        {
          id: "artwork",
          what: "artwork preference",
          seen: ({ preferences }) => preferences.value.artwork,
        },
        (snapshot) => ({
          ...snapshot,
          preferences: { ...snapshot.preferences, value: preference },
        }),
        async (snapshot) => {
          const preferences = await preferencesStore(session.fetch, session.storageUrl).save(
            snapshot.preferences,
            preference,
          );
          return { apply: (current) => ({ ...current, preferences }) };
        },
        "Artwork preference saved",
      );
    },
    saveSmart(playlist, archived) {
      const saving = "name" in playlist ? playlist : undefined;
      const change = (current: readonly SavedSmartPlaylist[]) =>
        !saving
          ? current.filter((entry) => entry.id !== playlist.id)
          : current.some((entry) => entry.id === saving.id)
            ? current.map((entry) => (entry.id === saving.id ? saving : entry))
            : [...current, saving];
      const entry = (snapshot?: MusicSnapshot) =>
        snapshot?.smart?.playlists.find(({ id }) => id === playlist.id);
      const shown = entry(state.snapshot);
      return mutate(
        {
          id: playlist.id,
          what: named("smart playlist", (saving ?? entry(baseline.current))?.name),
          ...(!saving && { act: "delete" }),
          seen: entry,
        },
        (snapshot) => ({
          ...snapshot,
          smart: snapshot.smart && {
            ...snapshot.smart,
            playlists: change(snapshot.smart.playlists),
          },
        }),
        async (snapshot) => {
          if (!snapshot.smart) throw new Error("Smart playlists are unavailable");
          await provision(session.fetch, session.storageUrl, session);
          const old = entry(snapshot);
          if (!saving) {
            if (!old || JSON.stringify(old) !== JSON.stringify(shown))
              throw new MusicWriteError(412, snapshot.smart.etag);
            const { item } = await trash.save({ kind: "smart", data: old });
            archived?.(item);
          }
          const smart = await smartStore(session.fetch, session.storageUrl).save(
            snapshot.smart,
            change(snapshot.smart.playlists),
          );
          return { apply: (current) => ({ ...current, smart }) };
        },
        saving ? "Smart playlist saved" : "Deleted the smart playlist",
      );
    },
    readTrash: trash.list,
    restore(item) {
      return uninterrupted(() =>
        mutate(
          { id: item.id, what: item.name, act: "put back", seen: () => item.etag },
          (snapshot) => snapshot,
          async () => {
            const finished = await trash.restore(item);
            if (!finished)
              toast.error(
                "Restored, but the copy in Trash couldn’t be removed. Refresh Trash to check.",
              );
          },
          `Restored “${item.name}”`,
        ),
      );
    },
    editTrack(id, details) {
      const track = (snapshot?: MusicSnapshot) =>
        snapshot?.library.tracks.find((track) => track.id === id);
      const seen = (snapshot: MusicSnapshot) => {
        const now = track(snapshot);
        return (
          now && [now.title, now.artist, now.albumTitle, now.genre, now.trackNumber, now.discNumber]
        );
      };
      return mutate(
        { id, part: "details", what: named("song", track(baseline.current)?.title), seen },
        (snapshot) => snapshot,
        (snapshot) => editTrack(session.fetch, session.storageUrl, snapshot.library, id, details),
        "Song details saved",
      );
    },
    async editAlbum(id, details) {
      let now = id;
      const album = (snapshot?: MusicSnapshot) =>
        snapshot?.library.albums.find((album) => album.id === id);
      const saved = await mutate(
        { id, what: named("album", album(baseline.current)?.title), seen: album },
        (snapshot) => snapshot,
        async ({ library }) => {
          now = await editAlbum(session.fetch, session.storageUrl, library, id, details, files);
          // People who can open the album can open the one that it has become. If this fails, the
          // sharing ends with the album that is gone.
          if (now !== id)
            await moveSharing(id, now, sharingStore(session.fetch, session.storageUrl)).catch(
              () => {},
            );
        },
        "Album details saved",
      );
      return saved ? now : undefined;
    },
    renameArtist(id, name) {
      const artist = (snapshot?: MusicSnapshot) =>
        snapshot?.library.artists.find((artist) => artist.id === id);
      return mutate(
        { id, what: named("artist", artist(baseline.current)?.name), seen: artist },
        (snapshot) => snapshot,
        () => renameArtist(session.fetch, session.storageUrl, id, name),
        "Artist renamed",
      );
    },
    async removeTracks(ids) {
      const going = new Set(ids);
      const tracks = (snapshot?: MusicSnapshot) =>
        snapshot?.library.tracks.filter((track) => going.has(track.id));
      const what =
        going.size === 1
          ? named("song", tracks(baseline.current)?.[0]?.title)
          : `${going.size} songs`;
      const id = ids.join(" ");
      const shown = shownSongs(state.snapshot, going);
      const downloaded = tracks(baseline.current)?.flatMap(({ contentUrl }) =>
        contentUrl && latestDownloads.current.kept.has(contentUrl) ? contentUrl : [],
      );
      let archived: Awaited<ReturnType<typeof trash.save>> | undefined;
      let removed: Awaited<ReturnType<typeof removeTracks>> | undefined;
      let kept = "";
      const ok = await mutate(
        { id, what, act: "delete", seen: tracks },
        (snapshot) => withoutTracks(snapshot, going),
        async (snapshot) => {
          if (shownSongs(snapshot, going) !== shown) throw new MusicWriteError(412, null);
          const album = snapshot.library.albums.find(
            ({ tracks }) =>
              tracks.length === going.size && tracks.every((track) => going.has(track.id)),
          );
          const name = going.size === 1 ? tracks(snapshot)?.[0]?.title : album?.title;
          removed = await uninterrupted(() =>
            removeTracks(
              session.fetch,
              session.storageUrl,
              going,
              snapshot.library,
              async (data) => {
                archived = await trash.save({
                  kind: album && going.size > 1 ? "album" : "songs",
                  name: name ?? what,
                  count: going.size,
                  data,
                });
              },
            ),
          );
          kept = files.keep(removed.files, archived?.item.id, archived?.versions);
        },
        going.size === 1 ? "Deleted the song" : `Deleted ${going.size} songs`,
      );
      if (!ok || !removed || !archived) return undefined;
      const former = removed;
      const copy = archived;
      let ended = () => {};
      const offer = () => files.whileOffered(kept, UNDO_MS, undoHovered, () => ended());
      return {
        albums: former.albums,
        offered(listener) {
          ended = listener;
          offer();
        },
        async undo() {
          if (former.files.length && !(await files.take(kept)))
            throw new ShownError("The files of these songs have been deleted");
          const restored = await value.restore(copy.item);
          if (!restored) {
            // Half of them may be back. The rest can be put back for as long as this is offered.
            files.keep(former.files, kept, copy.versions);
            offer();
            throw new Error("The songs were not restored");
          }
          if (downloaded?.length) latestDownloads.current.download(downloaded);
        },
      };
    },
    adding,
    added,
    showResult,
    showWhenOpened: work.showWhenOpened,
    async addFiles(chosen, unsupported = []) {
      const { storageUrl: storage } = session;
      const result = await work.start(chosen, unsupported, (options) =>
        importMusic(chosen, {
          ...options,
          fetch: lastingFetch,
          storage,
          owner: session,
          needed: files.needed,
        }).catch((error: unknown): ImportOutcome => {
          // Without the library itself there is no telling which songs are new.
          const problem = importProblem(error);
          return {
            added: [],
            existing: [],
            failed: chosen.map((file) => ({ file, problem, error })),
            left: [],
          };
        }),
      );
      return result;
    },
    stopAdding: work.stop,
    lastingFetch,
    needed: files.needed,
    driveFiles() {
      return listDriveAudio(session.fetch, session.storageUrl);
    },
    readDrive: (url) => readDriveAudio(lastingFetch, session.storageUrl, url),
    storage: session.storageUrl,
    async importListens(plan, onProgress) {
      try {
        return await uninterrupted(async () => {
          await provision(session.fetch, session.storageUrl, session);
          return saveScrobbles(session.fetch, session.storageUrl, plan, onProgress);
        });
      } catch (error) {
        // While Music is open the import dialog says so.
        if (!mounted.current)
          reportUnsaved(session, {
            app: "Music",
            what: "imported listens",
            detail: "What was saved already is kept. Open Music and import the same file again.",
          });
        throw error;
      } finally {
        // Months saved before a failure are kept, so show them either way.
        await refresh();
      }
    },
    olderLoading,
    olderError,
    older() {
      if (olderRequest.current) return olderRequest.current;
      const task = (async () => {
        setOlderLoading(true);
        setOlderError(false);
        setNotice("Loading older history…");
        try {
          const failures: MusicReadFailure[] = [];
          const history = await loadHistory(
            session.fetch,
            session.storageUrl,
            new Date(),
            12,
            months.current,
            (failure) => failures.push(failure),
          );
          // A window where every month of the user's own history failed is a failure, not "none found".
          const ownHistory = new URL("history/", musicRoot(session.storageUrl)).href;
          const failedMonths = new Set(
            failures
              .filter((failure) => failure.area === "history" && failure.url.startsWith(ownHistory))
              .map((failure) => failure.url),
          );
          if (failedMonths.size >= 12) {
            setOlderError(true);
            setNotice("");
            return;
          }
          months.current += 12;
          setNotice(
            history.length
              ? `Loaded ${history.length} older plays`
              : "No older plays found in this period",
          );
          if (baseline.current) {
            baseline.current = {
              ...baseline.current,
              failures: [...(baseline.current.failures ?? []), ...failures],
              history: [
                ...new Map(
                  [...baseline.current.history, ...history].map((play) => [play.iri, play]),
                ).values(),
              ].sort((a, b) => b.startTime.getTime() - a.startTime.getTime()),
            };
            publish();
          }
        } catch {
          setOlderError(true);
        } finally {
          setOlderLoading(false);
          olderRequest.current = undefined;
        }
      })();
      olderRequest.current = task;
      return task;
    },
  };
  return <Context value={value}>{children}</Context>;
}
export function useMusic(): MusicContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("MusicProvider is required");
  return value;
}
