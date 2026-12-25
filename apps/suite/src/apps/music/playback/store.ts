// AUTHORED-BY Claude Opus 5.6
/**
 * The meeting point of the pages and the player. The suite's layout holds this small object; the
 * player itself is downloaded only when Music opens, and whatever is asked of it before it has
 * arrived waits here.
 */
import { createContext } from "react";
import { type AddingStore, createAddingStore } from "./adding";
import type { Player } from "./player";
import { createSharingHold, type SharingHold } from "./sharing";

export interface PlaybackStore {
  readonly player: Player | undefined;
  /** Songs that are being added, for which the session above the apps stays too. */
  readonly adding: AddingStore;
  /** Shared lists that were still being copied when Music closed. */
  readonly sharing: SharingHold;
  /** Whether the player should be running at all. */
  readonly wanted: boolean;
  /** The player could not be downloaded; `retry` asks for it again. */
  readonly failed: boolean;
  subscribe(listener: () => void): () => void;
  fail(): void;
  retry(): void;
  want(): void;
  /** Music has closed: the player stays only while it has a song to play, or work goes on. */
  release(): void;
  attach(player: Player): void;
  detach(player: Player): void;
  run(work: (player: Player) => void): void;
  /** Told when a play has been added to the listening history. */
  onListen(listener: () => void): () => void;
  listened(): void;
}

export function createPlaybackStore(): PlaybackStore {
  const listeners = new Set<() => void>();
  const historians = new Set<() => void>();
  let waiting: ((player: Player) => void)[] = [];
  let player: Player | undefined;
  let wanted = false;
  let failed = false;
  let open = 0;
  const adding = createAddingStore();
  const sharing = createSharingHold();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const rest = () => {
    if (open || !wanted || adding.busy || sharing.busy || player?.getState().started) return;
    wanted = false;
    failed = false;
    waiting = [];
    notify();
  };
  // The songs have been added, or copied, while Music was closed.
  adding.subscribe(rest);
  sharing.subscribe(() => {
    if (!sharing.busy) return rest();
    // Music's parts close one by one, and this one may be the last.
    if (wanted) return;
    wanted = true;
    notify();
  });
  const store: PlaybackStore = {
    adding,
    sharing,
    get player() {
      return player;
    },
    get wanted() {
      return wanted;
    },
    get failed() {
      return failed;
    },
    fail() {
      failed = true;
      notify();
    },
    retry() {
      if (!failed) return;
      failed = false;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    want() {
      open++;
      if (wanted) return;
      wanted = true;
      notify();
    },
    release() {
      open = Math.max(0, open - 1);
      rest();
    },
    attach(next) {
      player = next;
      const work = waiting;
      waiting = [];
      notify();
      for (const run of work) run(next);
    },
    detach(old) {
      if (player !== old) return;
      player = undefined;
      // Nothing asked of one account's player may reach the next account's.
      waiting = [];
      notify();
    },
    run(work) {
      if (player) work(player);
      else if (wanted) {
        waiting.push(work);
        // Pressing Play is as good a reason to try again as pressing Retry.
        store.retry();
      }
    },
    onListen(listener) {
      historians.add(listener);
      return () => historians.delete(listener);
    },
    listened() {
      for (const listener of historians) listener();
    },
  };
  return store;
}

export const PlaybackContext = createContext<PlaybackStore | undefined>(undefined);
