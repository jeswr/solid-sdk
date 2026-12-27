// AUTHORED-BY Claude Opus 5.6
/** The lists in the picker, read with Drive's and Photos' own code. Nothing here writes. */
import type { DriveClient, DriveItem } from "@/apps/drive/lib/client/client";
import { isOwnStorage } from "@/apps/drive/lib/client/ownership";
import { asDocument, listDocuments } from "@/apps/drive/lib/documents/documents";
import { subjectOf } from "@/apps/drive/lib/documents/shortcuts";
import { isShortcut } from "@/apps/drive/lib/files/paths";
import { isHidden, surveyTree } from "@/apps/drive/lib/operations/operations";
import { loadTitles, withTitles } from "@/apps/drive/state/documents";
import { listLibrary } from "@/apps/photos/lib/data/library";
import { photoDataStorage } from "@/apps/photos/lib/data/storage";
import { dayOf, UNDATED } from "@/apps/photos/lib/library/dates";
import type { PodSession } from "@/lib/session/pod-session";
import { type Choice, driveChoice, officeChoice, photoChoice } from "./choices";

/** A file in Drive, as the picker shows it. */
export interface DriveFile {
  readonly item: DriveItem;
  readonly choice: Choice;
}

/** Enough to search the Drive of most people with one walk. */
const FOLDERS_READ = 200;
const FILES_KEPT = 5_000;
/** The documents changed last whose titles are read before they show. The rest show a file name. */
const TITLES_READ = 30;

/** Whether to show what other apps made: no, for its address, or as the Office file it becomes. */
export type Documents = boolean | "office";

const newestFirst = (a: DriveItem, b: DriveItem) =>
  (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0);
const asFile =
  (documents: Documents) =>
  (item: DriveItem): DriveFile[] => {
    if (!item.app || documents === true) return [{ item, choice: driveChoice(item) }];
    const choice = documents ? officeChoice(item) : undefined;
    return choice ? [{ item, choice }] : [];
  };

/**
 * A folder's own folders and files. What another app made is left out for a caller that wants
 * files: its bytes are the app's data, which nobody could open as an attachment. Documents with an
 * Office file stay in for one that takes those. A shortcut is the
 * document it stands for, and is left out until that is known.
 */
export function folderView(
  items: readonly DriveItem[],
  storageUrl: string,
  documents: Documents,
): { folders: DriveItem[]; files: DriveFile[] } {
  const seen = new Set<string>();
  const shown = items
    .filter((item) => !isHidden(item) && (item.target || !isShortcut(item.url)))
    .map((item) => asDocument(subjectOf(item), storageUrl))
    // Two shortcuts can stand for one document.
    .filter(({ url }) => !seen.has(url) && seen.add(url))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    folders: shown.filter((item) => item.kind === "folder" && !item.workbook),
    files: shown.filter((item) => item.kind === "file" || item.workbook).flatMap(asFile(documents)),
  };
}

/** Everything in Drive, the files changed last first, for the first page and for search. */
export async function allDriveFiles(
  client: DriveClient,
  root: string,
  documents: Documents,
): Promise<DriveFile[]> {
  const [survey, made] = await Promise.all([
    surveyTree(client, root, { maxContainers: FOLDERS_READ, recent: FILES_KEPT }),
    documents ? listDocuments(client) : undefined,
  ]);
  const files = survey.recent
    .map((item) => asDocument(item as DriveItem, client.storageUrl))
    .filter((item) => !item.app);
  const all = [...files, ...(made?.items ?? [])].sort(newestFirst);
  await loadTitles(client, all.filter(({ app }) => app).slice(0, TITLES_READ));
  return withTitles(client, all).flatMap(asFile(documents));
}

export interface PhotoChoice extends Choice {
  readonly thumbnail: string;
  /** Other words that find it: its caption and tags. */
  readonly words: string;
  /** The day it was taken, as `yyyy-mm-dd`. */
  readonly day?: string;
}

/** The library, newest first. Its sizes come from one listing of the originals, when that works. */
export async function allPhotos(
  session: PodSession,
  client: Pick<DriveClient, "list">,
): Promise<PhotoChoice[]> {
  // The sample library is made when Photos first opens. The picker may well come before that.
  if (session.mode === "demo")
    await (await import("@/apps/photos/demo/sample")).ensureSample(session);
  const storage = photoDataStorage(session.fetch, session.storageUrl, {
    // This client never writes, and refuses if it is ever asked to.
    verifyDestination: async () => false,
  });
  const [library, originals] = await Promise.all([
    listLibrary(storage),
    client.list(new URL("originals/", storage.root).href).catch((): DriveItem[] => []),
  ]);
  const sizes = new Map(originals.map(({ url, size }) => [url, size]));
  return library.items
    .filter((photo) => isOwnStorage(photo.contentUrl, session.storageUrl))
    .map((photo) => {
      const day = dayOf(photo);
      return {
        ...photoChoice(photo, sizes.get(photo.contentUrl)),
        thumbnail: photo.thumbnailUrl ?? (photo.kind === "video" ? "" : photo.contentUrl),
        words: [photo.description, ...photo.keywords].join(" "),
        ...(day === UNDATED ? {} : { day }),
      };
    });
}
