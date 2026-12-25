// AUTHORED-BY Claude Opus 5.6
/**
 * What Media keeps in the pod beside its entries: covers someone chose, and their yearly goals.
 * Both are in folders of their own inside the media folder, so the shelf never reads them as
 * entries, and both folders are proven to be the owner's alone before anything is written.
 */
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { ShelfKind } from "./view";

export type RequirePrivate = (container: string, created: boolean) => Promise<void>;
export type Goals = Readonly<Record<string, number>>;
export const MAX_GOAL = 999;
/** What a goal is kept under: a year, or a year and a kind for one that counts only that. */
export const goalKey = (year: number, kind: "all" | ShelfKind) =>
  kind === "all" ? String(year) : `${year}-${kind}`;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 64 * 1024;
const PASSIVE_IMAGE = /^image\/(?:jpeg|png|webp|gif|avif)$/;
/** Pictures kept for the session, so that going back to the shelf does not read them again. */
const KEPT_IMAGES = 60;

const missing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
/** Only whole goals for four-digit years, of a kind or of everything; anything else in the file is ignored. */
function goalsIn(file: Readonly<Record<string, unknown>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(file).filter((entry): entry is [string, number] => {
      const [year, goal] = entry;
      return (
        /^\d{4}(?:-(?:film|tv|book|game))?$/.test(year) &&
        typeof goal === "number" &&
        Number.isInteger(goal) &&
        goal > 0 &&
        goal <= MAX_GOAL
      );
    }),
  );
}

/** Each of these folders inside the one before it: made, and proven to be the owner's alone. */
export async function privateFolder(
  storage: StorageClient,
  requirePrivate: RequirePrivate,
  path: readonly string[],
): Promise<string> {
  let parent = storage.root;
  for (const step of path) {
    const url = `${parent}${step}/`;
    let created = false;
    try {
      await storage.head(url);
    } catch (error) {
      if (!missing(error)) throw error;
      await storage.create(parent, null, { kind: "container", name: step });
      created = true;
    }
    await requirePrivate(url, created);
    parent = url;
  }
  return parent;
}
export function mediaFiles(storage: StorageClient, requirePrivate: RequirePrivate) {
  const media = new URL("media/", storage.root).href;
  const goalsUrl = `${media}settings/goals.json`;
  const images = new Map<string, Promise<Blob>>();
  const folder = (name: string) => privateFolder(storage, requirePrivate, ["media", name]);
  async function readSettings() {
    try {
      const file = await storage.read(goalsUrl, { maxBytes: MAX_SETTINGS_BYTES });
      const value: unknown = JSON.parse(await file.text());
      const known = typeof value === "object" && value !== null && !Array.isArray(value);
      return { stored: known ? (value as Record<string, unknown>) : {}, etag: file.etag };
    } catch (error) {
      if (missing(error)) return { stored: {}, etag: null };
      throw error;
    }
  }
  return {
    /** Folders are found again by name, which only Solid storage promises. */
    canStore: storage.protocol === "solid",
    owns: (url: string) => url.startsWith(storage.root),
    /** An image in this pod, read with the person's own access. */
    readImage(url: string): Promise<Blob> {
      const kept = images.get(url);
      if (kept) return kept;
      const reading = (async () => {
        const file = await storage.read(url, { maxBytes: MAX_IMAGE_BYTES });
        const blob = await file.blob();
        const type = (file.contentType ?? "").replace(/;.*/, "").trim().toLowerCase();
        if (!PASSIVE_IMAGE.test(type)) throw new TypeError("This file is not a picture");
        return new Blob([blob], { type });
      })();
      images.set(url, reading);
      reading.catch(() => images.delete(url));
      if (images.size > KEPT_IMAGES) images.delete(images.keys().next().value as string);
      return reading;
    },
    async saveCover(picture: Blob): Promise<string> {
      const covers = await folder("covers");
      const extension = picture.type === "image/webp" ? "webp" : "jpg";
      const { url } = await storage.create(covers, picture, {
        contentType: picture.type,
        name: `${crypto.randomUUID()}.${extension}`,
      });
      images.set(url, Promise.resolve(picture));
      return url;
    },
    /** Delete a cover that this app stored and nothing shows any more. */
    async removeCover(url: string): Promise<void> {
      if (!url.startsWith(`${media}covers/`)) return;
      images.delete(url);
      const { etag } = await storage.head(url);
      if (etag) await storage.delete(url, { ifMatch: etag });
    },
    async goals(): Promise<Goals> {
      return goalsIn((await readSettings()).stored);
    },
    /**
     * Set or clear one goal, by its `goalKey`. The rest of the file stays, also what this version
     * doesn't know: another tab or device may run a newer one.
     */
    async saveGoal(key: string, goal: number | undefined): Promise<Goals> {
      const { stored, etag } = await readSettings();
      const next = { ...stored };
      if (goal === undefined) delete next[key];
      else next[key] = goal;
      const body = JSON.stringify(next);
      const settings = await folder("settings");
      const options = { contentType: "application/json" };
      if (etag) await storage.write(goalsUrl, body, { ...options, ifMatch: etag });
      else await storage.create(settings, body, { ...options, name: "goals.json" });
      return goalsIn(next);
    },
  };
}
export type MediaFiles = ReturnType<typeof mediaFiles>;
