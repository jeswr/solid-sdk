// AUTHORED-BY Claude Opus 5.6
/**
 * Songs on their way into the library. Like the player this lives above every app, so that adding
 * a big folder goes on while the person does something else in the suite. The work itself comes
 * with Music; this only holds how far it is, and the session that outlives Music's own.
 */
import type { PodSession } from "@/lib/session/pod-session";
import type { ImportOptions, ImportOutcome, MusicFile } from "../lib/data/import";

export interface Adding {
  readonly done: number;
  readonly total: number;
  /** The file that was added last. */
  readonly name: string;
  readonly stopping: boolean;
}
export interface Added extends ImportOutcome {
  readonly total: number;
  /** Songs in a form that browsers can't play, by name. */
  readonly unsupported: readonly string[];
}
export interface AddingState {
  readonly adding?: Adding | undefined;
  /** How the last addition ended, until the next begins or Music is opened again. */
  readonly added?: Added | undefined;
}
type Account = Pick<PodSession, "webId" | "storageUrl" | "fetch">;
type Commit = (save: () => Promise<void>) => Promise<void>;
type Work = (
  options: Required<Pick<ImportOptions, "signal" | "onProgress" | "commit">>,
) => Promise<ImportOutcome>;
export type AddingStore = ReturnType<typeof createAddingStore>;

export function createAddingStore() {
  const listeners = new Set<() => void>();
  let state: AddingState = {};
  let lasting: (() => Account) | undefined;
  let commit: Commit | undefined;
  let running: AbortController | undefined;
  let reopen = false;
  const update = (next: AddingState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const stop = () => {
    running?.abort();
    if (state.adding) update({ adding: { ...state.adding, stopping: true } });
  };
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The session above every app. When it ends, because the person leaves the account, so does the work. */
    bind(session: () => Account): () => void {
      lasting = session;
      return () => {
        if (lasting !== session) return;
        lasting = undefined;
        stop();
      };
    },
    /** Requests of this account that also work after Music has closed. */
    lastingFetch(session: Account): typeof globalThis.fetch {
      return (input, init) => {
        const now = lasting?.();
        const same = now?.webId === session.webId && now.storageUrl === session.storageUrl;
        return (same ? now : session).fetch(input, init);
      };
    },
    /**
     * Music is open, and saves new songs in turn with the person's other changes. The answer says
     * whether to show the last result.
     */
    open(turns: Commit): { showResult: boolean; close: () => void } {
      commit = turns;
      const showResult = reopen;
      reopen = false;
      if (!running && !showResult && state.added) update({});
      return {
        showResult,
        close() {
          if (commit === turns) commit = undefined;
        },
      };
    },
    /** The person asked for the result somewhere else in the suite. */
    showWhenOpened() {
      reopen = true;
    },
    async start(
      files: readonly MusicFile[],
      unsupported: readonly string[],
      work: Work,
    ): Promise<Added> {
      const controller = new AbortController();
      const total = files.length;
      running = controller;
      update({ adding: { done: 0, total, name: "", stopping: false } });
      // Going to another app is fine; closing the page would leave the work half done.
      const warn = (event: BeforeUnloadEvent) => event.preventDefault();
      window.addEventListener("beforeunload", warn);
      try {
        const outcome = await work({
          signal: controller.signal,
          commit: (save) => (commit ?? ((run) => run()))(save),
          onProgress: (done, name) =>
            update({ adding: { done, total, name, stopping: controller.signal.aborted } }),
        });
        const added = { ...outcome, total, unsupported };
        running = undefined;
        update({ added });
        return added;
      } finally {
        window.removeEventListener("beforeunload", warn);
      }
    },
    stop,
    get busy() {
      return running !== undefined;
    },
  };
}
