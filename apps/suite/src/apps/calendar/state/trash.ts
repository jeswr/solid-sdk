// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { PrivateContainerError } from "@/lib/private-container-error";
import { CalendarHttpError } from "../lib/model";
import { isNetworkUnavailable, networkUnavailable } from "./outbox";
import type { CalendarAccount, EventWrite } from "./repository";

/** How long a deleted event stays in Trash at least. */
export const TRASH_DAYS = 30;
/** How often a page that stays open looks for events that have been in Trash too long. */
const SWEEP_MS = 24 * 60 * 60 * 1000;

export interface Deletion {
  undo: (() => Promise<void>) | undefined;
  /** Whether a copy is in Trash; undefined while the deletion waits, or when none is due. */
  kept: boolean | undefined;
}
type Delete = Extract<EventWrite, { kind: "delete" }>;
// Trash itself is only brought in once something is deleted.
const store = () => import("./trash-store");

/** Answers that say nothing about the request, only that it can't be dealt with now. */
const PASSING = new Set([408, 425, 429, 500, 502, 503, 504]);
const isRefusal = (error: unknown) => {
  const status = (error as { status?: unknown } | undefined)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && !PASSING.has(status);
};
/** A full pod, or one that doesn't know the request, won't take a copy later either. */
const NEVER = new Set([501, 507]);
const takesNoCopy = (error: unknown) =>
  isRefusal(error) || NEVER.has((error as { status?: number } | undefined)?.status ?? 0);
/** The account, noting what went wrong on the way to its pod: the checks made there don't say. */
function watched(account: CalendarAccount) {
  let trouble: unknown;
  return {
    account: {
      ...account,
      fetch: async (...asked: Parameters<typeof globalThis.fetch>) => {
        try {
          const response = await account.fetch(...asked);
          if (PASSING.has(response.status)) trouble = new CalendarHttpError(response.status, null);
          return response;
        } catch (error) {
          trouble = error;
          throw error;
        }
      },
    },
    /** What went wrong since it was last asked. */
    trouble() {
      const found = trouble;
      trouble = undefined;
      return found;
    },
  };
}

/**
 * Keeps what is deleted. The copy is made as the deletion is sent, not when it is asked for, so a
 * deletion that waited for a connection is kept as well. The event goes only after its copy is
 * in place, or once the pod has shown that it can't keep one privately. While the pod can't be
 * asked, the event stays.
 */
export function createTrash(
  /** Rejects with `networkUnavailable` when the pod can't be reached. */
  asker: CalendarAccount,
  on?: {
    /** A deletion nobody waits for any more was sent, and its event isn't in Trash. */
    notKept: (name: string | undefined) => void;
    /** An event stays, because no copy could be made just now. */
    failed: () => void;
  },
) {
  const { account, trouble } = watched(asker);
  /** Deletions under way on this page, and what became of their copies. */
  const asked = new Map<string, boolean | undefined>();
  /**
   * The copies made from this page and the event each is of, also for a deletion that was sent
   * later or not at all.
   */
  const copies = new Map<string, string>();
  let swept = Number.NEGATIVE_INFINITY;
  function sweep() {
    if (Date.now() - swept < SWEEP_MS) return;
    swept = Date.now();
    void store()
      .then(({ loadTrash }) => loadTrash(account))
      .catch(() => {
        swept = Number.NEGATIVE_INFINITY;
      });
  }
  return {
    /** Runs `remove` with an address for the copy, and says what came of both. */
    async deleting(remove: (keep: string) => Promise<Deletion["undo"]>): Promise<Deletion> {
      const keep = trashAddress(account.storageUrl);
      asked.set(keep, undefined);
      try {
        const undo = await remove(keep);
        const kept = asked.get(keep);
        return {
          kept,
          undo:
            undo &&
            (async () => {
              await undo();
              // A copy that stays by mistake is found out when it is restored.
              const url = copies.get(keep);
              if (url)
                await store()
                  .then(({ dropUnused }) => dropUnused(account, url, keep))
                  .catch(() => undefined);
            }),
        };
      } finally {
        asked.delete(keep);
      }
    },
    /** Sends a deletion, with a copy to Trash before it when it asks for one. */
    async removing<T>({ url, keep }: Delete, send: () => Promise<T>): Promise<T> {
      if (!keep) return send();
      trouble();
      const kept = await store()
        .then(({ keepCopy }) => keepCopy(account, url, keep))
        .then(
          () => {
            copies.set(keep, url);
            return true;
          },
          async (error: unknown) => {
            const cause = trouble() ?? error;
            // Without a connection the deletion waits, and its copy with it.
            if (!navigator.onLine || isNetworkUnavailable(cause)) throw networkUnavailable();
            if (cause === error) {
              if (takesNoCopy(error)) return false;
              // This says that the folder wasn't shown to be private, not whether it was asked.
              if (error instanceof PrivateContainerError) {
                const audience = await store().then(({ trashAudience }) => trashAudience(account));
                if (audience === "others" || audience === "unknown") return false;
              }
            }
            // Whoever waits for the deletion speaks of any other failure.
            if (!asked.has(keep) || cause instanceof CalendarHttpError) on?.failed();
            throw cause;
          },
        );
      const name =
        kept || asked.has(keep)
          ? undefined
          : await store()
              .then(({ nameOf }) => nameOf(account, url))
              .catch(() => undefined);
      let result: T;
      try {
        result = await send();
      } catch (error) {
        // After any other answer the event may still go: its copy stays.
        if (kept && isRefusal(error))
          await store()
            .then(({ dropUnused }) => dropUnused(account, url, keep))
            .catch(() => undefined);
        throw error;
      }
      if (asked.has(keep)) asked.set(keep, kept);
      else if (!kept) on?.notKept(name);
      if (kept) sweep();
      return result;
    },
  };
}
export type Trash = ReturnType<typeof createTrash>;

/** Beside the calendars, in a folder that no calendar reads its events from. */
export const trashFolder = (storageUrl: string) => new URL("calendar/.trash/", storageUrl).href;
const trashAddress = (storageUrl: string) =>
  new URL(`${crypto.randomUUID()}.ttl`, trashFolder(storageUrl)).href;
