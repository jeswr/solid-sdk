// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
"use client";
/**
 * Registers the offline worker from `/service-worker` in production builds only: a development server's
 * chunks change on every edit, and a cached shell would hide them.
 */
import { useEffect } from "react";
import { ACCOUNTS_KEY } from "../lib/accounts-store";
import { FORGET_PAGES, PAGES_CACHE_PREFIX, REMEMBER_PAGE } from "../lib/service-worker";
import { useOptionalAccounts } from "../session/accounts-context";

/** A salted hash of the owning account id, or "" when signed out; never the id itself. */
const PAGES_OWNER_KEY = "suite.sw.pages-owner";
const PAGES_SALT_KEY = "suite.sw.pages-salt";
const PAGES_CLEARED_KEY = "suite.sw.pages-cleared";

const enabled = () =>
  process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
  process.env.NODE_ENV === "production" &&
  "serviceWorker" in navigator;

export function registerServiceWorker(): void {
  if (!enabled()) return;
  void navigator.serviceWorker
    .register("/service-worker", { scope: "/", updateViaCache: "none" })
    .catch(() => {
      /* Offline support is an enhancement; the app works without it. */
    });
}

/** The owner token this tab last reconciled for its own account; undefined before the first check. */
let tabOwner: string | undefined;
/** Bumped by each reconcile, so a slower, superseded switch never records its owner last. */
let reconcileGeneration = 0;
/** A request can spend the whole first visit waiting for the worker to install. */
let pageGeneration = 0;
/** Visits made while we identify the account belong after its initial cleanup. */
let checking: Set<string> | undefined;
/** Another tab may have cleared copies without changing the account. */
function lastClear() {
  try {
    return localStorage.getItem(PAGES_CLEARED_KEY);
  } catch {
    return null;
  }
}

function stillCurrent() {
  const generation = pageGeneration;
  const cleared = lastClear();
  return () => generation === pageGeneration && cleared === lastClear();
}

/**
 * False when another tab has since made a different account the owner. This tab may still hold
 * its account in memory, and its visited paths must not join the other account's pages.
 */
function ownsRememberedPages(): boolean {
  if (tabOwner === "") return false;
  if (tabOwner === undefined) return true;
  try {
    const recorded = localStorage.getItem(PAGES_OWNER_KEY);
    return recorded === null || recorded === tabOwner;
  } catch {
    return true;
  }
}

/** Ask the worker to keep a copy of this page (its HTML and assets) for offline use. */
export function rememberPage(path: string): void {
  if (!enabled()) return;
  if (checking) {
    checking.add(path);
    return;
  }
  if (!ownsRememberedPages()) return;
  const current = stillCurrent();
  void navigator.serviceWorker.ready.then((registration) => {
    if (current() && ownsRememberedPages())
      registration.active?.postMessage({ type: REMEMBER_PAGE, path });
  });
}

/** An old worker may still control this page and never answer. The caller also deletes directly. */
async function forgetInController(worker: ServiceWorker): Promise<void> {
  const { port1, port2 } = new MessageChannel();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, 2_000);
      port1.onmessage = () => resolve();
      worker.postMessage({ type: FORGET_PAGES }, [port2]);
    });
  } finally {
    clearTimeout(timeout);
    port1.close();
  }
}

/** Cancel requests waiting here and writes already running in any version of the worker. */
export async function forgetPendingPages(): Promise<void> {
  ++pageGeneration;
  if (!globalThis.navigator?.serviceWorker) return;
  try {
    localStorage.setItem(PAGES_CLEARED_KEY, randomToken());
  } catch {
    /* Blocked storage: pageGeneration still cancels requests in this tab. */
  }
  const workers = navigator.serviceWorker;
  const controller = workers.controller;
  const clearing = controller && forgetInController(controller).catch(() => {});
  try {
    const registration = await workers.getRegistration();
    for (const worker of [registration?.installing, registration?.waiting, registration?.active]) {
      if (worker && worker !== controller) worker.postMessage({ type: FORGET_PAGES });
    }
  } catch {
    /* If there is no registration we can still delete the caches directly. */
  }
  await clearing;
}

/**
 * Forget every remembered page. Their keys are the visited paths of an account, so they must not
 * outlive that account on a shared device. The worker is told first (it discards writes still in
 * flight), then the caches are deleted here too. App-shell caches hold no account data.
 */
export async function clearRememberedPages(
  cacheStorage: Pick<CacheStorage, "keys" | "delete"> | undefined = globalThis.caches,
): Promise<void> {
  await forgetPendingPages();
  if (!cacheStorage) return;
  try {
    const names = await cacheStorage.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(PAGES_CACHE_PREFIX))
        .map((n) => cacheStorage.delete(n)),
    );
  } catch {
    /* Cache storage may be blocked; nothing was stored then either. */
  }
}

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const randomToken = () => {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return hex(bytes.buffer);
};

/**
 * What identifies the owner without revealing the account: "" when signed out, else a truncated
 * SHA-256 of a per-device random salt and the account id. A random value that never matches is
 * returned when hashing is unavailable, which clears on every check.
 */
async function ownerToken(
  activeId: string | null,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
): Promise<string> {
  if (!activeId) return "";
  try {
    let salt = storage?.getItem(PAGES_SALT_KEY) ?? null;
    if (!salt) {
      salt = randomToken();
      storage?.setItem(PAGES_SALT_KEY, salt);
    }
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${salt}\n${activeId}`),
    );
    return hex(digest).slice(0, 32);
  } catch {
    try {
      return randomToken();
    } catch {
      return `unknown-${Math.random()}`;
    }
  }
}

/**
 * Clear remembered pages when the active account differs from the one they were saved for
 * (signed out is its own owner). The caches are cleared before the new owner is recorded, so an
 * interrupted switch never leaves one account's paths attributed to another. Returns whether it
 * cleared.
 */
export async function reconcileRememberedPages(
  activeId: string | null,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  cacheStorage?: Pick<CacheStorage, "keys" | "delete">,
): Promise<boolean> {
  const generation = ++reconcileGeneration;
  const superseded = () => generation !== reconcileGeneration;
  const visits = new Set<string>();
  checking = visits;
  const before = stillCurrent();
  let previous: string | null = null;
  try {
    previous = storage?.getItem(PAGES_OWNER_KEY) ?? null;
  } catch {
    /* Treated as unknown owner: clear to be safe. */
  }
  const owner = await ownerToken(activeId, storage);
  // A later switch owns the outcome; this one must not claim or record a stale account.
  if (superseded()) return false;
  // A late download or page effect must not refill a signed-out tab during deletion.
  if (!owner) tabOwner = "";
  // On a first sign-in the new tab has no owner to save a visit for until deletion ends.
  if (tabOwner) checking = undefined;
  // The visits survive only this account's own cleanup. A clear here or in a
  // different tab, either side of that cleanup, must still cancel them.
  const keep = before();
  if (previous !== owner) {
    const clearing = clearRememberedPages(cacheStorage);
    const during = stillCurrent();
    await clearing;
    if (superseded()) return true;
    if (!during()) visits.clear();
    try {
      // Another tab may have finished a switch or signed out during the check.
      if ((storage?.getItem(PAGES_OWNER_KEY) ?? null) === previous)
        storage?.setItem(PAGES_OWNER_KEY, owner);
    } catch {
      /* Blocked storage: cleared on every load, which is only slower. */
    }
  }
  // Claimed only once the caches are cleared and the owner recorded, so a page remembered during
  // the switch is neither dropped as foreign nor kept under the old owner.
  tabOwner = owner;
  checking = undefined;
  if (keep && owner) for (const path of visits) rememberPage(path);
  return previous !== owner;
}

/** The active account id as persisted by the accounts store, read without React context. */
function persistedActiveId(): string | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "null") as {
      activeId?: unknown;
    } | null;
    return typeof parsed?.activeId === "string" ? parsed.activeId : null;
  } catch {
    return null;
  }
}

function storageOrUndefined(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Mount inside `AccountsProvider` so signing out or switching account in a live tab clears the
 * remembered pages too (the root registration only sees the account persisted at load).
 */
export function RememberedPagesAccountGuard() {
  const accounts = useOptionalAccounts();
  const status = accounts?.status;
  const activeId = accounts?.active?.id ?? null;
  useEffect(() => {
    if (!status || status === "loading") return;
    void reconcileRememberedPages(activeId, storageOrUndefined());
  }, [status, activeId]);
  return null;
}

/** Mount once at the root. Dev fixtures are never registered. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (location.pathname.startsWith("/dev/")) return;
    // An account signed out or switched since the last load must not leave its visited paths.
    if (enabled()) void reconcileRememberedPages(persistedActiveId(), storageOrUndefined());
    registerServiceWorker();
  }, []);
  return null;
}
