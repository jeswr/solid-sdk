// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What Drive may change, delete, add to and share. Menus, keyboard shortcuts, drag and drop and
 * the actions themselves all ask here, so that no way in follows a rule of its own.
 */
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import type { AppSlug } from "@jeswr/suite-ui";
import type { DriveItem } from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { isWorkbookLike } from "../client/workbook";

/** The storage someone is signed in to, and Drive's own folder in it once that is known. */
export interface Place {
  readonly storageUrl: string;
  readonly driveRoot?: string | undefined;
}
type Subject = Pick<DriveItem, "url" | "workbook" | "workbookUnknown" | "target">;

/** The apps whose documents Drive can share, rename, copy and delete the way the app does. */
export type ManagedApp = "docs" | "sheets" | "slides";

/** The app to ask when a document in it is changed from Drive, by where the document is kept. */
export function managedBy(item: Subject, storageUrl: string): ManagedApp | undefined {
  const url = item.target ?? item.url;
  if (!isOwnStorage(url, storageUrl)) return undefined;
  const within = (folder: string) =>
    isDirectChild(url.replace(/\/$/, ""), new URL(folder, storageUrl).href);
  if (url.endsWith("/"))
    return (item.workbook || item.target) && within("sheets/") ? "sheets" : undefined;
  if (!url.endsWith(".ttl")) return undefined;
  return within("docs/") ? "docs" : within("slides/") ? "slides" : undefined;
}

/** Top-level folders each app looks after. A name that is not here is the person's own. */
const APP_FOLDERS: Readonly<Record<string, AppSlug>> = {
  bookmarks: "bookmarks",
  calendar: "calendar",
  chat: "chat",
  contacts: "contacts",
  docs: "docs",
  events: "events",
  forms: "forms",
  health: "health",
  journal: "journal",
  mail: "mail",
  media: "media",
  money: "money",
  music: "music",
  notes: "notes",
  photos: "photos",
  places: "places",
  "pod-docs": "docs",
  recipes: "recipes",
  sheets: "sheets",
  slides: "slides",
  tasks: "tasks",
  trips: "trips",
  wallet: "wallet",
  whiteboards: "whiteboard",
};
const SUITE_FOLDERS = new Set([
  "agent",
  "apps",
  "inbox",
  "integrations",
  "private",
  "profile",
  "settings",
  "templates",
]);

/** Who looks after a folder or anything inside it: an app, the suite itself, or the person. */
export function keeperOf(url: string, storageUrl: string): AppSlug | "suite" | undefined {
  if (!isOwnStorage(url, storageUrl)) return undefined;
  const segment = url.slice(new URL(storageUrl).href.length).split(/[/?#]/)[0] ?? "";
  if (Object.hasOwn(APP_FOLDERS, segment)) return APP_FOLDERS[segment];
  return SUITE_FOLDERS.has(segment) || segment.startsWith("contacts-") ? "suite" : undefined;
}

/** Inside Drive's folder, or a place of the person's own beside it. */
function isPersonal(url: string, { storageUrl, driveRoot }: Place): boolean {
  if (!isOwnStorage(url, storageUrl)) return false;
  if (driveRoot && driveRoot !== storageUrl && url.startsWith(driveRoot)) return true;
  return url !== storageUrl && keeperOf(url, storageUrl) === undefined;
}

/**
 * Whether Drive may rename or move what is at this address. An app's own files are laid out for
 * that app, so changing them here could break it. The pod's top folder, Drive's own folder and
 * any folder that holds it stay where they are, or My Drive could no longer be found.
 */
export function mayChange(url: string, place: Place): boolean {
  // Until Drive's folder is known, nothing can be told apart from it.
  if (!place.driveRoot || (url.endsWith("/") && place.driveRoot.startsWith(url))) return false;
  return isPersonal(url, place);
}

/** Whether something may be put into this folder. */
export function mayAddTo(folder: string, place: Place): boolean {
  return folder === place.driveRoot || isPersonal(folder, place);
}

/** Rename, move and copy: a workbook is a folder of Sheets' own files, so it stays whole there. */
export function mayMove(item: Subject, place: Place): boolean {
  return !isWorkbookLike(item) && mayChange(item.url, place);
}

/** Rename and make a copy: a document keeps its file, and its app gives it the new title. */
export function mayRename(item: Subject, place: Place): boolean {
  return managedBy(item, place.storageUrl) !== undefined || (!item.target && mayMove(item, place));
}

/** Delete: a document goes to the trash, and comes back, whole. */
export function mayDelete(item: Subject, place: Place): boolean {
  if (managedBy(item, place.storageUrl)) return true;
  // What stands for a note in a folder can be taken out of it, but the note is deleted in Notes.
  return !item.workbook && !item.target && mayMove(item, place);
}

/**
 * Share: who can open an app's files or settings is for that app to manage, and the pod's top
 * folder holds all of them. For another person's item, its owner's storage decides.
 */
export function mayShare(item: Subject, place: Place): boolean {
  if (!isOwnStorage(item.url, place.storageUrl)) return !item.target;
  if (managedBy(item, place.storageUrl)) return true;
  if (item.target) return false;
  return mayAddTo(item.url, place) && item.url !== place.storageUrl;
}
