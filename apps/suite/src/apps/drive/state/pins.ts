// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { cacheProvenance, createPageCache, purgeForWebId } from "@jeswr/solid-offline";
import { createPodClient } from "@jeswr/storage-client";
import { parentOf } from "../lib/files/paths";
import { boundedBlob } from "../lib/preview/image-resolver";
import {
  changeSaved,
  clearSaved,
  type DrivePin,
  type DriveScope,
  pinRoot,
  pinScope,
  savedItems,
  visibleTarget,
} from "./saved-items";

const MiB = 1024 * 1024;
const maxItems = 128;
const running = new Map<string, AbortController>();
const purging = new Map<string, Promise<void>>();

function copyCache(scope: DriveScope, signal: AbortSignal, url: string, network?: typeof fetch) {
  const storageRoot = pinRoot(url, scope.storageUrl);
  if (!storageRoot) throw new Error("Can't pin this item.");
  return createPageCache({
    webId: pinScope(scope),
    storageRoot,
    fetch:
      network ??
      (async () => {
        throw new Error("No network in saved copies");
      }),
    usable: () => !signal.aborted && scope.active?.() !== false,
    isOnline: () => !!network,
  });
}
async function exclusive<T>(scope: DriveScope, work: (signal: AbortSignal) => Promise<T>) {
  const key = pinScope(scope);
  if (running.has(key) || purging.has(key))
    throw new Error("Wait for the current offline operation to finish.");
  const controller = new AbortController();
  running.set(key, controller);
  const run = () => work(controller.signal);
  try {
    return await (globalThis.navigator?.locks
      ? navigator.locks.request(key, { signal: controller.signal }, run)
      : run());
  } finally {
    if (running.get(key) === controller) running.delete(key);
  }
}

export async function purgeDrivePins(scope: DriveScope) {
  const key = pinScope(scope);
  running.get(key)?.abort();
  const existing = purging.get(key);
  if (existing) return existing;
  const work = async () => {
    let failed = false;
    try {
      clearSaved(scope);
    } catch {
      failed = true;
    }
    const result = await purgeForWebId(key);
    if (failed || result.dbBlocked || result.errors.length)
      throw new Error("Could not remove all offline Drive copies.");
  };
  const pending = globalThis.navigator?.locks ? navigator.locks.request(key, work) : work();
  purging.set(key, pending);
  try {
    await pending;
  } finally {
    purging.delete(key);
  }
}

async function evict(
  scope: DriveScope,
  target: string,
  urls: Iterable<string>,
  signal: AbortSignal,
) {
  const kept = new Set(savedItems(scope).pins.flatMap((pin) => pin.items));
  const cache = copyCache(scope, signal, target);
  try {
    for (const url of urls) if (!kept.has(url)) await cache.notify({ type: "Delete", object: url });
  } finally {
    cache.close();
  }
}
export function unpin(scope: DriveScope, url: string) {
  return exclusive(scope, async (signal) => {
    const previous = savedItems(scope).pins.find((p) => p.url === url);
    if (!previous) return;
    changeSaved(scope, (prefs) => {
      prefs.pins = prefs.pins.filter((p) => p.url !== url);
    });
    await evict(scope, url, previous.items, signal);
  });
}

/** Browsing saved files never substitutes cached bytes into a mutation or contacts a pod. */
export async function savedFile(scope: DriveScope, url: string) {
  const allowed = () => savedItems(scope).pins.some((pin) => pin.items.includes(url));
  if (url.endsWith("/") || !allowed()) throw new Error("Not pinned");
  const cache = copyCache(scope, new AbortController().signal, url);
  try {
    const response = await cache.fetch(url);
    if (!response.ok || cacheProvenance(response) !== "stale")
      throw new Error("Missing offline copy");
    const blob = await response.blob();
    if (!allowed()) throw new Error("No longer pinned");
    return blob;
  } finally {
    cache.close();
  }
}

/** Use the SDK's bounded read cache only for explicit copies. The shell worker
 * still serves navigations. Live Drive reads and the write outbox are untouched.
 * A pin is admitted only after a second, cache-only read succeeds. */
export function pinItem(
  scope: DriveScope & { fetch: typeof fetch; publicFetch?: typeof fetch },
  url: string,
) {
  return exclusive(scope, async (signal) => {
    const root = pinRoot(url, scope.storageUrl);
    const shared = root !== scope.storageUrl;
    const read = shared ? scope.publicFetch : scope.fetch;
    if (!root || !read) throw new Error("Can't pin this item.");
    const previous = savedItems(scope).pins.find((p) => p.url === url);
    const pin: DrivePin = { url, items: [], saved: Date.now(), partial: false };
    const queue = [{ url, depth: 0 }];
    const seen = new Set([url]);
    const warmed = new Set<string>();
    let remaining = 32 * MiB;
    let requests = 0;
    const online = copyCache(scope, signal, url, async (input, init) => {
      const req = new Request(input, init);
      // As in ForeignPreviewScope, never use the account transport outside
      // its storage. Only the exact selected file may be requested.
      if (shared && req.url !== url) throw new Error("Outside selected file");
      const response = await read(req.url, {
        method: "GET",
        ...(shared
          ? { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" }
          : { headers: req.headers }),
        redirect: "error",
        signal: req.signal,
      });
      if (response.redirected || (response.url && response.url !== req.url))
        throw new Error("Unexpected offline copy address");
      if (response.status !== 200) return response;
      const limit = Math.min(remaining, req.url.endsWith("/") ? MiB : 8 * MiB);
      const body = await boundedBlob(response, limit, req.signal);
      if (!body) {
        remaining -= limit;
        throw new Error("Offline copy too large");
      }
      remaining -= body.size;
      return new Response(body, { headers: response.headers });
    });
    const offline = copyCache(scope, signal, url);
    const warm: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      if (
        req.method !== "GET" ||
        ++requests > maxItems ||
        remaining <= 0 ||
        !visibleTarget(req.url, root) ||
        !seen.has(req.url)
      )
        throw new Error("Outside pin budget");
      warmed.add(req.url);
      const response = await online.fetch(req);
      if (!response.ok || cacheProvenance(response) === "stale") throw new Error("Not refreshed");
      const saved = await offline.fetch(req.url, { headers: req.headers });
      if (!saved.ok || cacheProvenance(saved) !== "stale") throw new Error("Not cached");
      return response;
    };
    try {
      let discovery = true;
      const client = url.endsWith("/")
        ? await createPodClient({
            storage: scope.storageUrl,
            signal,
            fetch: (input, init) => (discovery ? scope.fetch(input, init) : warm(input, init)),
          })
        : undefined;
      discovery = false;
      for (const current of queue) {
        signal.throwIfAborted();
        if (scope.active?.() === false) throw new Error("Account changed");
        if (requests >= maxItems || remaining <= 0) {
          pin.partial = true;
          break;
        }
        try {
          if (current.url.endsWith("/") && client) {
            const page = await client.storage.list(current.url, {
              signal,
              maxBytes: MiB,
            });
            for (const item of page.items) {
              if (
                !visibleTarget(item.url, scope.storageUrl) ||
                parentOf(item.url) !== current.url ||
                seen.has(item.url)
              )
                continue;
              if (
                item.url.endsWith("/") !== (item.kind === "container") ||
                seen.size >= maxItems ||
                current.depth >= 8
              ) {
                pin.partial = true;
                continue;
              }
              seen.add(item.url);
              queue.push({ url: item.url, depth: current.depth + 1 });
            }

            // A cursor is not an admitted child resource. Don't follow arbitrary page links.
            if (page.next) pin.partial = true;
          } else await warm(current.url, { signal });
          pin.items.push(current.url);
        } catch {
          signal.throwIfAborted();
          if (current.url === url) throw new Error("Couldn't save this item offline.");
          pin.partial = true;
        }
      }
      signal.throwIfAborted();
      changeSaved(scope, (prefs) => {
        prefs.pins = [...prefs.pins.filter((p) => p.url !== url), pin];
      });
      return pin;
    } finally {
      online.close();
      offline.close();
      if (!signal.aborted && scope.active?.() !== false)
        await evict(scope, url, new Set([...warmed, ...(previous?.items ?? [])]), signal);
    }
  });
}
