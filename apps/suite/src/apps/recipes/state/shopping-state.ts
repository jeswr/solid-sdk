// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { forgetOld, moveToPod, parseShopping, undoRecipeChange } from "../lib/shopping";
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
type Queued = ShoppingListOperation & {
  id: string;
  recipe?: boolean;
  /** Undo must not replace a later change to the servings. */
  expected?: number | null;
  /** On the receipt of a later Add: the receipt of the one before it, which its Undo brings back. */
  previous?: unknown;
};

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
const plain = ({
  id: _,
  recipe: _recipe,
  expected: _expected,
  previous: _previous,
  ...change
}: Queued) => change as ShoppingListOperation;
const operations = (stored: unknown) =>
  parseShoppingListOperations(stored).filter(
    (change): change is Queued => "id" in change && typeof change.id === "string",
  );
const applies = (list: ShoppingListData, change: Queued) =>
  change.op !== "setAmount" ||
  change.expected === undefined ||
  (list.amounts[change.key] ?? null) === change.expected;
/** The changes that still fit, each looked at after the ones before it. */
function fitting(list: ShoppingListData, changes: readonly Queued[]) {
  let now = list;
  return changes.filter((change) => {
    if (!applies(now, change)) return false;
    try {
      now = applyShoppingListOperations(now, [plain(change)]);
    } catch {
      // Too long a list is for the pod, or for `shown`, to decide about.
    }
    return true;
  });
}
const receiptBefore = (change: Queued | undefined) => operations([change?.previous])[0];

/** A receipt for each field still owned by an Add. A later edit to that
 * field retires its receipt, including when a second tab sends the queue. */
function receipts(before: ShoppingListData, changes: Queued[], earlier: Queued[]) {
  const byField = new Map(earlier.map((change) => [settles(change), change]));
  const applied = new Map<string, Queued>();
  for (const change of changes) {
    const field = settles(change);
    if (!field) continue;
    // A retry of a batch another tab already saved can be a no-op. Keep its receipt.
    if (change.recipe && byField.get(field)?.id === change.id) continue;
    const previous = applied.get(field);
    applied.set(field, change);
    const older = byField.get(field);
    byField.delete(field);
    if (!change.recipe) {
      const back = receiptBefore(change);
      if (back) byField.set(field, back);
      continue;
    }
    const [undo] = undoRecipeChange(before, change, previous);
    if (undo)
      byField.set(field, {
        ...undo,
        id: change.id,
        ...(change.op === "setAmount" && { expected: change.amount }),
        ...(older && { previous: older }),
      });
  }
  return [...byField.values()];
}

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
  const queue = () => operations(readDevice(queueKey));
  const storedCopy = () =>
    readDevice(copyKey) as
      | { undo?: unknown; adding?: Record<string, "sending" | "undo"> }
      | undefined;
  const recent = () => operations(storedCopy()?.undo);
  /** A refresh in another tab must preserve the IDs of writes still underway. */
  const saveCopy = (value: object, finished?: Set<string>) => {
    const adding = { ...storedCopy()?.adding };
    if (finished) for (const id of finished) delete adding[id];
    if (Object.keys(adding).length) return writeDevice(copyKey, { ...value, adding });
    if (Object.keys(value).length) return writeDevice(copyKey, value);
    removeDevice(copyKey);
    return true;
  };
  /** Changes that no longer fit are left out of the picture; the pod decides about them. */
  const shown = (changes: Queued[]) => {
    const list = copy ?? EMPTY_SHOPPING_LIST;
    const applicable = fitting(list, changes);
    try {
      return applyShoppingListOperations(list, applicable);
    } catch {
      return applicable.reduce((now, change) => {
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
  const takeCopy = (list: ShoppingListData, undo = recent(), finished?: Set<string>) => {
    copy = list;
    failed = false;
    if (keepCopy && alive) {
      const got = new Set(list.got);
      const valid = undo.filter((change) =>
        change.op === "untick"
          ? got.has(change.key)
          : change.op === "setAmount" && applies(list, change),
      );
      kept = saveCopy(valid.length ? { ...list, undo: valid } : list, finished);
    }
  };
  const putQueue = (changes: Queued[]) => {
    if (!changes.length) removeDevice(queueKey);
    kept = !changes.length || writeDevice(queueKey, changes);
  };
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void send(), delay);
  };
  // Only a sender can tell which fields its write changed. Leave it the Undo
  // request even if the tab that pressed Undo has already closed.
  function trackAdds(changes: Queued[]) {
    if (!keepCopy || !alive) return;
    const ids = new Set(changes.filter((item) => item.recipe).map((item) => item.id));
    if (!ids.size) return;
    const stored = storedCopy();
    const adding = { ...stored?.adding };
    for (const id of ids) adding[id] = "sending";
    writeDevice(copyKey, { ...stored, adding });
    return ids;
  }
  async function send(): Promise<void> {
    clearTimeout(timer);
    if (sending) {
      sendAgain = true;
      return;
    }
    if (!queue().length) return;
    sending = true;
    saves++;
    let active: Set<string> | undefined;
    try {
      await inTurn(queueKey, async () => {
        // Read here, since another tab may just have sent them.
        for (let changes = queue(); changes.length; changes = queue()) {
          active = trackAdds(changes);
          let prior = copy ?? EMPTY_SHOPPING_LIST;
          let applied = changes;
          const saved = await store.changeShoppingList(
            changes.some((change) => change.recipe || change.expected !== undefined)
              ? (before) => {
                  prior = before;
                  applied = fitting(before, changes);
                  return applied.map(plain);
                }
              : changes.map(plain),
          );
          const sent = new Set(changes.map(({ id }) => id));
          const undo = receipts(prior, applied, recent());
          const pending = queue();
          const remaining = pending.filter(({ id }) => !sent.has(id));
          // Absence from the queue can also mean another tab sent it. Only an
          // explicit Undo reverses a write, ahead of any newer work.
          const adding = storedCopy()?.adding;
          const cancelled = undo.filter(({ id }) => sent.has(id) && adding?.[id] === "undo");
          takeCopy(saved, undo, active);
          putQueue([...cancelled, ...remaining]);
        }
      });
      problem = undefined;
      wait = FIRST_RETRY_MS;
    } catch (error) {
      if (active && keepCopy && alive) {
        const { adding: _, ...before } = storedCopy() ?? {};
        saveCopy(before, active);
      }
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
    const kept = JSON.stringify(storedCopy());
    // Another tab saved while this one was reading, so what comes back may be older than its copy.
    const overtaken = () => {
      if (JSON.stringify(storedCopy()) === kept) return false;
      copy = parseCopy(storedCopy());
      emit();
      return true;
    };
    try {
      const list = await store.readShoppingList();
      // What was just saved is newer than what was being read.
      if (!alive || read !== reads || before !== saves) return;
      if (overtaken()) return refresh();
      takeCopy(list);
      if (queue().length) schedule(0);
    } catch (error) {
      if (!alive || read !== reads) return;
      failed = true;
      // Without the right to read it there is nothing to show either.
      if (error instanceof StorageError && error.code === "forbidden") {
        if (overtaken()) return refresh();
        copy = undefined;
        removeDevice(copyKey);
      }
    }
    emit();
  }
  /** Keeps the changes and shows them. False when the list would be too long. */
  function change(changes: readonly ShoppingListOperation[], recipeId?: string): boolean {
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
    const batch = next.map((change) => ({
      ...change,
      id: recipeId ?? crypto.randomUUID(),
      ...(recipeId && { recipe: true }),
    }));
    if (place === "device") {
      takeCopy(after, receipts(before, batch, recent()));
      emit();
      return true;
    }
    const settled = new Set(next.map(settles));
    putQueue([
      ...queue().filter(
        (earlier) =>
          recipeId ||
          earlier.recipe ||
          // An Undo looks for the amount that the one before it leaves.
          next.some((change) => "expected" in change && settles(change) === settles(earlier)) ||
          !settled.has(settles(earlier)) ||
          !settles(earlier),
      ),
      ...batch,
    ]);
    emit();
    schedule(PAUSE_MS);
    return true;
  }
  function reverse(id: string) {
    const later = new Map(queue().map((item) => [settles(item), item]));
    // The storage event for the saved list may not have reached this tab yet.
    // Check the amount on the actual pod version when sending.
    // The Undo of a later Add may still be waiting, and hold the receipt that comes after it.
    const undo = [
      ...recent().filter((item) => !later.has(settles(item))),
      ...[...later.values()].flatMap((item) => receiptBefore(item) ?? []),
    ].filter((item) => item.id === id);
    return !undo.length || change(undo);
  }
  /** Cancel by batch ID until sent. Once sent, reverse only confirmed changes. */
  function addRecipe(changes: readonly ShoppingListOperation[]) {
    const id = crypto.randomUUID();
    if (!change(changes, id)) return;
    return () => {
      const pending = queue();
      if (!pending.some((item) => item.id === id)) return reverse(id);
      const stored = storedCopy();
      if (stored?.adding?.[id] === "sending")
        writeDevice(copyKey, { ...stored, adding: { ...stored.adding, [id]: "undo" } });
      putQueue(pending.filter((item) => item.id !== id));
      emit();
      // Another tab may already be committing this batch. Once its turn ends,
      // reverse only what it confirmed, if anything.
      void inTurn(queueKey, async () => {
        reverse(id);
      });
      return true;
    };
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
    addRecipe,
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
