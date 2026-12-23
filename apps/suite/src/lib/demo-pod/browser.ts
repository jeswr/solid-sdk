// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * Browser demo storage. Requests arriving together share a snapshot commit,
 * with a revision compare-and-set in one IndexedDB transaction. A stale tab
 * replays the batch against the winner, including HTTP preconditions. Responses
 * and notifications are released only after the commit is durable.
 */

import { discardUnsentChat } from "../../apps/chat/state/discard-unsent";
import { DEMO_PLAIN_KEY, FRIENDS_ROOT, isDemoAddress } from "./constants";
import { migrateDemoHealthPrivacy } from "./migrate-health";
import { createDemoPod, type DemoPod, type DemoPodSnapshot } from "./pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "./seed";

const DB_NAME = "solid-suite-demo";
const STORE = "pods";
const KEY = DEMO_ROOT;
const CHANNEL = "solid-suite-demo-changes";

interface StoredPod {
  readonly revision: string;
  readonly snapshot: DemoPodSnapshot;
}

/** Thrown when the browser refuses storage, so the demo never accepts edits it would lose. */
export class DemoStorageError extends Error {
  constructor(cause: unknown) {
    super("This browser won't let the demo pod save anything", { cause });
    this.name = "DemoStorageError";
  }
}

/** Without an IndexedDB global (non-browser runtimes) the pod lives in memory. */
function openDb(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === "undefined") return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new DemoStorageError(request.error));
  });
}

function storedPod(value: StoredPod | DemoPodSnapshot | undefined): StoredPod | undefined {
  // Migrate the previous snapshot format on the next successful commit.
  if (value && "version" in value)
    return value.version === 1 ? { revision: "legacy", snapshot: value } : undefined;
  return value;
}

function readStored(db: IDBDatabase): Promise<StoredPod | undefined> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(storedPod(request.result));
    request.onerror = () => reject(request.error);
  });
}

/** The read, revision comparison and write all run in the same IDB transaction. */
function commit(
  db: IDBDatabase,
  expected: string | undefined,
  snapshot: DemoPodSnapshot,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const request = store.get(KEY);
    let committed = false;
    request.onsuccess = () => {
      if (storedPod(request.result)?.revision !== expected) return;
      store.put({ revision: crypto.randomUUID(), snapshot } satisfies StoredPod, KEY);
      committed = true;
    };
    tx.oncomplete = () => resolve(committed);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

let current: Promise<DemoPod> | undefined;
let dispose: (() => void) | undefined;

declare global {
  interface Window {
    // biome-ignore lint/style/useNamingConvention: dev fixture hook shared with Playwright
    __suiteDemoPod?: DemoPod;
  }
}

/** The demo pod behaves like a remote server: unreachable while the browser is offline. */
function offline(pod: DemoPod): DemoPod {
  return {
    ...pod,
    fetch: async (input, init) => {
      if (navigator.onLine === false) throw new TypeError("Demo pod is offline");
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(FRIENDS_ROOT))
        return friendsFetch(input instanceof Request ? input.method : (init?.method ?? "GET"), url);
      if (isDemoAddress(url) && !url.startsWith(DEMO_ROOT))
        return profileFetch(input instanceof Request ? input.method : (init?.method ?? "GET"), url);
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

/** The public profiles of the people in the demo's story, so their names show in every app. */
async function profileFetch(method: string, url: string): Promise<Response> {
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()))
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD, OPTIONS" } });
  const { peopleProfile } = await import("./story/people");
  const body = await peopleProfile(url.split("#")[0] as string);
  return body
    ? new Response(body, { headers: { "content-type": "text/turtle" } })
    : new Response(null, { status: 404 });
}

/**
 * What a new demo starts with. The builder is loaded only here, so reopening a saved demo
 * never downloads it. The browser tests of single apps ask for the plain seed instead, which
 * only fixture builds honour: the story would add to every list that they count.
 */
async function newDemo(): Promise<DemoPodSnapshot> {
  if (
    process.env.NEXT_PUBLIC_DEV_FIXTURES === "1" &&
    typeof localStorage !== "undefined" &&
    localStorage.getItem(DEMO_PLAIN_KEY) !== null
  )
    return createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) }).snapshot();
  const { buildDemoStory } = await import("./story");
  return buildDemoStory(Date.now());
}

/** The tab's stable demo pod facade (created on first use). A failed opening can be tried again. */
export function getDemoPod(): Promise<DemoPod> {
  if (current) return current;
  const opening = openDb().then((db) =>
    connect(db).catch((error: unknown) => {
      db?.close();
      throw error;
    }),
  );
  current = opening;
  opening.catch(() => {
    if (current === opening) current = undefined;
  });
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
    opening.then(
      (pod) => {
        window.__suiteDemoPod = pod;
      },
      () => undefined,
    );
  return opening;
}

async function connect(db: IDBDatabase | undefined): Promise<DemoPod> {
  let stored = db ? await readStored(db) : undefined;
  // While nothing is saved (first use, or another tab has just reset the demo), every
  // request must see the same new pod: its item addresses are random.
  let unsaved: Promise<DemoPodSnapshot> | undefined;
  const open = async (saved: StoredPod | undefined): Promise<DemoPod> => {
    if (saved) unsaved = undefined;
    else
      unsaved ??= newDemo().catch((error: unknown) => {
        unsaved = undefined;
        throw error;
      });
    const snapshot = saved?.snapshot ?? (await (unsaved as Promise<DemoPodSnapshot>));
    return createDemoPod({ root: DEMO_ROOT, snapshot });
  };
  let view = await open(stored);
  if (!db) return offline(view);
  // Upgrade saved demos atomically before exposing them. Never overwrite a
  // concurrent tab's changes or a policy that differs from the old fixture.
  while (stored && (await migrateDemoHealthPrivacy(view))) {
    if (await commit(db, stored.revision, view.snapshot())) break;
    stored = await readStored(db);
    view = await open(stored);
  }
  // Every tab must end up with the same pod, so a new one is used only once it is saved.
  const openSaved = async (): Promise<DemoPod> => {
    for (;;) {
      const saved = await readStored(db);
      const opened = await open(saved);
      if (saved || (await commit(db, undefined, opened.snapshot()))) return opened;
    }
  };
  if (!stored) view = await openSaved();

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
    view = await openSaved();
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
        // a mutation or a conditional read starts from the latest durable revision.
        const latest = durable ? await readStored(db) : undefined;
        const trial = durable ? await open(latest) : view;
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
        if (dirty && !(await commit(db, latest?.revision, trial.snapshot()))) continue;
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
}

/** Throw away the saved demo pod; other tabs reload through the same channel. */
export async function resetDemoPod(): Promise<void> {
  dispose?.();
  dispose = undefined;
  // Queued Chat messages would replay into the fresh pod, or fail there (#601 F14).
  await discardUnsentChat({ webId: DEMO_WEBID, storageUrl: DEMO_ROOT });
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
  const channel =
    typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL);
  channel?.postMessage(DEMO_ROOT);
  channel?.close();
  current = undefined;
}
