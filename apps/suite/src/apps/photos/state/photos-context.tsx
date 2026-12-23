// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast, type UploadItem } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { groupDirectory } from "../../../shell/groups/client";
import { browserEncoder, LocationStripError } from "../lib/browser/encoder";
import { mediaCache } from "../lib/browser/media-cache";
import { shareAddedPhotos } from "../lib/data/album-groups";
import {
  changeMembers,
  createAlbum,
  createAlbumWriter,
  listAlbums,
  type StoredAlbum,
} from "../lib/data/albums";
import { preferenceStore, setFavourites } from "../lib/data/favourites";
import { extendGroups, removeGroup } from "../lib/data/group-access";
import {
  changePhoto,
  createPhotoWriter,
  type LibraryPhoto,
  listLibrary,
  type PhotoChanges,
} from "../lib/data/library";
import { type AccessChange, changeAccess, photoFiles } from "../lib/data/photo-access";
import {
  destinationConfirmer,
  destinationGuard,
  presetGuard,
  rememberVerifiedDestinations,
} from "../lib/data/private-destination";
import { type Failure, statusOf } from "../lib/data/shared";
import { photoDataStorage } from "../lib/data/storage";
import type { TakeoutItem, TakeoutPlan } from "../lib/data/takeout";
import {
  importTakeoutPlan,
  type TakeoutFailure,
  type TakeoutImportResult,
  takeoutFailure,
} from "../lib/data/takeout-import";
import {
  emptyTrash,
  listTrash,
  purgePhoto,
  restorePhoto,
  resumeTrash,
  type TrashedPhoto,
  trashPhoto,
} from "../lib/data/trash";
import { type UploadResult, uploadFiles } from "../lib/data/upload";
import { quarterTurn } from "../lib/library/turn";
import { type CaptureMetadata, PrivateDestinationError, thumbnailPlan } from "../lib/model";
import { VideoLocationError } from "../lib/model/mp4";

interface Snapshot {
  photos: LibraryPhoto[];
  albums: StoredAlbum[];
  trash: TrashedPhoto[];
  favourites: string[];
  warnings: number;
  albumFailures: Failure[];
}
type Patch = (state: Snapshot) => Snapshot;
const empty: Snapshot = {
  photos: [],
  albums: [],
  trash: [],
  favourites: [],
  warnings: 0,
  albumFailures: [],
};
const Context = createContext<ReturnType<typeof usePhotosState> | null>(null);

function accessFailed(sharing: boolean, retry: () => Promise<void>) {
  toast.error(
    sharing
      ? "Some photos couldn't be shared. People with access may not see all of them yet."
      : "Some photos are still open to people you removed.",
    {
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Try again",
        onClick: () => {
          void retry();
        },
      },
    },
  );
}
function usePhotosState(session: PodSession) {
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
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [announcement, announce] = useState("");
  /** Photo files still being given the access that their album or photo already has. */
  const [accessProgress, setAccessProgress] = useState<{ done: number; total: number }>();
  const baseline = useRef(empty);
  const pending = useRef<{ id: number; patch: Patch }[]>([]);
  /** Takeout imports in progress; they refresh the library once, at their end. */
  const importing = useRef(0);
  const sequence = useRef(0);
  const generation = useRef(0);
  const alive = useRef(true);
  const queue = useRef(Promise.resolve());
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const uploadInputs = useRef(
    new Map<
      string,
      { file: Blob; name: string; stripLocation: boolean; metadata?: CaptureMetadata | undefined }
    >(),
  );
  const cancelled = useRef(new Set<string>());
  const redraw = useCallback(() => {
    if (alive.current)
      setSnapshot(pending.current.reduce((value, item) => item.patch(value), baseline.current));
  }, []);
  const refresh = useCallback(async () => {
    if (pending.current.length) return;
    const request = ++generation.current;
    try {
      const [library, albums, trash, prefs] = await Promise.all([
        listLibrary(io),
        listAlbums(io),
        listTrash(io),
        preferences.read(),
      ]);
      if (!alive.current || request !== generation.current || pending.current.length) return;
      baseline.current = {
        photos: library.items,
        albums: albums.items,
        trash: trash.items,
        favourites: prefs.favourites,
        warnings: library.failures.length + albums.failures.length + trash.failures.length,
        albumFailures: albums.failures,
      };
      redraw();
      setStatus(library.items.length ? "ready" : "empty");
    } catch {
      if (alive.current && request === generation.current) {
        baseline.current = empty;
        redraw();
        setStatus("error");
      }
    }
  }, [io, preferences, redraw]);
  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let live = true;
    // The sample library is downloaded only for the demo.
    const ready =
      session.mode === "demo"
        ? import("../demo/sample").then(({ ensureSample }) => ensureSample(session))
        : Promise.resolve();
    void ready.then(
      () => {
        if (live) return refresh();
      },
      () => live && setStatus("error"),
    );
    const unsubscribe = session.subscribe((url) => {
      if (!url.startsWith(io.root) && !url.startsWith(io.googlePhotos.root)) return;
      ++generation.current;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (live) void refresh();
      }, 120);
    });
    return () => {
      live = false;
      alive.current = false;
      ++generation.current;
      clearTimeout(timer);
      unsubscribe();
      mediaCache(session).clear();
    };
  }, [session, io, refresh]);
  const run = useCallback(
    (patch: Patch, work: () => Promise<Patch>): Promise<boolean> => {
      const id = ++sequence.current;
      ++generation.current;
      pending.current.push({ id, patch });
      redraw();
      setSaving(true);
      let succeeded = false;
      const next = queue.current.then(async () => {
        try {
          const confirmed = await work();
          baseline.current = confirmed(baseline.current);
          succeeded = true;
        } catch (error) {
          toast.error(
            statusOf(error) === 412
              ? "This item changed elsewhere. Your photos have been refreshed."
              : error instanceof PrivateDestinationError
                ? "Photos couldn't confirm that your photo folders are private to you, so this change wasn't saved."
                : "Couldn't save this change. Please try again.",
          );
        } finally {
          pending.current = pending.current.filter((item) => item.id !== id);
          redraw();
          if (alive.current && !pending.current.length) {
            setSaving(false);
            // An import refreshes once at its end, not after every batch.
            if (!importing.current) await refresh();
          }
        }
      });
      queue.current = next;
      return next.then(() => succeeded);
    },
    [redraw, refresh],
  );
  const accessQueue = useRef<Promise<unknown>>(Promise.resolve());
  /** Runs one long change of access at a time and shows how far it is. */
  const trackAccess = useCallback(
    <T,>(total: number, work: (progress: (done: number) => void) => Promise<T>): Promise<T> => {
      const next = accessQueue.current.then(async () => {
        const show = (value?: { done: number; total: number }) => {
          if (alive.current) setAccessProgress(value);
        };
        show({ done: 0, total });
        try {
          return await work((done) => show({ done, total }));
        } finally {
          show();
        }
      });
      accessQueue.current = next.catch(() => {});
      return next;
    },
    [],
  );
  /**
   * Repeats a change of access on the files of some photos, after the album or photo itself was
   * changed. It runs on when the dialog closes; what fails is offered again.
   */
  const changePhotoAccess = useCallback(
    async (files: readonly string[], changes: readonly AccessChange[]) => {
      if (!files.length || !changes.length) return;
      const failed = await trackAccess(files.length, async (progress) => {
        const { VerifiedWacSharingAdapter } = await import(
          "../../../shell/share/verified-wac-adapter"
        );
        return changeAccess(files, changes, () => new VerifiedWacSharingAdapter(session), progress);
      }).catch(() => [...files]);
      if (failed.length && alive.current)
        accessFailed(
          changes.some(({ view }) => view),
          () => changePhotoAccess(failed, changes),
        );
    },
    [session, trackAccess],
  );
  /** The same for a group that was added to, or removed from, an album or photo. */
  const changeGroupAccess = useCallback(
    async (target: string, files: readonly string[], removed: ReadonlyMap<string, Set<string>>) => {
      const added = await trackAccess(files.length, (progress) =>
        extendGroups(session, io.root, target, files, progress),
      ).then(
        () => true,
        () => false,
      );
      if (!added && alive.current)
        accessFailed(true, () => changeGroupAccess(target, files, new Map()));
      for (const [group, keep] of removed) {
        const open = files.filter((file) => !keep.has(file));
        const failed = await trackAccess(open.length, (progress) =>
          removeGroup(session, group, open, progress),
        );
        if (failed.length && alive.current)
          accessFailed(false, () => changeGroupAccess(target, failed, new Map([[group, keep]])));
      }
    },
    [session, io, trackAccess],
  );
  useEffect(() => {
    if (!accessProgress) return;
    // Leaving now would share or unshare only some of the photos.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [accessProgress]);
  /** The people who can already open an album can also open the photos added to it. */
  const shareWithAlbumPeople = useCallback(
    async (album: string, refs: readonly string[]) => {
      const [{ WacSharingAdapter }, { existingAccess }] = await Promise.all([
        import("../../../shell/share/wac-adapter"),
        import("../lib/data/photo-access"),
      ]);
      let changes: AccessChange[];
      try {
        const access = await new WacSharingAdapter(session).load(
          album,
          new AbortController().signal,
        );
        changes = existingAccess(access);
      } catch {
        return; // An album without its own access rules is not shared.
      }
      const added = new Set(refs);
      const files = baseline.current.photos
        .filter(({ ref }) => added.has(ref))
        .flatMap((photo) => photoFiles(io.root, photo.url, photo));
      await changePhotoAccess(files, changes);
    },
    [session, io, changePhotoAccess],
  );
  /** Groups the album is shared with get Viewer access to the photos added to it. */
  const shareWithAlbumGroups = useCallback(
    async (album: string, refs: string[]) => {
      let directory: Awaited<ReturnType<typeof groupDirectory>>;
      try {
        directory = await groupDirectory(session);
      } catch {
        return; // Group sharing is WAC-only; elsewhere no group can hold the album.
      }
      try {
        await shareAddedPhotos(directory, io, album, refs);
      } catch {
        toast.warning(
          "Photos added. Groups sharing this album may not see them yet; add them again to retry.",
        );
      }
    },
    [session, io],
  );
  const editAlbum = useCallback(
    (url: string, transform: (album: StoredAlbum) => StoredAlbum, message = "Album saved") => {
      const patch: Patch = (state) => ({
        ...state,
        albums: state.albums.map((album) => (album.url === url ? transform(album) : album)),
      });
      return run(patch, async () => {
        // Only refs THIS edit's transform added: members someone else (e.g. a group Editor)
        // wrote to the album in the meantime must never be extended to the album's groups.
        let added: string[] = [];
        const saved = await writeAlbum.edit(url, (fresh) => {
          const changed = transform(fresh);
          added = changed.members.filter((member) => !fresh.members.includes(member));
          return changed;
        });
        if (added.length) {
          await shareWithAlbumGroups(url, added);
          void shareWithAlbumPeople(url, added);
        }
        announce(message);
        return (state) => ({
          ...state,
          albums: state.albums.map((album) => (album.url === url ? saved : album)),
        });
      });
    },
    [writeAlbum, run, shareWithAlbumGroups, shareWithAlbumPeople],
  );
  /** Resolves with the new album's address, or undefined when it wasn't saved. */
  const newAlbum = useCallback(
    async (name: string, refs: string[] = []): Promise<string | undefined> => {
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
          announce(`${name} created`);
          return (s) => ({ ...s, albums: [...s.albums, { ...created, members: refs }] });
        },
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
        await writeAlbum.remove(album);
        return patch;
      });
    },
    [writeAlbum, run],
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
  const restore = useCallback(
    (urls: string[]) => {
      const patch: Patch = (s) => ({
        ...s,
        trash: s.trash.filter((item) => !urls.includes(item.url)),
      });
      return run(patch, async () => {
        for (const url of urls) {
          const outcome = await restorePhoto(io, url);
          if (!outcome.ok) throw outcome.error;
        }
        announce(`${urls.length} photo${urls.length === 1 ? "" : "s"} restored`);
        return patch;
      });
    },
    [io, run],
  );
  const moveToTrash = useCallback(
    (photos: LibraryPhoto[]) => {
      let complete = true;
      const refs = new Set(photos.map((photo) => photo.ref));
      const patch: Patch = (s) => ({
        ...s,
        photos: s.photos.filter((photo) => !refs.has(photo.ref)),
      });
      return run(patch, async () => {
        const urls: string[] = [];
        const moved = new Set<string>();
        const failures: unknown[] = [];
        for (const photo of photos) {
          if (photo.readOnly) {
            failures.push(new Error("Imported photos are read-only"));
            continue;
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
            continue;
          }
          trashOperations.current.delete(photo.url);
          urls.push(outcome.value);
          moved.add(photo.ref);
        }
        complete = failures.length === 0;
        if (failures.length)
          toast.error(
            `${failures.length} photo${failures.length === 1 ? "" : "s"} couldn't be moved to trash. ${
              failures.some((error) => statusOf(error) === 412)
                ? "An item changed elsewhere. Your photos have been refreshed."
                : "Please try again."
            }`,
          );
        if (urls.length)
          toast(
            complete
              ? "Moved to trash"
              : `Moved ${urls.length} of ${photos.length} photos to trash`,
            {
              duration: 10000,
              action: {
                label: "Undo",
                onClick: () => restore(urls),
              },
            },
          );
        return (s) => ({ ...s, photos: s.photos.filter((photo) => !moved.has(photo.ref)) });
      }).then((ok) => ok && complete);
    },
    [io, run, session.webId, restore],
  );
  const purge = useCallback(
    (urls?: string[]) => {
      const patch: Patch = (s) => ({
        ...s,
        trash: s.trash.filter(
          (item) => item.status === "needs-recovery" || (urls && !urls.includes(item.url)),
        ),
      });
      return run(patch, async () => {
        if (!urls) {
          const result = await emptyTrash(io);
          if (result.failures.length) throw result.failures[0]?.error;
        } else
          for (const url of urls) {
            const result = await purgePhoto(io, url);
            if (!result.ok) throw result.error;
          }
        announce("Photos permanently deleted");
        return patch;
      });
    },
    [io, run],
  );
  const resume = useCallback(
    (urls: string[]) =>
      run(
        (s) => s,
        async () => {
          for (const url of urls) {
            const outcome = await resumeTrash(io, url);
            if (!outcome.ok) throw outcome.error;
          }
          announce("Move to trash completed");
          toast("Moved to trash", {
            duration: 10000,
            action: { label: "Undo", onClick: () => restore(urls) },
          });
          return (s) => s;
        },
      ),
    [io, run, restore],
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
  /** Resolves with the saved photo's document URL, or undefined when it didn't save. */
  const startUpload = useCallback(
    (id: string): Promise<string | undefined> => {
      const input = uploadInputs.current.get(id);
      if (!input) return Promise.resolve(undefined);
      let saved: string | undefined;
      cancelled.current.delete(id);
      setUploads((items) =>
        items.map((item) => (item.id === id ? { ...item, status: "queued", sent: 0 } : item)),
      );
      return run(
        (s) => s,
        async () => {
          if (cancelled.current.has(id)) return (s) => s;
          setUploads((items) =>
            items.map((item) =>
              item.id === id ? { ...item, status: "uploading", attempt: item.attempt + 1 } : item,
            ),
          );
          const result = (
            await uploadFiles(
              io,
              [{ name: input.name, original: input.file, metadata: input.metadata }],
              {
                encoder: browserEncoder,
                stripLocation: input.stripLocation,
                verifyDestination,
                confirmWrite,
                now: new Date().toISOString(),
                id: () => id,
                onProgress: (_index, percent) =>
                  setUploads((items) =>
                    items.map((item) =>
                      item.id === id ? { ...item, sent: (input.file.size * percent) / 100 } : item,
                    ),
                  ),
              },
            )
          )[0];
          setUploads((items) =>
            items.map((item) =>
              item.id === id
                ? {
                    ...item,
                    status: result?.ok ? "done" : "failed",
                    ...(result?.ok ? {} : { error: "unknown" as const }),
                  }
                : item,
            ),
          );
          if (!result?.ok)
            toast.error(
              result && !result.ok && statusOf(result.error) === 412
                ? "This upload already exists or changed elsewhere. Your library has been refreshed. Check Photos before retrying."
                : result &&
                    !result.ok &&
                    (result.error instanceof LocationStripError ||
                      result.error instanceof VideoLocationError ||
                      result.error instanceof PrivateDestinationError)
                  ? result.error.message
                  : `Couldn't upload ${input.name}. Retry in the upload panel.`,
            );
          else {
            saved = result.url;
            announce(`${input.name} uploaded`);
          }
          return (s) => s;
        },
      ).then(() => saved);
    },
    [io, run, verifyDestination, confirmWrite],
  );
  const upload = useCallback(
    (files: File[], stripLocation: boolean) => {
      const added = files.map((file) => {
        const id = crypto.randomUUID();
        uploadInputs.current.set(id, { file, name: file.name, stripLocation });
        return {
          id,
          name: file.name,
          total: file.size,
          sent: 0,
          status: "queued" as const,
          attempt: 0,
        };
      });
      setUploads((items) => [...items, ...added]);
      for (const item of added) void startUpload(item.id);
    },
    [startUpload],
  );
  /** Takeout upload IDs per item, so a retry reuses the prepared upload. */
  const takeoutIds = useRef(new WeakMap<TakeoutItem, string>());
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
        return await importTakeoutPlan(plan, {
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
            return items.map((item, index): string | TakeoutFailure => {
              const result = results[index];
              if (!result) return { kind: "pod" };
              if (result.ok) return `${result.url}#it`;
              return result.error instanceof LocationStripError
                ? { kind: "photo", reason: result.error.message }
                : takeoutFailure(result.error, item.file.type, stripLocation);
            });
          },
          findAlbum: (title) => baseline.current.albums.find((album) => album.name === title)?.url,
          addToAlbum: (url, title, refs) =>
            editAlbum(
              url,
              (current) => changeMembers(current, refs, true),
              `Added photos to ${title}`,
            ),
          createAlbum: async (title, refs) => Boolean(await newAlbum(title, refs)),
          ...progress,
        });
      } finally {
        importing.current -= 1;
        if (alive.current) await refresh();
      }
    },
    [io, run, editAlbum, newAlbum, refresh, verifyDestination, confirmWrite],
  );
  const cancelUpload = (id: string) => {
    // The model's atomic file pipeline cannot be interrupted safely. Queued files
    // can be cancelled; active files finish and remain visible in the library.
    const item = uploads.find((value) => value.id === id);
    if (item?.status === "uploading") {
      toast("This photo is already saving. You can move it to trash after upload.");
      return;
    }
    cancelled.current.add(id);
    setUploads((items) =>
      items.map((value) => (value.id === id ? { ...value, status: "skipped" } : value)),
    );
  };
  const dismissUploads = () => {
    for (const item of uploads)
      if (["done", "failed", "skipped"].includes(item.status)) {
        uploadInputs.current.delete(item.id);
        io.uploads.delete(item.id);
      }
    setUploads((items) =>
      items.filter((item) => !["done", "failed", "skipped"].includes(item.status)),
    );
  };
  return {
    ...snapshot,
    status,
    saving,
    announcement,
    session,
    io,
    refresh,
    newAlbum,
    editAlbum,
    removeAlbum,
    favourite,
    moveToTrash,
    restore,
    resume,
    purge,
    editPhoto,
    rotate,
    changePhotoAccess,
    changeGroupAccess,
    accessProgress,
    uploads,
    upload,
    importTakeout,
    discardTakeout,
    dismissUploads,
    retryUpload: startUpload,
    cancelUpload,
  };
}
export function PhotosProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const value = usePhotosState(session);
  return <Context value={value}>{children}</Context>;
}
export function usePhotos() {
  const value = useContext(Context);
  if (!value) throw new Error("PhotosProvider is required");
  return value;
}
