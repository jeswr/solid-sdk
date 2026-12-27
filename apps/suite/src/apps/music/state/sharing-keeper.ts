// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Keeps every shared folder the same as its playlist or album while Music is open, and finishes
 * what it was doing when Music closes. One list is worked on at a time, and a change to a list
 * starts it again from what the list is now.
 */
import type { PodSession } from "@/lib/session/pod-session";
import { importProblem } from "../lib/data/import";
import { type Library, loadLibrary } from "../lib/data/library";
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
  resumeSharing,
  startSharing,
} from "../lib/shared/sharing";
import { wantedList } from "../lib/shared/wanted";
import type { Copying, SharingHold, UnfinishedSharing } from "../playback/sharing";
import { unfinishedEndings } from "./unfinished";

export interface SharedJob {
  readonly state: "checking" | "copying" | "done" | "stopped" | "failed" | "ending" | "stuck";
  readonly progress?: SharedProgress | undefined;
  /** Songs whose file is missing from the library. */
  readonly missing?: number;
  readonly error?: unknown;
  /** What the list is called, for when it has left the library. */
  readonly name?: string | undefined;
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

export interface KeeperOptions {
  readonly needed?: (urls: readonly string[]) => Promise<void>;
  /** Must go on working after Music has closed. */
  readonly fetch?: typeof globalThis.fetch;
  /** Who can open a folder, or undefined for nobody else. It rejects when that can't be told. */
  readonly audience?: (folder: string) => Promise<string | undefined>;
}
/** `hold` keeps what is unfinished when Music closes. */
export function createSharingKeeper(
  session: PodSession,
  hold: SharingHold,
  { fetch = session.fetch, audience, needed }: KeeperOptions = {},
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
  /** Endings that this device was asked for and has not been able to finish. */
  const unfinishedHere = unfinishedEndings(session);
  const ends = new Map<string, Promise<void>>();
  /** Folders that are gone while their entry could not be taken out. */
  const gone = new Set<string>();
  /** Lists whose access is being changed by the person at this moment, by how many dialogs. */
  const managed = new Map<string, number>();
  /** Lists of which it is known, since this page opened, whether anyone can open them. */
  const checked = new Set<string>();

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
    const asked = unfinishedHere.folders();
    const lists = Object.fromEntries(
      Object.entries(sharing.lists)
        .filter(([, { folder }]) => !gone.has(folder))
        .map(([id, link]) => [id, asked.has(link.folder) ? { ...link, ending: true } : link]),
    );
    const now = { ...sharing, lists };
    update({ sharing: now });
    return now;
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

  /** Work that nothing else waits for, and that waits for nothing. */
  const counted = <T>(work: Promise<T>): Promise<T> => {
    tasks++;
    return work.finally(() => {
      if (--tasks || !closed) return;
      dispose();
      hold.finished(keeper);
    });
  };
  /**
   * Begins at once, whatever is being copied here or in another tab: copying that meets an ending
   * stops, and takes back what it has just written.
   */
  function end(id: string, name?: string, listGone = false): Promise<void> {
    const ending = ends.get(id);
    if (ending) return ending;
    if (running?.id === id) running.stop.abort();
    const link = state.sharing?.lists[id];
    const what = name ?? state.jobs[id]?.name ?? places.get(id)?.name;
    settled.delete(id);
    show(id, { state: "ending", name: what });
    const work = (async () => {
      // An album that became another one keeps its folder, so that isn't an ending to remember.
      if (link && !listGone) unfinishedHere.add(link.folder);
      try {
        const { recorded } = await endSharing(id, place, { known: link, gone: listGone });
        if (!link) return;
        if (recorded) unfinishedHere.remove(link.folder);
        else {
          gone.add(link.folder);
          unfinishedHere.add(link.folder);
        }
      } catch (error) {
        show(id, { state: "stuck", error, name: what });
        throw error;
      } finally {
        ends.delete(id);
        await load().catch(() => {});
      }
      show(id, undefined);
    })();
    const all = counted(work);
    ends.set(id, all);
    return all;
  }
  /** A folder that was made ready. Closed too early, a page leaves it without what belongs in it. */
  async function settleAudience(id: string, link: SharedLink): Promise<void> {
    if (!audience || !link.ready || managed.has(id) || checked.has(link.folder)) return;
    let someone: string | undefined;
    try {
      someone = await audience(sharedFolder(storage, link.folder));
    } catch {
      // Unknown changes nothing, and is asked again with the next look at the library.
      return;
    }
    const now = state.sharing?.lists[id];
    if (disposed || managed.has(id) || now?.folder !== link.folder || now.ending) return;
    checked.add(link.folder);
    if (!someone && link.active) return void (await end(id));
    if (!someone || link.active) return;
    await startSharing(id, links);
    await load();
    later(id);
  }
  /** Songs that left a list don't wait for the copying of another one. */
  async function takeOut(id: string, link: SharedLink): Promise<void> {
    const wanted = await wantedText(id, link);
    if (!wanted || settled.get(id) === wanted.text) return;
    if (await matches(fetch, storage, link, wanted.list)) return;
    await reconcile(id, { fetch, storage, links, onlyRemove: true });
  }
  async function work(id: string): Promise<void> {
    waiting.delete(id);
    const link = state.sharing?.lists[id];
    if (!link || disposed) return;
    if (link.ending) return end(id);
    const wanted = await wantedText(id, link);
    if (!link.active) {
      if (wanted || managed.has(id)) return;
      // The library here may be older than the list.
      const now = await loadLibrary(fetch, storage);
      if (!managed.has(id) && !(await wantedList(now, storage, id, link.key)))
        await end(id, undefined, true);
      return;
    }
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
        needed,
        signal: stop.signal,
        onProgress(progress) {
          if (!ends.has(id)) show(id, { state: link.paused ? "stopped" : "copying", progress });
        },
      });
      if (ends.has(id)) return;
      const { progress, missing } = outcome;
      if (outcome.state === "removed" || outcome.state === "unfilled")
        return await end(id, undefined, outcome.state === "removed");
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
      if (state.jobs[id]?.state === "stuck" || ends.has(id)) return;
      // Another try would only fill it up again, so it waits for the person or for a change.
      if (wanted && importProblem(error) === "full") settled.set(id, wanted.text);
      show(id, { state: "failed", progress: state.jobs[id]?.progress, error });
    } finally {
      running = undefined;
    }
  }
  const inQueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = counted(queue.then(task));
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
        if (link.ending) {
          void end(id).catch(() => {
            // Its job already says what went wrong.
          });
          continue;
        }
        void counted(settleAudience(id, link)).catch(() => {
          // Asked again with the next look at the library.
        });
        if (running && running.id !== id && link.active)
          void counted(takeOut(id, link)).catch(() => {
            // It is done when its turn comes.
          });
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
      if (ends.has(id) || state.sharing?.lists[id]?.ending) await end(id);
      // Its last folder has been deleted, but the entry could not be taken out then.
      const known = gone.size ? (await links.load()).lists[id] : undefined;
      if (known && gone.has(known.folder)) {
        const { recorded } = await endSharing(id, place, { known });
        if (!recorded) throw new Error("The former sharing could not be taken out");
      }
      const folder = await prepareSharing(id, place);
      await load();
      return folder;
    },
    /** Someone can open the list now: fill it, unless the person has stopped the copying. */
    async start(id: string): Promise<void> {
      await startSharing(id, links);
      await load();
      settled.delete(id);
      later(id);
    },
    /** Goes on after `stop`. */
    async resume(id: string): Promise<void> {
      await resumeSharing(id, links);
      await load();
      settled.delete(id);
      later(id);
    },
    /** The person is choosing who can open it; the answer says that they have finished. */
    manage(id: string): () => void {
      managed.set(id, (managed.get(id) ?? 0) + 1);
      return () => {
        const left = (managed.get(id) ?? 1) - 1;
        if (left) return void managed.set(id, left);
        managed.delete(id);
        // Whatever they chose is looked at once more, in case this page closes or fails first.
        const folder = state.sharing?.lists[id]?.folder;
        if (folder) checked.delete(folder);
      };
    },
    stop,
    retry(id: string): void {
      settled.delete(id);
      later(id);
    },
    /** Closes the folder to everyone else now, and then deletes it. */
    end: (id: string, name?: string): Promise<void> => end(id, name),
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
      // An ending that did not finish the last time doesn't wait for the library.
      if (unfinishedHere.folders().size)
        void load()
          .then(({ lists }) => {
            for (const [id, { ending }] of Object.entries(lists))
              if (ending) end(id).catch(() => {});
          })
          .catch(() => {});
      const unsubscribe = now.subscribe((url) => {
        if (url === settings) void load().catch(() => {});
      });
      return () => {
        unsubscribe();
        closed = true;
        if (tasks) hold.keep(keeper);
        else dispose();
      };
    },
  };
  return keeper;
}
