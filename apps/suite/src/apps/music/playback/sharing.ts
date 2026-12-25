// AUTHORED-BY Claude Opus 5.6
/**
 * What is still being copied for others when Music closes. It lives above every app, so that
 * sharing a long playlist finishes while the person does something else in the suite. The work
 * itself comes with Music, which takes it back when it is opened again.
 */
import type { PodSession } from "@/lib/session/pod-session";

export interface Copying {
  readonly name: string;
  readonly href: string;
  readonly done: number;
  readonly total: number;
}
export interface UnfinishedSharing {
  readonly account: Pick<PodSession, "webId" | "storageUrl">;
  subscribe(listener: () => void): () => void;
  copying(): Copying | undefined;
  /** Copies no more of this list until the person asks for it. */
  stopCopying(): void;
  dispose(): void;
}
export type SharingHold<T extends UnfinishedSharing = UnfinishedSharing> = ReturnType<
  typeof createSharingHold<T>
>;

export function createSharingHold<T extends UnfinishedSharing>() {
  const listeners = new Set<() => void>();
  let kept: T | undefined;
  let unsubscribe = () => {};
  let copying: Copying | undefined;
  const notify = () => {
    copying = kept?.copying();
    for (const listener of [...listeners]) listener();
  };
  const set = (next: T | undefined) => {
    unsubscribe();
    kept = next;
    unsubscribe = next?.subscribe(notify) ?? (() => {});
    notify();
  };
  return {
    getState: () => copying,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get busy() {
      return kept !== undefined;
    },
    /** Music has closed before this was finished. */
    keep(work: T) {
      set(work);
    },
    /** It has finished. */
    finished(work: T) {
      if (kept === work) set(undefined);
    },
    /** What was left unfinished for this account, to go on with. */
    find: ({ webId, storageUrl }: UnfinishedSharing["account"]): T | undefined =>
      kept?.account.webId === webId && kept.account.storageUrl === storageUrl ? kept : undefined,
    /** Music is open, and this looks after the sharing from here on. */
    take(work: T) {
      const former = kept;
      if (former) set(undefined);
      if (former !== work) former?.dispose();
    },
    /** The person has left the account. */
    end() {
      const former = kept;
      set(undefined);
      former?.dispose();
    },
    stop: () => kept?.stopCopying(),
  };
}
