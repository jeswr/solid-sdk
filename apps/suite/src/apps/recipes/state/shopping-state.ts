// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  applyShoppingListOperations,
  EMPTY_SHOPPING_LIST,
  parseShoppingListOperations,
  RecipePrivacyError,
  type RecipeStore,
  type ShoppingListData,
  ShoppingListFullError,
  type ShoppingListOperation,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { onDiscardUnsaved } from "@/lib/session/device-storage";
import { isoDay } from "../lib/recipes";
import { forgetOld, moveToPod, parseShopping } from "../lib/shopping";
import {
  copyKey as copyKeyFor,
  deviceKey,
  LIST_CHANGES_PREFIX,
  onDeviceChange,
  onlyInTab,
  readDevice,
  removeDevice,
  writeDevice,
} from "./device";

export interface ShoppingSnapshot {
  /** The list with every change made here, saved or not. */
  list: ShoppingListData;
  /** "error" only while there is no list to show: neither the pod's nor an earlier copy. */
  status: "loading" | "ready" | "error";
  /** Changes that the pod doesn't have yet. */
  waiting: number;
  /** Changes in this tab that would be lost on reload. */
  temporary: boolean;
  /** Why the last try to save them failed. */
  problem?: "full" | "access" | "unreachable" | undefined;
  /** A pod that can't keep a list leaves it on this device. */
  place: "pod" | "device";
}
type Queued = ShoppingListOperation & { id: string };

/** Quick ticks go to the pod together. */
const PAUSE_MS = 700;
const FIRST_RETRY_MS = 15_000;
const LAST_RETRY_MS = 120_000;

/** One at a time across tabs, so that no older change arrives after a newer one. */
async function inTurn(name: string, work: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return work();
  await navigator.locks.request(name, work);
}
/** The copy that this device keeps, checked like anything else that was stored. */
function parseCopy(stored: unknown): ShoppingListData | undefined {
  if (typeof stored !== "object" || stored === null) return undefined;
  const { ownItems, got, amounts } = stored as Record<string, unknown>;
  if (!Array.isArray(ownItems) || !Array.isArray(got) || typeof amounts !== "object") return;
  return applyShoppingListOperations(
    EMPTY_SHOPPING_LIST,
    parseShoppingListOperations([
      ...ownItems.map((text) => ({ op: "addItem", text })),
      ...got.map((key) => ({ op: "tick", key })),
      ...Object.entries(amounts ?? {}).map(([key, amount]) => ({ op: "setAmount", key, amount })),
    ]),
  );
}
/** What a change settles by itself, whatever was there before it. */
const settles = (change: ShoppingListOperation) =>
  change.op === "tick" || change.op === "untick"
    ? `tick ${change.key}`
    : change.op === "setAmount"
      ? `amount ${change.key}`
      : undefined;
const plain = ({ id: _, ...change }: Queued) => change as ShoppingListOperation;

/**
 * The one shopping list of a recipe box. A change is kept on this device at once and shown, and is
 * sent to the pod when it can be reached: sending one twice does no harm. So a list works in a
 * shop without signal, and also after the page was closed there.
 */
export function createShoppingState(
  store: Pick<RecipeStore, "shoppingListUrl" | "readShoppingList" | "changeShoppingList">,
  { webId, storageUrl }: { webId: string; storageUrl: string },
  /** Told when closing the page would lose something, and when it no longer would. */
  onBusy: (busy: boolean) => void,
) {
  const place = store.shoppingListUrl ? "pod" : "device";
  // Where the pod can't keep a list this is the only one, and not a copy.
  const copyKey = (place === "pod" ? copyKeyFor : deviceKey)(webId, `list:${storageUrl}`);
  const queueKey = `${LIST_CHANGES_PREFIX}${webId}:${storageUrl}`;
  const listeners = new Set<() => void>();
  let copy = parseCopy(readDevice(copyKey));
  let failed = false;
  let problem: ShoppingSnapshot["problem"];
  let alive = true;
  let keepCopy = true;
  let opened = false;
  let sending = false;
  let sendAgain = false;
  let saves = 0;
  let reads = 0;
  let wait = FIRST_RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const savedKey = place === "device" ? copyKey : queueKey;
  /** Whether what was last written here outlives this page. */
  let kept = true;
  const queue = () =>
    parseShoppingListOperations(readDevice(queueKey)).filter(
      (change): change is Queued => "id" in change && typeof change.id === "string",
    );
  /** Changes that no longer fit are left out of the picture; the pod decides about them. */
  const shown = (changes: Queued[]) => {
    const list = copy ?? EMPTY_SHOPPING_LIST;
    try {
      return applyShoppingListOperations(list, changes);
    } catch {
      return changes.reduce((now, change) => {
        try {
          return applyShoppingListOperations(now, [change]);
        } catch {
          return now;
        }
      }, list);
    }
  };
  const look = (): ShoppingSnapshot => {
    const changes = queue();
    return {
      list: shown(changes),
      status: copy || place === "device" ? "ready" : failed ? "error" : "loading",
      waiting: changes.filter(({ op }) => op !== "forget").length,
      temporary: onlyInTab(savedKey),
      problem,
      place,
    };
  };
  let snapshot = look();
  if (snapshot.temporary) onBusy(true);
  const emit = () => {
    const temporary = snapshot.temporary;
    snapshot = look();
    if (snapshot.temporary !== temporary) onBusy(snapshot.temporary);
    for (const listener of listeners) listener();
  };
  const takeCopy = (list: ShoppingListData) => {
    copy = list;
    failed = false;
    if (keepCopy && alive) kept = writeDevice(copyKey, list);
  };
  const putQueue = (changes: Queued[]) => {
    if (!changes.length) removeDevice(queueKey);
    kept = !changes.length || writeDevice(queueKey, changes);
  };
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void send(), delay);
  };
  async function send(): Promise<void> {
    clearTimeout(timer);
    if (sending) {
      sendAgain = true;
      return;
    }
    if (!queue().length) return;
    sending = true;
    saves++;
    try {
      await inTurn(queueKey, async () => {
        // Read here, since another tab may just have sent them.
        for (let changes = queue(); changes.length; changes = queue()) {
          const saved = await store.changeShoppingList(changes.map(plain));
          const sent = new Set(changes.map(({ id }) => id));
          takeCopy(saved);
          putQueue(queue().filter(({ id }) => !sent.has(id)));
        }
      });
      problem = undefined;
      wait = FIRST_RETRY_MS;
    } catch (error) {
      problem =
        error instanceof ShoppingListFullError
          ? "full"
          : error instanceof RecipePrivacyError
            ? "access"
            : "unreachable";
    }
    sending = false;
    if (sendAgain && alive) schedule(0);
    else if (problem && alive) {
      schedule(wait);
      wait = Math.min(wait * 2, LAST_RETRY_MS);
    }
    sendAgain = false;
    emit();
  }
  async function refresh(): Promise<void> {
    if (place === "device" || !alive || sending) return;
    const [read, before] = [++reads, saves];
    try {
      const list = await store.readShoppingList();
      // What was just saved is newer than what was being read.
      if (!alive || read !== reads || before !== saves) return;
      takeCopy(list);
      if (queue().length) schedule(0);
    } catch (error) {
      if (!alive || read !== reads) return;
      failed = true;
      // Without the right to read it there is nothing to show either.
      if (error instanceof StorageError && error.code === "forbidden") {
        copy = undefined;
        removeDevice(copyKey);
      }
    }
    emit();
  }
  /** Keeps the changes and shows them. False when the list would be too long. */
  function change(changes: readonly ShoppingListOperation[]): boolean {
    const before = shown(queue());
    const next = parseShoppingListOperations([
      ...forgetOld(before, isoDay(new Date())),
      ...changes,
    ]);
    let after: ShoppingListData;
    try {
      after = applyShoppingListOperations(before, next);
    } catch {
      return false;
    }
    if (place === "device") {
      takeCopy(after);
      emit();
      return true;
    }
    const settled = new Set(next.map(settles));
    putQueue([
      ...queue().filter((earlier) => !settles(earlier) || !settled.has(settles(earlier))),
      ...next.map((change) => ({ ...change, id: crypto.randomUUID() })),
    ]);
    emit();
    schedule(PAUSE_MS);
    return true;
  }
  const onOnline = () => void refresh();
  const onHidden = () => {
    // A phone going back into a pocket may not run a timer again for a long time.
    if (document.visibilityState === "hidden") void send();
  };
  addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onHidden);
  const stops = [
    onDeviceChange(() => {
      const theirs = parseCopy(readDevice(copyKey));
      if (theirs && !sending) copy = theirs;
      emit();
    }),
    onDiscardUnsaved((owner) => {
      if (owner !== webId) return;
      putQueue([]);
      emit();
    }),
  ];
  const memoryKey = deviceKey(webId, "shopping");
  const old = moveToPod(parseShopping(readDevice(memoryKey)));
  if (old.changes.length && change(old.changes)) {
    // Without room for them in their new place they stay here too, for the next time.
    if (kept) writeDevice(memoryKey, old.kept);
  } else if (queue().length) schedule(PAUSE_MS);
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    change,
    /** Reads the list the first time it is looked at. */
    open() {
      if (opened) return;
      opened = true;
      void refresh();
    },
    refresh: async () => {
      if (opened) await refresh();
    },
    /** Another try, now, because the person asked. */
    async retry() {
      await refresh();
      await send();
    },
    /** The account is signing out: its copy goes. What isn't saved yet stays for next time. */
    forget() {
      keepCopy = false;
    },
    dispose() {
      if (!alive) return;
      alive = false;
      clearTimeout(timer);
      removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onHidden);
      for (const stop of stops) stop();
      listeners.clear();
      // The rest goes to the pod now. What doesn't arrive goes the next time Recipes opens.
      void send();
    },
  };
}
export type ShoppingState = ReturnType<typeof createShoppingState>;
