// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * This device's copy of the queue. It belongs to one account and goes at sign-out.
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
  save(queue: SavedQueue, progressOnly?: boolean): void;
  clear(): void;
}
type Account = { readonly webId: string; readonly storageUrl: string };

/** A longer queue is not worth the space: it is remembered from the current song onwards. */
export const MAX_TRACKS = 500;
export const queueKey = ({ webId, storageUrl }: Account) =>
  `music:queue:1:${JSON.stringify([webId, storageUrl])}`;

export function parseQueue(input: unknown): SavedQueue | undefined {
  const { tracks, index, elapsed, repeat, order } = (input ?? {}) as Partial<SavedQueue>;
  if (
    !Array.isArray(tracks) ||
    tracks.length > MAX_TRACKS ||
    tracks.some((track) => typeof track !== "string" || !track || track.length > 4096) ||
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= tracks.length ||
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
    index,
    elapsed,
    repeat,
    ...(shuffled ? { order } : {}),
  };
}

/** Keep occurrences and the original order together when trimming a long queue. */
export function boundedQueue({ tracks, index, elapsed, repeat, order }: SavedQueue): SavedQueue {
  const from = tracks.length > MAX_TRACKS ? Math.min(index, tracks.length - MAX_TRACKS) : 0;
  return {
    tracks: tracks.slice(from, from + MAX_TRACKS),
    index: index - from,
    elapsed,
    repeat,
    order: order
      ?.map((place) => place - from)
      .filter((place) => place >= 0 && place < Math.min(MAX_TRACKS, tracks.length - from)),
  };
}

/** Private browsing can block storage; music plays without a memory then. */
export function onDevice<T>(work: (storage: Storage) => T): T | undefined {
  try {
    return work(localStorage);
  } catch {
    return undefined;
  }
}

const signOutKey = (account: Account) => `music:signed-out:${JSON.stringify(account.webId)}`;
/** Tell this browser's other tabs, whose players would otherwise write the queue down again. */
export function announceSignOut(account: Account): void {
  onDevice((storage) => {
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
    load: () =>
      onDevice((storage) => {
        const value = JSON.parse(storage.getItem(key) ?? "null");
        if (value?.version === 1)
          return value.owner === account.webId ? parseQueue(value.queue) : undefined;
        return parseQueue(value);
      }),
    save(queue) {
      onDevice((storage) => storage.setItem(key, JSON.stringify(boundedQueue(queue))));
    },
    clear: () => void onDevice((storage) => storage.removeItem(key)),
  };
}

/** How loud music is on this device, whoever is listening. */
const VOLUME = "music:volume";
export const DEFAULT_VOLUME = 0.8;
export function savedVolume(): number {
  const volume = Number.parseFloat(onDevice((storage) => storage.getItem(VOLUME)) ?? "");
  return volume >= 0 && volume <= 1 ? volume : DEFAULT_VOLUME;
}
export const saveVolume = (volume: number) =>
  void onDevice((storage) => storage.setItem(VOLUME, String(volume)));
