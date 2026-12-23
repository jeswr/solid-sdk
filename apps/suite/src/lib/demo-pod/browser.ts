// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * Browser demo storage. Requests arriving together share one commit, with a
 * revision compare-and-set in one IndexedDB transaction. A stale tab replays the
 * batch against the winner, including HTTP preconditions. Responses and
 * notifications are released only after the commit is durable.
 *
 * The pod is stored as a full snapshot plus a log of later commits (storage.ts), so an
 * edit costs what it changed rather than a copy of the whole pod.
 */

import { discardUnsentChat } from "../../apps/chat/state/discard-unsent";
import { FRIENDS_ROOT } from "./constants";
import { migrateDemoHealthPrivacy } from "./migrate-health";
import { createDemoPod, type DemoPod } from "./pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "./seed";
import { clearStored, commit, isCurrent, openDb, readStored, type StoredPod } from "./storage";

export { DemoStorageError } from "./storage";

const CHANNEL = "solid-suite-demo-changes";

let current: Promise<DemoPod> | undefined;
let dispose: (() => void) | undefined;

declare global {
  interface Window {
    // biome-ignore lint/style/useNamingConvention: dev fixture hook shared with Playwright
    __suiteDemoPod?: DemoPod;
  }
}

/** The tab's stable demo pod facade (created on first use). */
/** The demo pod behaves like a remote server: unreachable while the browser is offline. */
function offline(pod: DemoPod): DemoPod {
  return {
    ...pod,
    fetch: async (input, init) => {
      if (navigator.onLine === false) throw new TypeError("Demo pod is offline");
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(FRIENDS_ROOT))
        return friendsFetch(input instanceof Request ? input.method : (init?.method ?? "GET"), url);
      return pod.fetch(input, init);
    },
  };
}

/**
 * The fictional friends' pod holds what the demo inbox announces as shared with the demo user.
 * It is read-only, never persisted, and built on first use.
 */
let friends: Promise<DemoPod> | undefined;
async function friendsFetch(method: string, url: string): Promise<Response> {
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()))
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD, OPTIONS" } });
  friends ??= import("./seed-friends").then(async ({ seedFriendsPod }) =>
    createDemoPod({ root: FRIENDS_ROOT, seed: await seedFriendsPod(Date.now()) }),
  );
  return (await friends).fetch(url, { method });
}

/** A pod over the stored state, or a freshly seeded one when nothing is stored. */
async function openView(stored: StoredPod | undefined): Promise<DemoPod> {
  return stored
    ? createDemoPod({ root: DEMO_ROOT, snapshot: stored.snapshot })
    : createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
}

export function getDemoPod(): Promise<DemoPod> {
  current ??= (async () => {
    const db = await openDb();
    let stored = db ? await readStored(db) : undefined;
    let view = await openView(stored);
    if (!db) return offline(view);
    // Upgrade saved demos atomically before exposing them. Never overwrite a
    // concurrent tab's changes or a policy that differs from the old fixture.
    while (stored && (await migrateDemoHealthPrivacy(view))) {
      const upgraded = await commit(db, stored, view.snapshot());
      if (upgraded) {
        stored = upgraded;
        break;
      }
      stored = await readStored(db);
      view = await openView(stored);
    }
    if (!stored) {
      stored = await commit(db, undefined, view.snapshot());
      if (!stored) {
        stored = await readStored(db);
        if (stored) view = await openView(stored);
      }
    }
    /** The durable state `view` was built from; undefined after another tab's reset. */
    let base = stored;

    const channel =
      typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL);
    const listeners = new Set<(url: string) => void>();
    let active = true;
    let queue: Promise<unknown> = Promise.resolve();
    const serial = <T>(work: () => Promise<T>): Promise<T> => {
      const pending = queue.then(work);
      queue = pending.catch(() => undefined);
      return pending;
    };
    const notify = (url: string) => {
      for (const listener of listeners) listener(url);
    };
    const reload = async () => {
      const latest = await readStored(db);
      view = await openView(latest);
      base = latest;
    };
    if (channel)
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (typeof event.data !== "string") return;
        const url = event.data;
        void serial(async () => {
          await reload();
          notify(url);
        }).catch(() => undefined);
      };
    dispose = () => {
      active = false;
      channel?.close();
      db.close();
    };

    interface PendingRequest {
      request: Request;
      mutation: boolean;
      durable: boolean;
      body: Uint8Array<ArrayBuffer> | undefined;
      resolve: (response: Response) => void;
      reject: (error: unknown) => void;
    }
    let pending: PendingRequest[] = [];
    const flush = () => {
      const batch = pending;
      pending = [];
      void serial(async () => {
        if (!active) throw new Error("Demo pod session was reset");
        const durable = batch.some((request) => request.durable);
        for (;;) {
          // Plain read batches use the view refreshed by BroadcastChannel. A batch with
          // a mutation or a conditional read runs on a copy of the view, and its responses
          // are released only once that view is proven to be the latest durable revision.
          const trial = durable
            ? createDemoPod({ root: DEMO_ROOT, snapshot: view.snapshot() })
            : view;
          const changed: string[] = [];
          const unsubscribe = trial.subscribe((url) => changed.push(url));
          const responses: Response[] = [];
          let dirty = false;
          try {
            for (const { request, body, mutation } of batch) {
              const response = await trial.fetch(request.url, {
                method: request.method,
                headers: request.headers,
                signal: request.signal,
                ...(body ? { body } : {}),
              });
              responses.push(response);
              dirty ||= mutation && response.ok;
            }
          } finally {
            unsubscribe();
          }
          if (!active) throw new Error("Demo pod session was reset");
          if (dirty) {
            const committed = await commit(db, base, trial.snapshot());
            if (!committed) {
              await reload();
              continue;
            }
            base = committed;
          } else if (durable && !(await isCurrent(db, base))) {
            await reload();
            continue;
          }
          view = trial;
          for (const url of new Set(changed)) {
            notify(url);
            channel?.postMessage(url);
          }
          batch.forEach(({ resolve }, index) => {
            resolve(responses[index] as Response);
          });
          return;
        }
      }).catch((error: unknown) => {
        for (const { reject } of batch) reject(error);
      });
    };
    const fetch: typeof globalThis.fetch = async (input, init) => {
      // Materialise once so retries also work for Requests and streaming bodies.
      const request = new Request(input, init);
      const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
      const body = request.body ? new Uint8Array(await request.arrayBuffer()) : undefined;
      // Batch concurrent requests without artificial network latency. IndexedDB
      // already yields; Drive access rechecks must not pay a delay per request.
      return new Promise<Response>((resolve, reject) => {
        if (!pending.length) queueMicrotask(flush);
        pending.push({
          request,
          body,
          mutation,
          // A conditional read is a precondition check, so it must see the durable pod
          // rather than this tab's view, which another tab's commit may not have refreshed yet.
          durable:
            mutation || request.headers.has("if-match") || request.headers.has("if-none-match"),
          resolve,
          reject,
        });
      });
    };
    return offline({
      root: DEMO_ROOT,
      fetch,
      snapshot: () => view.snapshot(),
      has: (url) => view.has(url),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
  })();
  // Fixture capability is compiled out of ordinary builds. It uses the same durable
  // facade and notifications as the app, including conditional writes.
  // This exposes only the in-browser demo pod (same-origin IndexedDB, which any
  // same-origin script can already read and write). It never exposes a real pod
  // session's fetch or tokens.
  if (
    process.env.NEXT_PUBLIC_DEV_FIXTURES === "1" &&
    typeof window !== "undefined" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname)
  )
    void current.then((pod) => {
      window.__suiteDemoPod = pod;
    });
  return current;
}

/** Throw away the saved demo pod; other tabs reload through the same channel. */
export async function resetDemoPod(): Promise<void> {
  dispose?.();
  dispose = undefined;
  // Queued Chat messages would replay into the fresh pod, or fail there (#601 F14).
  await discardUnsentChat({ webId: DEMO_WEBID, storageUrl: DEMO_ROOT });
  const db = await openDb();
  if (db) {
    await clearStored(db);
    db.close();
  }
  const channel =
    typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL);
  channel?.postMessage(DEMO_ROOT);
  channel?.close();
  current = undefined;
}
