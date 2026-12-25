// AUTHORED-BY Claude Opus 5.6
/**
 * What was playing, so Music can offer it again next time. It stays on this device, holds song
 * addresses only, belongs to one account and goes when that account signs out.
 */
import type { RepeatMode } from "../lib/queue";

export interface SavedQueue {
  readonly tracks: readonly string[];
  readonly index: number;
  readonly elapsed: number;
  readonly repeat: RepeatMode;
  /** While shuffled: the places in `tracks`, in the order from before shuffling. */
  readonly order?: readonly number[] | undefined;
}
export interface QueueMemory {
  load(): SavedQueue | undefined;
  save(queue: SavedQueue): void;
  clear(): void;
}
type Account = { readonly webId: string; readonly storageUrl: string };

/** A longer queue is not worth the space: it is remembered from the current song onwards. */
const MAX_TRACKS = 500;
export const queueKey = ({ webId, storageUrl }: Account) =>
  `music:queue:1:${JSON.stringify([webId, storageUrl])}`;

function parse(text: string | null): SavedQueue | undefined {
  if (!text) return undefined;
  try {
    const value = JSON.parse(text) as Partial<SavedQueue> | null;
    const { tracks, index, elapsed, repeat, order } = value ?? {};
    if (
      !Array.isArray(tracks) ||
      tracks.length > MAX_TRACKS ||
      tracks.some((track) => typeof track !== "string") ||
      !Number.isSafeInteger(index) ||
      typeof elapsed !== "number" ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      (repeat !== "off" && repeat !== "all" && repeat !== "one")
    )
      return undefined;
    const shuffled =
      Array.isArray(order) &&
      order.length === tracks.length &&
      new Set(order).size === tracks.length &&
      order.every((place) => Number.isInteger(place) && place >= 0 && place < tracks.length);
    return {
      tracks,
      index: index as number,
      elapsed,
      repeat,
      ...(shuffled ? { order } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Private browsing can block storage; music plays without a memory then. */
function attempt<T>(work: (storage: Storage) => T): T | undefined {
  try {
    return work(localStorage);
  } catch {
    return undefined;
  }
}

const signOutKey = (account: Account) => `music:signed-out:${JSON.stringify(account.webId)}`;
/** Tell this browser's other tabs, whose players would otherwise write the queue down again. */
export function announceSignOut(account: Account): void {
  attempt((storage) => {
    storage.setItem(signOutKey(account), "");
    storage.removeItem(signOutKey(account));
  });
}
/** The account signed out in another tab, or the browser's saved data was cleared there. */
export function onSignOutElsewhere(account: Account, listener: () => void): () => void {
  const heard = ({ key }: StorageEvent) => {
    if (key === null || key === signOutKey(account)) listener();
  };
  window.addEventListener("storage", heard);
  return () => window.removeEventListener("storage", heard);
}

export function queueMemory(account: Account): QueueMemory {
  const key = queueKey(account);
  return {
    load: () => attempt((storage) => parse(storage.getItem(key))),
    save({ tracks, index, elapsed, repeat, order }) {
      const from = tracks.length > MAX_TRACKS ? Math.min(index, tracks.length - MAX_TRACKS) : 0;
      const saved: SavedQueue = {
        tracks: tracks.slice(from, from + MAX_TRACKS),
        index: index - from,
        elapsed,
        repeat,
        order: order
          ?.map((place) => place - from)
          .filter((place) => place >= 0 && place < Math.min(MAX_TRACKS, tracks.length - from)),
      };
      attempt((storage) => storage.setItem(key, JSON.stringify(saved)));
    },
    clear: () => void attempt((storage) => storage.removeItem(key)),
  };
}

/** How loud music is on this device, whoever is listening. */
const VOLUME = "music:volume";
export const DEFAULT_VOLUME = 0.8;
export function savedVolume(): number {
  const volume = Number.parseFloat(attempt((storage) => storage.getItem(VOLUME)) ?? "");
  return volume >= 0 && volume <= 1 ? volume : DEFAULT_VOLUME;
}
export const saveVolume = (volume: number) =>
  void attempt((storage) => storage.setItem(VOLUME, String(volume)));
