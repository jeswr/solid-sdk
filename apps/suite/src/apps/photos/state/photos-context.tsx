// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { classifyError, type ErrorCategory } from "@jeswr/suite-sdk/errors";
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
import { registerOpenCopy } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { refusalMessage } from "@/lib/wac-view";
import { signedOutAccounts } from "@/shell/session/signed-out";
import { editedCopy } from "../lib/browser/edited-copy";
import { browserEncoder, LocationStripError } from "../lib/browser/encoder";
import { clearMediaCaches, mediaCache } from "../lib/browser/media-cache";
import { has, type Principal, sharedFromHere, sharedWith } from "../lib/data/access";
import {
  AlbumAddressConflict,
  changeMembers,
  createAlbum,
  createAlbumWriter,
  listAlbums,
  type StoredAlbum,
} from "../lib/data/albums";
import { preferenceStore, setFavourites } from "../lib/data/favourites";
import {
  changePhoto,
  createPhotoWriter,
  type LibraryPart,
  type LibraryPhoto,
  listLibrary,
  loadLibraryPhotos,
  orderLibrary,
  type PhotoChanges,
} from "../lib/data/library";
import {
  type KnownLibrary,
  type LibraryCopyStore,
  libraryCopyStore,
} from "../lib/data/library-copy";
import {
  destinationConfirmer,
  destinationGuard,
  presetGuard,
  rememberVerifiedDestinations,
} from "../lib/data/private-destination";
import { collect, type Failure, statusOf, WRITES_AT_ONCE } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import type { TakeoutItem, TakeoutPlan } from "../lib/data/takeout";
import {
  importTakeoutPlan,
  type TakeoutFailure,
  type TakeoutImportResult,
  takeoutFailure,
} from "../lib/data/takeout-import";
import { limitedFetch } from "../lib/data/time-limit";
import {
  listTrash,
  purgePhotos,
  restorePhoto,
  resumeTrash,
  type TrashedPhoto,
  trashPhoto,
} from "../lib/data/trash";
import { type UploadFile, type UploadResult, uploadFiles } from "../lib/data/upload";
import { takenAt } from "../lib/library/dates";
import { type Edit, editedName } from "../lib/library/edit";
import { quarterTurn } from "../lib/library/turn";
import { PhotoIoError, PrivateDestinationError, thumbnailPlan } from "../lib/model";
import { accessRunner } from "./access-runner";
import { useOfferUndo } from "./offer-undo";
import { UploadQueue, type UploadState } from "./upload-queue";
import { uploadStore } from "./upload-store";
import { uploadWork } from "./upload-work";

interface Snapshot {
  photos: LibraryPhoto[];
  albums: StoredAlbum[];
  trash: TrashedPhoto[];
  favourites: string[];
  warnings: number;
  albumFailures: Failure[];
}
type Patch = (state: Snapshot) => Snapshot;
type SaveFailure = (reason: string) => void;

class AlbumAudienceChanged extends Error {}

function saveFailure(error: unknown) {
  if (error instanceof AlbumAudienceChanged)
    return "Who can open this album has changed. Check the album and try again.";
  if (error instanceof AlbumAddressConflict)
    return "Your storage didn't accept a new address for the album. Try again.";
  if (statusOf(error) === 412)
    return "This item changed elsewhere. Check the latest version and try again.";
  if (error instanceof PrivateDestinationError)
    return "Photos couldn't confirm that your photo folders are private to you, so this change wasn't saved.";
  const refusal = refusalMessage(error);
  if (refusal) return refusal;
  switch (classifyError(error)) {
    case "forbidden":
      return "You don't have access to save here.";
    case "reauth":
      return "Sign in again to save your changes.";
    default:
      return "Please try again.";
  }
}

const empty: Snapshot = {
  photos: [],
  albums: [],
  trash: [],
  favourites: [],
  warnings: 0,
  albumFailures: [],
};
const NO_UPLOADS: UploadState = {
  items: [],
  paused: false,
  waiting: false,
  kept: true,
  msLeft: undefined,
};
const noUploads = () => NO_UPLOADS;
const neverChanges = () => () => {};
/** How long restoring photos waits for changes to who can open them. */
const CLOSING_WAIT_MS = 3_000;
const Context = createContext<ReturnType<typeof usePhotosState> | null>(null);

/** With photos that have just been uploaded, except those that are there already. */
const withArrived = (photos: LibraryPhoto[], arrived: readonly LibraryPhoto[]) => {
  const there = new Set(photos.map(({ ref }) => ref));
  const more = arrived.filter(({ ref }) => !there.has(ref));
  return more.length ? orderLibrary([...photos, ...more]) : photos;
};

/** An edited photo that isn't in the library yet. */
export interface NewCopy {
  readonly id: string;
  readonly file: UploadFile;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const deletedMessage = (photos: readonly Pick<LibraryPhoto, "name">[]) =>
  photos.length === 1 ? `Deleted “${photos[0]?.name}”` : `Deleted ${photos.length} photos`;

function usePhotosState(session: PodSession, keep: boolean | null) {
  // One upload per file: reuse a recent positive owner-only result instead of re-walking all
  // three containers for every file (Photos N12).
  const verifyDestination = useMemo(
    () => rememberVerifiedDestinations(destinationGuard(session)),
    [session],
  );
  const confirmWrite = useMemo(() => destinationConfirmer(session), [session]);
  // Album, trash, restore and keyword writes check their container first (Photos N8); every
  // new document's pre-set access is checked too (sst-88cf).
  const verifyNewDocument = useMemo(() => presetGuard(session), [session]);
  const io = useMemo(
    () =>
      photoDataStorage(session.fetch, session.storageUrl, {
        verifyDestination,
        verifyNewDocument,
      }),
    [session, verifyDestination, verifyNewDocument],
  );
  const preferences = useMemo(
    () => preferenceStore(session.fetch, session.storageUrl, verifyDestination, verifyNewDocument),
    [session, verifyDestination, verifyNewDocument],
  );
  const writePhoto = useMemo(() => createPhotoWriter(io), [io]);
  const writeAlbum = useMemo(() => createAlbumWriter(io), [io]);
  const trashOperations = useRef(new Map<string, string>());
  /** Records in the trash that couldn't be restored: "Empty trash" leaves these out. */
  const [unrestored, setUnrestored] = useState<ReadonlySet<string>>(new Set());
  const markUnrestored = useCallback((urls: readonly string[], failed: boolean) => {
    if (!alive.current) return;
    setUnrestored((known) => {
      const next = new Set(known);
      for (const url of urls)
        if (failed) next.add(url);
        else next.delete(url);
      return next;
    });
  }, []);
  const offerUndo = useOfferUndo();
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  /** How far the first reading of a large library is; its photos so far are shown meanwhile. */
  const [reading, setReading] = useState<{ read: number; total: number }>();
  const [saving, setSaving] = useState(false);
  const [announcement, announce] = useState("");
  const [failure, setFailure] = useState<ErrorCategory>("unreachable");
  /** "Deleting 12 of 80", while many photos are changed one by one. */
  const [counted, setCounted] = useState("");
  const counting = useCallback((verb: string, total: number) => {
    let done = 0;
    return () => {
      done += 1;
      if (alive.current) setCounted(done < total ? `${verb} ${done} of ${total}` : "");
    };
  }, []);
  /** Changes to who can open photos; they go on when this page closes. */
  const access = useMemo(() => accessRunner(session), [session]);
  useEffect(() => {
    // These requests have a time limit: one that is never answered would hold up all later changes.
    const limited = { ...session, fetch: limitedFetch(session.fetch) };
    return access.attach({
      session: limited,
      io: photoDataStorage(limited.fetch, session.storageUrl, {
        verifyDestination,
        verifyNewDocument,
      }),
    });
  }, [access, session, verifyDestination, verifyNewDocument]);
  const accessProgress = useSyncExternalStore(access.subscribe, access.progress, access.progress);
  /** Whether there is a library to show, from the pod or from this device's copy. */
  const loaded = useRef(false);
  /** Whether the library was read from the pod in this visit. */
  const fresh = useRef(false);
  const known = useRef<KnownLibrary>(new Map());
  const copy = useRef<LibraryCopyStore | undefined>(undefined);
  /** Settled once the pod was read, or couldn't be: uploads look for duplicates only then. */
  const firstRead = useRef<{ promise: Promise<void>; resolve: () => void }>(undefined);
  if (!firstRead.current) {
    let resolve = () => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    firstRead.current = { promise, resolve };
  }
  const keeping = useRef(keep);
  keeping.current = keep;
  const keepCopy = useCallback(() => {
    if (!fresh.current || !keeping.current) return;
    const { photos, albums, trash, favourites } = baseline.current;
    // Without room or IndexedDB, the next visit reads everything again.
    copy.current?.save({ photos, albums, trash, favourites, known: known.current }).catch(() => {});
  }, []);
  const baseline = useRef(empty);
  const pending = useRef<{ id: number; patch: Patch }[]>([]);
  /** Takeout imports in progress; they refresh the library once, at their end. */
  const importing = useRef(0);
  const sequence = useRef(0);
  const generation = useRef(0);
  const alive = useRef(true);
  const queue = useRef(Promise.resolve());
  const [uploadQueue, setUploadQueue] = useState<UploadQueue>();
  const uploading = useRef<UploadQueue | undefined>(undefined);
  const uploads = useSyncExternalStore(
    uploadQueue?.subscribe ?? neverChanges,
    uploadQueue?.snapshot ?? noUploads,
    noUploads,
  );
  const redraw = useCallback(() => {
    if (alive.current)
      setSnapshot(pending.current.reduce((value, item) => item.patch(value), baseline.current));
  }, []);
  const refreshAgain = useRef<() => Promise<void>>(async () => {});
  const sampleReady = useRef(session.mode !== "demo");
  /** Uploaded since the library was last asked for, so a listing on its way may lack them. */
  const arrived = useRef<LibraryPhoto[]>([]);
  const refresh = useCallback(async () => {
    if (pending.current.length) return;
    const request = ++generation.current;
    arrived.current = [];
    try {
      // The demo's first request can be refused too. Retry the same opening step
      // with the rest of the library, including after a first attempt failed.
      if (!sampleReady.current) {
        const { ensureSample } = await import("../demo/sample");
        if (!alive.current || request !== generation.current) return;
        await ensureSample(session);
        if (!alive.current || request !== generation.current) return;
        sampleReady.current = true;
      }
      // These are small, and a part of the library is shown only together with them.
      const beside = Promise.all([listAlbums(io), listTrash(io), preferences.read()]);
      let others: Awaited<typeof beside> | undefined;
      beside.then(
        (value) => {
          others = value;
        },
        () => {},
      );
      const showPart = ({ photos, read, total }: LibraryPart) => {
        if (!alive.current || request !== generation.current || pending.current.length) return;
        if (loaded.current || !others || photos.length < baseline.current.photos.length) return;
        const [albums, trash, { favourites }] = others;
        baseline.current = {
          ...empty,
          photos,
          albums: albums.items,
          trash: trash.items,
          favourites,
        };
        redraw();
        setReading({ read, total });
      };
      const [library, [albums, trash, prefs]] = await Promise.all([
        listLibrary(io, known.current, loaded.current ? undefined : showPart),
        beside,
      ]);
      if (!alive.current || request !== generation.current || pending.current.length) return;
      baseline.current = {
        photos: withArrived(library.items, arrived.current),
        albums: albums.items,
        trash: trash.items,
        favourites: prefs.favourites,
        warnings: library.failures.length + albums.failures.length + trash.failures.length,
        albumFailures: albums.failures,
      };
      loaded.current = true;
      fresh.current = true;
      redraw();
      setReading(undefined);
      setStatus(baseline.current.photos.length ? "ready" : "empty");
      keepCopy();
    } catch (error) {
      if (!alive.current || request !== generation.current) return;
      const reason = classifyError(error);
      // What was read before is still worth showing, and a photo may be open.
      if (loaded.current) {
        const why =
          reason === "forbidden"
            ? "You don't have access to refresh your photos."
            : reason === "reauth"
              ? "Sign in again to refresh your photos."
              : "Couldn't refresh your photos.";
        toast.error(`${why} You're seeing them as they were.`, {
          id: "photos-refresh",
          action: { label: "Try again", onClick: () => void refreshAgain.current() },
        });
      } else {
        baseline.current = empty;
        redraw();
        setReading(undefined);
        setFailure(reason);
        setStatus("error");
      }
    } finally {
      firstRead.current?.resolve();
    }
  }, [io, preferences, redraw, keepCopy, session]);
  refreshAgain.current = refresh;
  /** Shows what Photos last showed on this device, while the pod is being read. */
  const showCopy = useRef(async () => {});
  showCopy.current = async () => {
    try {
      const kept = await copy.current?.read();
      if (!kept || !alive.current || loaded.current) return;
      const { known: documents, ...rest } = kept;
      known.current = new Map(documents);
      baseline.current = { ...empty, ...rest } as Snapshot;
      loaded.current = true;
      redraw();
      setStatus(kept.photos.length ? "ready" : "empty");
    } catch {
      /* Nothing was kept, or it can't be read. */
    }
  };
  useEffect(() => {
    // The demo's pod is in this browser already.
    if (session.mode === "demo") return;
    const store = libraryCopyStore(session.webId, session.storageUrl);
    copy.current = store;
    return () => {
      copy.current = undefined;
      store.close();
    };
  }, [session]);
  useEffect(() => {
    if (keep) keepCopy();
    else if (keep === false) copy.current?.clear().catch(() => {});
  }, [keep, keepCopy]);
  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let live = true;
    let filled = false;
    void showCopy.current().then(() => {
      filled = true;
      if (live) return refresh();
    });
    const unsubscribe = session.subscribe((url) => {
      // Ignore the demo's own writes while it fills the library.
      if (!sampleReady.current) return;
      if (!url.startsWith(io.root) && !url.startsWith(io.googlePhotos.root)) return;
      known.current.delete(url);
      // Uploads show each photo themselves, and the library is read again at their end. A listing
      // that is on its way, for the person's own change, goes on.
      if (fresh.current && uploading.current?.busy) return;
      ++generation.current;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (live && filled) void refresh();
      }, 120);
    });
    return () => {
      live = false;
      alive.current = false;
      ++generation.current;
      clearTimeout(timer);
      unsubscribe();
      // Other people's pictures too: none outlives the visit, nor the account's sign-out.
      clearMediaCaches();
    };
  }, [session, io, refresh]);
  /** Shows a change at once and saves it in its turn. */
  const run = useCallback(
    (patch: Patch, work: () => Promise<Patch>, onFailure?: SaveFailure): Promise<boolean> => {
      const id = ++sequence.current;
      ++generation.current;
      pending.current.push({ id, patch });
      redraw();
      setSaving(true);
      let succeeded = false;
      const save = async () => {
        try {
          const confirmed = await work();
          baseline.current = confirmed(baseline.current);
          succeeded = true;
        } catch (error) {
          // What was read before may be out of date in a way that its folder doesn't show.
          if (statusOf(error) === 412) known.current.clear();
          const reason = saveFailure(error);
          if (onFailure) onFailure(reason);
          else if (statusOf(error) === 412 || error instanceof PrivateDestinationError)
            toast.error(reason);
          else toast.error(`Couldn't save this change. ${reason}`);
        } finally {
          pending.current = pending.current.filter((item) => item.id !== id);
          redraw();
          if (alive.current && !pending.current.length) {
            setSaving(false);
            // An import refreshes once at its end, not after every batch.
            if (!importing.current) await refresh();
          }
        }
      };
      queue.current = queue.current.then(save);
      return queue.current.then(() => succeeded);
    },
    [redraw, refresh],
  );
  const editAlbum = useCallback(
    (
      url: string,
      transform: (album: StoredAlbum) => StoredAlbum,
      message = "Album saved",
      onFailure?: SaveFailure,
      accepts?: (current: StoredAlbum) => boolean,
      approved?: readonly Principal[],
    ) => {
      const patch: Patch = (state) => ({
        ...state,
        albums: state.albums.map((album) => (album.url === url ? transform(album) : album)),
      });
      const save = async (): Promise<Patch> => {
        // Only refs THIS edit's transform added: members someone else (e.g. a group Editor)
        // wrote to the album in the meantime must never be extended to the album's groups.
        let added: string[] = [];
        // Photos taken out are closed to the album's people. Who they are is read first: if it
        // can't be, the photos stay in the album rather than open to people it no longer shows.
        const shown = baseline.current.albums.find((album) => album.url === url);
        const kept = new Set(shown && transform(shown).members);
        const leaving = shown?.members.filter((member) => !kept.has(member)) ?? [];
        // Another device can share the album while the picker is open or the edit is queued.
        const adding =
          approved !== undefined || (shown && kept.size > shown.members.length - leaving.length);
        const viewers = adding ? await sharedWith(session, url, "addition") : [];
        if (approved && viewers.some((one) => !has(approved, one)))
          throw new AlbumAudienceChanged();
        const who = leaving.length ? await sharedFromHere(session, url) : [];
        const closing = who.length
          ? access.prepare({ op: "close", target: url, refs: leaving, who })
          : undefined;
        let saved: StoredAlbum;
        try {
          saved = await writeAlbum.edit(url, (fresh) => {
            if (accepts && !accepts(fresh)) throw new PhotoIoError(url, 412);
            const changed = transform(fresh);
            added = changed.members.filter((member) => !fresh.members.includes(member));
            return changed;
          });
        } finally {
          void closing?.run();
        }
        // The worker checks again for removals. Never add someone new to the approved audience.
        if (added.length && viewers.length)
          void access.add({ op: "open", target: url, refs: added, who: viewers });
        announce(message);
        return (state) => ({
          ...state,
          albums: state.albums.map((album) => (album.url === url ? saved : album)),
        });
      };
      return run(patch, save, onFailure);
    },
    [writeAlbum, run, access, session],
  );
  const addToAlbum = useCallback(
    (
      url: string,
      refs: string[],
      viewers: readonly Principal[],
      message: string,
      failed?: SaveFailure,
    ) =>
      editAlbum(
        url,
        (album) => changeMembers(album, refs, true),
        message,
        failed,
        undefined,
        viewers,
      ),
    [editAlbum],
  );
  /** Resolves with the new album's address, or undefined when it wasn't saved. */
  const newAlbum = useCallback(
    async (
      name: string,
      refs: string[] = [],
      onFailure?: SaveFailure,
    ): Promise<string | undefined> => {
      const temporary: StoredAlbum = {
        name,
        url: `${io.root}albums/pending-${crypto.randomUUID()}.ttl`,
        etag: null,
        members: refs,
      };
      let url: string | undefined;
      const ok = await run(
        (s) => ({ ...s, albums: [...s.albums, temporary] }),
        async () => {
          const created = await createAlbum(io, name, new Date().toISOString(), refs);
          url = created.url;
          return (s) => ({ ...s, albums: [...s.albums, { ...created, members: refs }] });
        },
        onFailure,
      );
      return ok ? url : undefined;
    },
    [io, run],
  );
  const removeAlbum = useCallback(
    (album: StoredAlbum) => {
      const patch: Patch = (s) => ({
        ...s,
        albums: s.albums.filter((value) => value.url !== album.url),
      });
      return run(patch, async () => {
        const who = await sharedFromHere(session, album.url);
        const closing = who.length
          ? access.prepare({ op: "close", target: album.url, refs: album.members, who })
          : undefined;
        try {
          await writeAlbum.remove(album);
        } finally {
          void closing?.run();
        }
        return patch;
      });
    },
    [writeAlbum, run, access, session],
  );
  /** Undoes the deletion of an album. Who it was shared with is not brought back. */
  const restoreAlbum = useCallback(
    (album: StoredAlbum) => {
      const { url, etag: _, ...rest } = album;
      const patch =
        (etag: string | null): Patch =>
        (s) => ({ ...s, albums: [...s.albums, { ...album, etag }] });
      return run(patch(null), async () => {
        await io.ensureContainers(["", "albums/"]);
        return patch((await io.saveAlbum(url, rest, { create: true })).etag);
      });
    },
    [io, run],
  );
  const favourite = useCallback(
    (refs: string[], enabled: boolean) => {
      const patch: Patch = (s) => ({
        ...s,
        favourites: enabled
          ? [...new Set([...s.favourites, ...refs])]
          : s.favourites.filter((ref) => !refs.includes(ref)),
      });
      return run(patch, async () => {
        await io.ensureContainers([""]);
        await setFavourites(preferences, refs, enabled);
        return patch;
      });
    },
    [io, preferences, run],
  );
  /** `from`: the photos, when they left the library too recently to be among the trash shown. */
  const restore = useCallback(
    (urls: string[], from: readonly LibraryPhoto[] = []): Promise<boolean> => {
      let complete = true;
      /** What comes back, as far as it is known here. */
      const back = new Map(
        from.length
          ? from.map((photo) => [photo.ref, photo])
          : baseline.current.trash
              .filter((item) => urls.includes(item.url))
              .map(({ photo, record: { originalUrl } }): [string, LibraryPhoto] => [
                `${originalUrl}#it`,
                {
                  ...photo,
                  url: originalUrl,
                  ref: `${originalUrl}#it`,
                  etag: null,
                  readOnly: false,
                },
              ]),
      );
      const returned = (s: Snapshot, photos: Iterable<LibraryPhoto>) => {
        const there = new Set(s.photos.map(({ ref }) => ref));
        return orderLibrary([...s.photos, ...[...photos].filter(({ ref }) => !there.has(ref))]);
      };
      const patch: Patch = (s) => ({
        ...s,
        photos: returned(s, back.values()),
        trash: s.trash.filter((item) => !urls.includes(item.url)),
      });
      const returning = new Set(back.keys());
      return run(patch, async () => {
        // A photo should come back only once its files are private again, so that none is shared
        // unsaid. If that takes too long it comes back open to the same people as before. The wait
        // is part of the save, so that emptying the trash can't overtake it.
        await access.settled(returning, CLOSING_WAIT_MS);
        const restored: string[] = [];
        const failures: Failure[] = [];
        const tick = counting("Restoring", urls.length);
        await collect(
          urls,
          async (url) => {
            const outcome = await restorePhoto(io, url);
            if (outcome.ok) restored.push(`${outcome.value}#it`);
            else failures.push({ url, error: outcome.error });
            tick();
            return [];
          },
          WRITES_AT_ONCE,
        );
        if (restored.length) void access.add({ op: "unseal", refs: restored });
        const failed = new Set(failures.map(({ url }) => url));
        markUnrestored(
          urls.filter((url) => !failed.has(url)),
          false,
        );
        if (failures.length) {
          markUnrestored([...failed], true);
          complete = false;
          toast.error(
            `${plural(failures.length, "photo")} couldn't be restored. ${
              failures.length === 1 ? "It is" : "They are"
            } still in the trash.`,
            {
              duration: Number.POSITIVE_INFINITY,
              id: `photos-restore:${urls[0]}`,
              action: { label: "Try again", onClick: () => void restore([...failed]) },
            },
          );
        }
        if (restored.length) announce(`${plural(restored.length, "photo")} restored`);
        return (s) => ({
          ...s,
          photos: returned(
            s,
            restored.flatMap((ref) => back.get(ref) ?? []),
          ),
          trash: s.trash.filter((item) => !urls.includes(item.url) || failed.has(item.url)),
        });
      }).then((ok) => ok && complete);
    },
    [io, run, access, markUnrestored, counting],
  );
  /** `left` settles once nothing shows the photos any more, and they stay in the library until then. */
  const moveToTrash = useCallback(
    (photos: LibraryPhoto[], left?: Promise<void>) => {
      let complete = true;
      const urls: string[] = [];
      const moved = new Set<string>();
      const refs = new Set(photos.map((photo) => photo.ref));
      const patch: Patch = (s) => ({
        ...s,
        photos: s.photos.filter((photo) => !refs.has(photo.ref)),
      });
      const move = async (): Promise<Patch> => {
        const failures: unknown[] = [];
        const sealing = access.prepare({
          op: "seal",
          refs: photos.filter(({ readOnly }) => !readOnly).map(({ ref }) => ref),
        });
        const tick = counting("Deleting", photos.length);
        const moveOne = async (photo: LibraryPhoto) => {
          if (photo.readOnly) {
            failures.push(new Error("Imported photos are read-only"));
            return;
          }
          let operation = trashOperations.current.get(photo.url);
          if (!operation) {
            // Recover an incomplete move after a reload as well as within this session.
            const recovery = baseline.current.trash.find(
              (item) =>
                item.record.originalUrl === photo.url &&
                item.record.actor === session.webId &&
                !item.record.state &&
                item.url.endsWith(".ttl"),
            );
            operation = recovery
              ? recovery.url.slice(`${io.root}.trash/`.length, -4)
              : crypto.randomUUID();
            trashOperations.current.set(photo.url, operation);
          }
          const outcome = await trashPhoto(
            io,
            photo.url,
            operation,
            session.webId,
            new Date().toISOString(),
          );
          if (!outcome.ok) {
            failures.push(outcome.error);
            return;
          }
          trashOperations.current.delete(photo.url);
          urls.push(outcome.value);
          moved.add(photo.ref);
        };
        const byRef = new Map(photos.map((photo) => [photo.ref, photo]));
        await collect(
          [...byRef.keys()],
          async (ref) => {
            await moveOne(byRef.get(ref) as LibraryPhoto);
            tick();
            return [];
          },
          WRITES_AT_ONCE,
        );
        // Nobody else may open a deleted photo. Also after a failure: the move may have gone
        // through although its answer was lost. A photo still in the library is left as it was.
        if (photos.some(({ readOnly }) => !readOnly)) void sealing.run();
        else sealing.cancel();
        complete = failures.length === 0;
        if (failures.length)
          toast.error(
            `${failures.length} photo${failures.length === 1 ? "" : "s"} couldn't be deleted. ${
              failures.some((error) => statusOf(error) === 412)
                ? "An item changed elsewhere. Your photos have been refreshed."
                : "Please try again."
            }`,
          );
        return (s) => ({ ...s, photos: s.photos.filter((photo) => !moved.has(photo.ref)) });
      };
      const start = () => run(patch, move);
      const moving = left ? left.then(start) : start();
      // Offered as soon as the photos are gone from the screen, so that Ctrl+Z means this deletion
      // and not the change before it. The undo waits until they were moved.
      const own = photos.filter(({ readOnly }) => !readOnly);
      if (own.length) {
        const correct = offerUndo(deletedMessage(own), async () => {
          await moving;
          // Whatever couldn't be deleted is in the library still.
          if (!urls.length) return true;
          return restore(
            urls,
            photos.filter(({ ref }) => moved.has(ref)),
          );
        });
        // What couldn't be deleted is said on its own; this counts only what was.
        void moving.then(() => {
          const gone = own.filter(({ ref }) => moved.has(ref));
          if (gone.length === own.length) return;
          if (!gone.length) return correct(undefined);
          correct(`Deleted ${gone.length} of ${own.length} photos`);
        });
      }
      return moving.then((ok) => ok && complete);
    },
    [io, run, access, session.webId, restore, counting, offerUndo],
  );
  const purge = useCallback(
    (urls: string[]) => {
      const patch: Patch = (s) => ({
        ...s,
        trash: s.trash.filter((item) => !urls.includes(item.url)),
      });
      return run(patch, async () => {
        const { purged, failures } = await purgePhotos(io, urls, counting("Deleting", urls.length));
        access.dropSealed(
          baseline.current.trash
            .filter((item) => purged.includes(item.url))
            .map(({ record }) => `${record.originalUrl}#it`),
        );
        const items = baseline.current.trash
          .filter((item) => purged.includes(item.url))
          .map(({ record }) => record.originalUrl);
        if (items.length)
          void import("../lib/data/access-jobs").then(({ forgetPurged }) =>
            forgetPurged({ session, io }, items),
          );
        if (failures.length) throw failures[0]?.error;
        announce("Photos permanently deleted");
        return patch;
      });
    },
    [io, run, access, counting, session],
  );
  const resume = useCallback(
    (urls: string[]) =>
      run(
        (s) => s,
        async () => {
          const moved = baseline.current.trash.filter((item) => urls.includes(item.url));
          const sealing = access.prepare({
            op: "seal",
            refs: moved.map(({ record }) => `${record.originalUrl}#it`),
          });
          try {
            for (const url of urls) {
              const outcome = await resumeTrash(io, url);
              if (!outcome.ok) throw outcome.error;
            }
          } finally {
            void sealing.run();
          }
          const message = deletedMessage(moved.map(({ photo }) => photo));
          announce(message);
          offerUndo(message, () => restore(urls));
          return (s) => s;
        },
      ),
    [io, run, access, restore, offerUndo],
  );
  /** Save a caption, keywords or details; the photo's own file never changes. */
  const editPhoto = useCallback(
    (photo: LibraryPhoto, changes: PhotoChanges, after?: () => Promise<void>) => {
      const patch: Patch = (s) => ({
        ...s,
        photos: s.photos.map((item) =>
          item.ref === photo.ref ? changePhoto(item, changes) : item,
        ),
      });
      return run(patch, async () => {
        const saved = await writePhoto(photo, changes);
        await after?.();
        return (s) => ({
          ...s,
          photos: s.photos.map((item) => (item.ref === saved.ref ? saved : item)),
        });
      });
    },
    [writePhoto, run],
  );
  /**
   * Turn a photo a quarter to the right. Only how it is shown is saved, with a new thumbnail:
   * the original file keeps every byte, so turning it back loses nothing.
   */
  const rotate = useCallback(
    async (photo: LibraryPhoto) => {
      const orientation = quarterTurn(photo.exif.orientation ?? 1);
      const { pixelWidth, pixelHeight } = photo.exif;
      return editPhoto(photo, { exif: { ...photo.exif, orientation } }, async () => {
        const { thumbnailUrl } = photo;
        if (!thumbnailUrl || !pixelWidth || !pixelHeight) return;
        try {
          const image = mediaCache(session).use(photo.contentUrl);
          try {
            const { src } = await image.ready;
            const original = await (await fetch(src)).blob();
            const thumbnail = await browserEncoder.thumbnail(
              original,
              thumbnailPlan(pixelWidth, pixelHeight, orientation),
            );
            await io.replaceThumbnail(thumbnailUrl, thumbnail);
          } finally {
            image.release();
          }
        } catch {
          toast.warning("The photo was turned, but its small preview wasn't updated.");
        }
        mediaCache(session).forget(thumbnailUrl);
      });
    },
    [editPhoto, io, session],
  );
  useEffect(() => {
    const store = uploadStore(session.webId, session.storageUrl);
    const work = uploadWork({
      session,
      options: { verifyDestination, verifyNewDocument },
      verifyDestination,
      confirmWrite,
      photos: async () => {
        await firstRead.current?.promise;
        return baseline.current.photos;
      },
    });
    let landed: LibraryPhoto[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      timer = undefined;
      const photos = landed;
      landed = [];
      if (!alive.current || !photos.length) return;
      // A listing that is on its way may have been made before these arrived.
      arrived.current.push(...photos);
      baseline.current = {
        ...baseline.current,
        photos: withArrived(baseline.current.photos, photos),
      };
      setStatus("ready");
      redraw();
    };
    const opened = new UploadQueue(
      {
        ...work,
        store,
        // Phones hold a few large pictures in memory at most.
        parallel: window.matchMedia?.("(pointer: coarse)").matches ? 2 : 4,
        uploaded: async (url) => {
          landed.push(...(await loadLibraryPhotos(io, url)));
          timer ??= setTimeout(show, 300);
        },
        idle: () => {
          clearTimeout(timer);
          show();
          if (alive.current) void refreshAgain.current();
        },
      },
      `photos-upload:${session.storageUrl}`,
    );
    uploading.current = opened;
    setUploadQueue(opened);
    let signingOut = false;
    // Sign-out counts what is still to upload, so it waits until that is on this device.
    const settled = registerOpenCopy(session.webId, () => {
      signingOut = true;
      opened.close();
      return opened.settled;
    });
    void opened.settled.then(settled);
    return () => {
      clearTimeout(timer);
      const left = opened.close();
      uploading.current = undefined;
      // Its own notice says what is left, here or in the tab where the person signs out.
      signingOut ||= signedOutAccounts().some(({ webId }) => webId === session.webId);
      if (left && !signingOut)
        toast(`${plural(left, "photo")} still to upload. Open Photos to go on.`, {
          id: "photos-upload-left",
        });
    };
  }, [session, io, verifyDestination, verifyNewDocument, confirmWrite, redraw]);
  useEffect(() => {
    if (status === "ready" || status === "empty") uploadQueue?.start();
  }, [uploadQueue, status]);
  /** Takeout upload IDs per item, so a retry reuses the prepared upload. */
  const takeoutIds = useRef(new WeakMap<TakeoutItem, string>());
  // A retry can belong to a newly created album whose name differs from the folder's.
  const takeoutAlbums = useRef(new WeakMap<TakeoutPlan, Map<string, string>>());
  /** Frees the prepared copies kept for retrying these items. */
  const discardTakeout = useCallback(
    (items: readonly TakeoutItem[]) => {
      for (const item of items) {
        const id = takeoutIds.current.get(item);
        if (id) io.uploads.delete(id);
        takeoutIds.current.delete(item);
      }
    },
    [io],
  );
  /**
   * Imports a Takeout plan in batches (each one queued write) and files the saved
   * photos into albums. Progress goes to `onProgress` rather than the upload panel,
   * so a large library doesn't add thousands of rows, toasts or announcements.
   */
  const importTakeout = useCallback(
    async (
      plan: TakeoutPlan,
      stripLocation: boolean,
      progress: { onProgress?: (done: number, total: number) => void; onAlbums?: () => void } = {},
    ): Promise<TakeoutImportResult> => {
      importing.current += 1;
      try {
        const destinations = takeoutAlbums.current.get(plan) ?? new Map<string, string>();
        const result = await importTakeoutPlan(plan, {
          upload: async (items) => {
            let results: UploadResult[] = [];
            // uploadFiles asks for one ID per file, in order.
            let next = 0;
            await run(
              (s) => s,
              async () => {
                results = await uploadFiles(
                  io,
                  items.map((item) => ({
                    name: item.name,
                    original: item.file,
                    metadata: item.metadata,
                  })),
                  {
                    encoder: browserEncoder,
                    stripLocation,
                    verifyDestination,
                    confirmWrite,
                    now: new Date().toISOString(),
                    id: () => {
                      const item = items[next++] as TakeoutItem;
                      const id = takeoutIds.current.get(item) ?? crypto.randomUUID();
                      takeoutIds.current.set(item, id);
                      return id;
                    },
                  },
                );
                return (s) => s;
              },
            );
            const partly = results.filter((result) => result.ok && result.leftOut).length;
            if (partly)
              toast(
                `${plural(partly, "video")} imported without subtitles or chapters that hold a location, or that can't be checked for one.`,
                { duration: 15_000 },
              );
            return items.map((item, index): string | TakeoutFailure => {
              const result = results[index];
              if (!result) return { kind: "pod" };
              if (result.ok) return `${result.url}#it`;
              return result.error instanceof LocationStripError
                ? { kind: "photo", reason: result.error.message }
                : takeoutFailure(result.error, item.file.type, stripLocation);
            });
          },
          findAlbum: (title) =>
            destinations.get(title) ??
            baseline.current.albums.find((album) => album.name === title)?.url,
          addToAlbum: async (url, title, refs) => {
            // A folder name is never permission to share. Keep private matches together, but
            // import separately if the album is shared or its access rules cannot be read.
            const viewers = await sharedWith(session, url, "addition").catch(() => undefined);
            if (!viewers || viewers.length) {
              const taken = new Set(baseline.current.albums.map(({ name }) => name));
              let name = `${title} (imported)`;
              for (let i = 2; taken.has(name); i++) name = `${title} (imported ${i})`;
              const separate = await newAlbum(name, refs);
              if (separate) destinations.set(title, separate);
              return Boolean(separate);
            }
            return addToAlbum(url, refs, [], `Added photos to ${title}`);
          },
          createAlbum: async (title, refs) => Boolean(await newAlbum(title, refs)),
          ...progress,
        });
        if (result.retry) takeoutAlbums.current.set(result.retry, destinations);
        return result;
      } finally {
        importing.current -= 1;
        if (alive.current) await refresh();
      }
    },
    [io, run, addToAlbum, newAlbum, refresh, verifyDestination, confirmWrite, session],
  );
  /** An edited photo as a new file, with what the library knows about the original. */
  const makeCopy = useCallback(
    async (photo: LibraryPhoto, image: ImageBitmap, edit: Edit, type: string): Promise<NewCopy> => {
      const taken = takenAt(photo);
      return {
        id: crypto.randomUUID(),
        file: {
          name: editedName(photo.name, type),
          original: await editedCopy(image, edit, type),
          metadata: {
            // Its own file holds no date, and the copy belongs beside the original.
            ...(taken ? { dateTimeOriginal: `${taken}Z` } : {}),
            ...(photo.exif.location ? { location: photo.exif.location } : {}),
            ...(photo.description ? { description: photo.description } : {}),
          },
        },
      };
    },
    [],
  );
  /**
   * Saves a copy in the library. Asking again with the same copy, after an answer that was lost,
   * finds the one that was saved and makes no second one.
   */
  const saveCopy = useCallback(
    async ({ id, file }: NewCopy): Promise<{ photo?: LibraryPhoto | undefined } | undefined> => {
      let photo: LibraryPhoto | undefined;
      const saved = await run(
        (s) => s,
        async () => {
          const [result] = await uploadFiles(io, [file], {
            encoder: browserEncoder,
            // Made here from pixels alone: it holds only the place that the library shows.
            stripLocation: false,
            verifyDestination,
            confirmWrite,
            now: new Date().toISOString(),
            id: () => id,
          });
          if (!result?.ok) throw result?.error;
          // Shown at once: the library may not be read again until later. It is saved either way.
          const landed = await loadLibraryPhotos(io, result.url).catch(() => []);
          photo = landed[0];
          return (s) => ({ ...s, photos: withArrived(s.photos, landed) });
        },
      );
      if (!saved) return undefined;
      const ref = `${io.root}items/${id}.ttl#it`;
      return { photo: photo ?? baseline.current.photos.find((item) => item.ref === ref) };
    },
    [io, run, verifyDestination, confirmWrite],
  );
  /** What was kept to try this copy again is no longer needed. */
  const forgetCopy = useCallback(({ id }: NewCopy) => void io.uploads.delete(id), [io]);
  // Progress is shown in the same place, so the message's time starts once that has ended.
  const said = !saving && !accessProgress && announcement;
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(announce, 6_000, "");
    return () => clearTimeout(timer);
  }, [said]);
  return {
    ...snapshot,
    status,
    failure,
    reading,
    saving,
    counted,
    announcement,
    session,
    io,
    refresh,
    newAlbum,
    addToAlbum,
    editAlbum,
    removeAlbum,
    restoreAlbum,
    favourite,
    moveToTrash,
    restore,
    unrestored,
    resume,
    purge,
    editPhoto,
    rotate,
    makeCopy,
    saveCopy,
    forgetCopy,
    access,
    accessProgress,
    uploads,
    upload: (files: readonly File[], stripLocation: boolean) => {
      if (files.length) uploading.current?.add(files, stripLocation);
    },
    pauseUploads: () => uploading.current?.pause(),
    resumeUploads: () => uploading.current?.resume(),
    stopUploads: () => uploading.current?.stop(),
    retryUploads: (stripLocation: boolean) => uploading.current?.tryAgain(stripLocation),
    uploadDuplicates: () => uploading.current?.uploadDuplicates(),
    dismissUploads: () => uploading.current?.dismiss(),
    importTakeout,
    discardTakeout,
  };
}
export function PhotosProvider({
  session,
  keep = true,
  children,
}: {
  session: PodSession;
  /** Whether this device may keep a copy of the library; null while that isn't known. */
  keep?: boolean | null;
  children: ReactNode;
}) {
  const value = usePhotosState(session, keep);
  return <Context value={value}>{children}</Context>;
}
export function usePhotos() {
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("PhotosProvider is required");
  return value;
}
