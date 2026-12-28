// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * What Media keeps in the pod beside its entries: covers someone chose, and their yearly goals.
 * Both are in folders of their own inside the media folder, so the shelf never reads them as
 * entries, and both folders are proven to be the owner's alone before anything is written.
 */
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { isStrongEtag } from "@/lib/strong-etag";
import type { ShelfKind } from "./view";

export type RequirePrivate = (container: string, created: boolean) => Promise<void>;
export type Goals = Readonly<Record<string, number>>;
/** A goal was changed on a different device while its form was open. */
export class GoalChanged extends Error {
  constructor(readonly goals: Goals) {
    super("This goal changed on another device.");
  }
}
export class UnreadableGoals extends Error {}
export const MAX_GOAL = 999;
/** What a goal is kept under: a year, or a year and a kind for one that counts only that. */
export const goalKey = (year: number, kind: "all" | ShelfKind) =>
  kind === "all" ? String(year) : `${year}-${kind}`;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 64 * 1024;
const PASSIVE_IMAGE = /^image\/(?:jpeg|png|webp|gif|avif)$/;
/** Pictures kept for the session, so that going back to the shelf does not read them again. */
const KEPT_IMAGES = 60;
interface Picture {
  blob: Blob;
  etag: string | null;
}
async function samePicture(left: Blob, right: Blob) {
  if (left.type !== right.type || left.size !== right.size) return false;
  const bytes = new Uint8Array(await right.arrayBuffer());
  return new Uint8Array(await left.arrayBuffer()).every((byte, index) => byte === bytes[index]);
}

const missing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
/** Only whole goals for four-digit years, of a kind or of everything; anything else in the file is ignored. */
function goalsIn(file: Readonly<Record<string, unknown>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(file).filter((entry): entry is [string, number] => {
      const [year, goal] = entry;
      return (
        /^[1-9]\d{3}(?:-(?:film|tv|book|game))?$/.test(year) &&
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
      await storage.create(parent, null, { kind: "container", exactUrl: url });
      created = true;
    }
    await requirePrivate(url, created);
    parent = url;
  }
  return parent;
}
export function mediaFiles(
  storage: StorageClient,
  requirePrivate: RequirePrivate,
  requireMember: (url: string) => Promise<void>,
) {
  const media = new URL("media/", storage.root).href;
  const settings = `${media}settings/`;
  const goalsUrl = `${settings}goals.json`;
  const images = new Map<string, Promise<Picture>>();
  const keep = (url: string, picture: Promise<Picture>) => {
    images.set(url, picture);
    if (images.size > KEPT_IMAGES) images.delete(images.keys().next().value as string);
  };
  const pictureAt = async (url: string): Promise<Picture> => {
    const file = await storage.read(url, { maxBytes: MAX_IMAGE_BYTES, revalidate: true });
    const type = (file.contentType ?? "").replace(/;.*/, "").trim().toLowerCase();
    if (!PASSIVE_IMAGE.test(type)) throw new TypeError("This file is not a picture");
    return { blob: new Blob([await file.blob()], { type }), etag: file.etag };
  };
  let shown: Goals | undefined;
  let reading = 0;
  const folder = (name: string) => privateFolder(storage, requirePrivate, ["media", name]);
  async function readSettings() {
    const file = await storage
      .read(goalsUrl, { maxBytes: MAX_SETTINGS_BYTES, revalidate: true })
      .catch((error: unknown) => {
        if (missing(error)) return undefined;
        throw error;
      });
    if (!file) return { stored: {}, etag: null, editable: true, text: undefined };
    const text = await file.text();
    const value: unknown = JSON.parse(text);
    // Check again on opening the year, even when the goal hasn't changed. A policy
    // set separately on this file can override the private settings folder.
    await requirePrivate(media, false);
    await requirePrivate(settings, false);
    await requireMember(goalsUrl);
    const known = typeof value === "object" && value !== null && !Array.isArray(value);
    const editable = known && isStrongEtag(file.etag);
    return {
      stored: known ? (value as Record<string, unknown>) : {},
      etag: file.etag,
      editable,
      text,
    };
  }
  return {
    /** Folders are found again by name, which only Solid storage promises. */
    canStore: storage.protocol === "solid",
    owns: (url: string) => url.startsWith(storage.root),
    /** An image in this pod, read with the person's own access. */
    async readImage(url: string): Promise<Blob> {
      let picture = images.get(url);
      if (!picture) {
        picture = pictureAt(url);
        keep(url, picture);
        picture.catch(() => {
          if (images.get(url) === picture) images.delete(url);
        });
      }
      return (await picture).blob;
    },
    async saveCover(picture: Blob): Promise<string> {
      if (picture.size > MAX_IMAGE_BYTES) throw new TypeError("This cover is too large");
      const covers = await folder("covers");
      const extension = picture.type === "image/webp" ? "webp" : "jpg";
      const url = `${covers}${crypto.randomUUID()}.${extension}`;
      await requireMember(url);
      const saved = await storage.create(covers, picture, {
        contentType: picture.type,
        exactUrl: url,
      });
      let etag = saved.etag;
      if (saved.etagSource !== "response" || !isStrongEtag(etag)) {
        const current = await pictureAt(url);
        if (!(await samePicture(picture, current.blob)))
          throw new Error("Couldn't verify this cover");
        etag = current.etag;
      }
      keep(url, Promise.resolve({ blob: picture, etag }));
      return url;
    },
    /** Delete a cover that this app stored and nothing shows any more. */
    async removeCover(url: string): Promise<void> {
      const covers = `${media}covers/`;
      if (
        !url.startsWith(covers) ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webp|jpg)$/.test(
          url.slice(covers.length),
        )
      )
        return;
      const known = images.get(url);
      if (!known) return;
      const { etag } = await known;
      if (!isStrongEtag(etag) || (await storage.head(url, { revalidate: true })).etag !== etag)
        return;
      await storage.delete(url, { ifMatch: etag });
      images.delete(url);
    },
    async goals(): Promise<Goals> {
      const request = ++reading;
      const values = goalsIn((await readSettings()).stored);
      if (request === reading) shown = values;
      return values;
    },
    /**
     * Set or clear one goal, by its `goalKey`. The rest of the file stays, also what this version
     * doesn't know: another tab or device may run a newer one.
     */
    async saveGoal(key: string, goal: number | undefined): Promise<Goals> {
      const before = shown;
      const request = ++reading;
      const { stored, etag, editable } = await readSettings();
      if (!editable) throw new UnreadableGoals();
      const current = goalsIn(stored);
      // Keep changes to other goals, ask about this one, and recognise a lost reply.
      if (before && current[key] !== before[key]) {
        if (current[key] === goal) {
          if (request === reading) shown = current;
          return current;
        }
        // Only this goal was shown in the conflict message. The person could still
        // switch the editor to another kind they haven't seen change yet.
        const acknowledged = { ...before };
        if (current[key] === undefined) delete acknowledged[key];
        else acknowledged[key] = current[key];
        if (request === reading) shown = acknowledged;
        throw new GoalChanged(current);
      }
      const next = { ...stored };
      if (goal === undefined) delete next[key];
      else next[key] = goal;
      const body = JSON.stringify(next);
      if (new TextEncoder().encode(body).length > MAX_SETTINGS_BYTES) throw new UnreadableGoals();
      const options = { contentType: "application/json" };
      if (etag) await storage.write(goalsUrl, body, { ...options, ifMatch: etag });
      else {
        await folder("settings");
        await requireMember(goalsUrl);
        await storage.create(settings, body, { ...options, exactUrl: goalsUrl });
      }
      // Acknowledgement alone needn't mean a write or a removal took effect.
      if ((await readSettings()).text !== body) throw new UnreadableGoals();
      const saved = goalsIn(next);
      if (before && request === reading) shown = saved;
      return saved;
    },
  };
}
export type MediaFiles = ReturnType<typeof mediaFiles>;
