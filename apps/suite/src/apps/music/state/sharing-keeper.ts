// AUTHORED-BY Claude Opus 5.6
/**
 * Keeps every shared folder the same as its playlist or album while Music is open, and finishes
 * what it was doing when Music closes. One list is worked on at a time, and a change to a list
 * starts it again from what the list is now.
 */
import type { PodSession } from "@/lib/session/pod-session";
import type { Library } from "../lib/data/library";
import { albumHref, playlistHref } from "../lib/navigation";
import { sharedFolder } from "../lib/shared/address";
import { type SharedLink, type Sharing, sharingStore } from "../lib/shared/links";
import { fingerprintOf } from "../lib/shared/list";
import { matches, reconcile, type SharedProgress } from "../lib/shared/reconcile";
import {
  endSharing,
  moveSharing,
  pauseSharing,
  prepareSharing,
  startSharing,
} from "../lib/shared/sharing";
import { wantedList } from "../lib/shared/wanted";
import type { Copying, SharingHold, UnfinishedSharing } from "../playback/sharing";

export interface SharedJob {
  readonly state: "checking" | "copying" | "done" | "stopped" | "failed" | "ending" | "stuck";
  readonly progress?: SharedProgress | undefined;
  /** Songs whose file is missing from the library. */
  readonly missing?: number;
  readonly error?: unknown;
}
export interface SharingState {
  /** Undefined until the settings have been read. */
  readonly sharing: Sharing | undefined;
  readonly jobs: Readonly<Record<string, SharedJob>>;
}
export type SharingKeeper = ReturnType<typeof createSharingKeeper>;
const EMPTY: SharingState = { sharing: undefined, jobs: {} };

/** Tabs of one browser take turns; other devices are dealt with where the folder is written. */
function inTurn<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const { locks } = navigator;
  return locks ? (locks.request(`music-shared:${folder}`, work) as Promise<T>) : work();
}

/** `fetch` must go on working after Music has closed, and `hold` keeps what is unfinished then. */
export function createSharingKeeper(
  session: PodSession,
  hold: SharingHold,
  fetch: typeof globalThis.fetch = session.fetch,
) {
  const { storageUrl: storage } = session;
  const links = sharingStore(fetch, storage);
  const place = { fetch, storage, owner: session, links };
  const listeners = new Set<() => void>();
  let state = EMPTY;
  let library: Library | undefined;
  let disposed = false;
  let closed = false;
  /** Tasks that are not finished. */
  let tasks = 0;
  /** What lists are called and where they are, for saying so elsewhere in the suite. */
  const places = new Map<string, Pick<Copying, "name" | "href">>();
  let queue: Promise<unknown> = Promise.resolve();
  /** What each folder was last found to match, so that nothing is asked again without a change. */
  const settled = new Map<string, string>();
  const waiting = new Set<string>();
  let running: { id: string; wanted: string; stop: AbortController } | undefined;

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const update = (change: Partial<SharingState>) => {
    if (disposed) return;
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const show = (id: string, job: SharedJob | undefined) => {
    const { [id]: _former, ...others } = state.jobs;
    update({ jobs: job ? { ...others, [id]: job } : others });
  };
  const load = async () => {
    const sharing = await links.load();
    update({ sharing });
    return sharing;
  };
  const wantedText = async (id: string, link: SharedLink) => {
    const wanted = library && (await wantedList(library, storage, id, link.key));
    return wanted && { ...wanted, text: `${link.folder} ${fingerprintOf(wanted.list)}` };
  };

  const dispose = () => {
    disposed = true;
    running?.stop.abort();
  };
  const unfinished: UnfinishedSharing = {
    account: session,
    subscribe,
    copying() {
      const job = running && state.jobs[running.id];
      const place = running && places.get(running.id);
      return job?.state === "copying" && job.progress && place
        ? { ...place, ...job.progress }
        : undefined;
    },
    stopCopying() {
      if (running) void stop(running.id).catch(() => {});
    },
    dispose,
  };

  async function end(id: string) {
    settled.delete(id);
    show(id, { state: "ending" });
    try {
      await endSharing(id, place);
    } catch (error) {
      show(id, { state: "stuck", error });
      throw error;
    } finally {
      await load().catch(() => {});
    }
    show(id, undefined);
  }
  async function work(id: string): Promise<void> {
    waiting.delete(id);
    const link = state.sharing?.lists[id];
    if (!link || disposed) return;
    if (link.ending) return end(id);
    if (!link.active) return;
    const wanted = await wantedText(id, link);
    if (wanted && settled.get(id) === wanted.text) return;
    if (wanted) {
      const { kind, name } = wanted.list;
      places.set(id, { name, href: (kind === "album" ? albumHref : playlistHref)(id) });
    }
    const former = state.jobs[id];
    const stop = new AbortController();
    running = { id, wanted: wanted?.text ?? "", stop };
    try {
      if (!former?.progress) show(id, { state: "checking" });
      if (wanted && (await matches(fetch, storage, link, wanted.list))) {
        const total = wanted.list.songs.length;
        settled.set(id, wanted.text);
        show(id, { state: "done", progress: { done: total, total } });
        return;
      }
      const outcome = await reconcile(id, {
        fetch,
        storage,
        links,
        signal: stop.signal,
        onProgress: (progress) =>
          show(id, { state: link.paused ? "stopped" : "copying", progress }),
      });
      const { progress, missing } = outcome;
      if (outcome.state === "removed" || outcome.state === "unfilled") return await end(id);
      if (outcome.state === "ended") {
        show(id, undefined);
        await load();
        return;
      }
      // While it is paused there is nothing to do but take songs out, which has been done.
      if (wanted && !stop.signal.aborted) settled.set(id, wanted.text);
      if (stop.signal.aborted && waiting.has(id)) return;
      show(id, { state: outcome.state === "complete" ? "done" : "stopped", progress, missing });
    } catch (error) {
      show(id, { state: "failed", progress: state.jobs[id]?.progress, error });
    } finally {
      running = undefined;
    }
  }
  const inQueue = <T>(task: () => Promise<T>): Promise<T> => {
    tasks++;
    const next = queue.then(task).finally(() => {
      if (--tasks || !closed) return;
      dispose();
      hold.finished(keeper);
    });
    queue = next.catch(() => {});
    return next;
  };
  async function stop(id: string): Promise<void> {
    if (running?.id === id) running.stop.abort();
    await pauseSharing(id, links);
    await load();
    const job = state.jobs[id];
    if (job && job.state !== "done") show(id, { ...job, state: "stopped" });
  }
  function later(id: string) {
    if (waiting.has(id)) return;
    waiting.add(id);
    const folder = state.sharing?.lists[id]?.folder ?? id;
    void inQueue(() => inTurn(folder, () => work(id))).catch(() => {
      // Its job already says what went wrong.
    });
  }

  const keeper = {
    ...unfinished,
    getState: () => state,
    subscribe,
    /** Compares every shared list with a library that has just been read in full. */
    async follow(next: Library): Promise<void> {
      library = next;
      const { lists } = await load();
      if (disposed || library !== next) return;
      for (const [id, link] of Object.entries(lists)) {
        if (running?.id === id) {
          const wanted = await wantedText(id, link);
          if (running?.id !== id || running.wanted === (wanted?.text ?? "")) continue;
          later(id);
          running.stop.abort();
        } else later(id);
      }
    },
    /** The folder to give people access to; nothing is in it yet. */
    async prepare(id: string): Promise<string> {
      const folder = await prepareSharing(id, place);
      await load();
      return folder;
    },
    /** Someone can open the list now, or the person chose to go on: fill it. */
    async start(id: string): Promise<void> {
      await startSharing(id, links);
      await load();
      settled.delete(id);
      later(id);
    },
    stop,
    retry(id: string): void {
      settled.delete(id);
      later(id);
    },
    end(id: string): Promise<void> {
      if (running?.id === id) running.stop.abort();
      return inQueue(() => end(id));
    },
    async moved(from: string, to: string): Promise<void> {
      await moveSharing(from, to, links);
      await load();
    },
    wanted: async (id: string) => {
      const link = state.sharing?.lists[id];
      return library && wantedList(library, storage, id, link?.key ?? "not-shared-yet!!");
    },
    folder: (id: string): string | undefined => {
      const link = state.sharing?.lists[id];
      return link?.active && !link.ending ? sharedFolder(storage, link.folder) : undefined;
    },
    async keep(list: Sharing["opened"][number]): Promise<void> {
      update({ sharing: await links.remember(list) });
    },
    async forget(url: string): Promise<void> {
      update({ sharing: await links.forget(url) });
    },
    /**
     * Works from now on, for the session that Music has now. The answer says that Music closes:
     * the lists that are waiting are still finished, unless the person leaves the account.
     */
    open(now: Pick<PodSession, "subscribe"> = session) {
      hold.take(keeper);
      disposed = false;
      closed = false;
      const settings = new URL("music/sharing.json", storage).href;
      const end = now.subscribe((url) => {
        if (url === settings) void load().catch(() => {});
      });
      return () => {
        end();
        closed = true;
        if (tasks) hold.keep(keeper);
        else dispose();
      };
    },
  };
  return keeper;
}
