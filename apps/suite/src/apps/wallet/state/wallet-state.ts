// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { WalletItemData, WalletRecord, WalletRepository } from "@jeswr/solid-wallet";
import { StorageError } from "@jeswr/storage-client";
import { OFFLINE_REASON } from "@jeswr/suite-ui/sync";
import { sameFile } from "../lib/files";
import type { SavedCards, WalletCopy } from "./offline-cache";
export interface UndoableDelete {
  item: WalletRecord;
  undo: () => void;
}
/** Leaving the wallet commits pending deletes sooner. */
export const DELETE_UNDO_SECONDS = 8;
export interface WalletSnapshot {
  phase: "loading" | "ready" | "error";
  items: WalletRecord[];
  busy: readonly string[];
  error?: unknown;
  denied?: boolean | undefined;
  skippedRecords?: number;
  /** When these cards were read from the pod. */
  loadedAt?: Date;
  /** The pod could not be reached to check them again: they can be looked at, not changed. */
  stale?: boolean;
  /** This device couldn't keep a copy, so they won't open without a connection. */
  unsaved?: boolean;
  /** The pod accepted an attachment, but we couldn't confirm the copy for offline use. */
  fileUnsaved?: string | undefined;
  /** Deletes that can still be taken back, the latest last. */
  undoable?: readonly UndoableDelete[] | undefined;
}
/** Deletes say whether they settled after this account's view ended (e.g. an account switch). */
export interface WalletDeleteFailure {
  action: "delete";
  item: WalletRecord;
  sessionEnded: boolean;
}
/** Some cards didn't get the place they were given; the others did. */
export interface WalletArrangeFailure {
  action: "arrange";
}
/** How many cards are saved at one time when they are put in order. */
const TOGETHER = 6;
/** Cards from the copy kept for offline use, as a snapshot. */
const savedSnapshot = (cards: SavedCards) => ({
  phase: "ready" as const,
  items: cards.items,
  skippedRecords: cards.skippedRecords,
  loadedAt: cards.savedAt,
  stale: true,
});
/** What the page uses of the repository; while only the copy is open, none of it can be reached. */
export type WalletStore = Pick<
  WalletRepository,
  "list" | "read" | "save" | "remove" | "upload" | "storeCredential" | "credential" | "preview"
>;
const unreachable = () => Promise.reject(new TypeError(OFFLINE_REASON));
const NO_STORE: WalletStore = {
  list: unreachable,
  read: unreachable,
  save: unreachable,
  remove: unreachable,
  upload: unreachable,
  storeCredential: unreachable,
  credential: unreachable,
  preview: unreachable,
};
/**
 * The saved copy, opened without the pod. Its folders have not been proven private now, so it has
 * no way to write. `reopen` opens the wallet itself.
 */
export function savedWalletState(cards: SavedCards, reopen: () => void): WalletState {
  const snapshot: WalletSnapshot = { ...savedSnapshot(cards), busy: [] };
  return {
    ...createWalletState(NO_STORE, () => {}, { shown: snapshot }),
    refresh: async () => reopen(),
  };
}
/**
 * Deletes on their way to the pod, by address, whichever view of Wallet started them: a load that
 * runs meanwhile may still list the card. `landed` holds those that arrived, numbered in order,
 * for the loads that began before.
 */
const leaving = new Map<string, Promise<boolean>>();
const landed = new Map<string, number>();
let arrivals = 0;
/** Marks when a load starts to read. */
export const loadBegins = () => arrivals;
function sendDelete(url: string, deleted: Promise<void>): Promise<void> {
  const settled = deleted.then(
    () => {
      landed.set(url, ++arrivals);
      return true;
    },
    () => false,
  );
  leaving.set(url, settled);
  void settled.then(() => leaving.delete(url));
  return deleted;
}
/** Whether a change may have reached the pod although it failed here. */
const answerLost = (error: unknown) =>
  error instanceof StorageError && ["network", "server", "invalid-response"].includes(error.code);

/** The card isn't as it was: another device may have deleted it first, which is no failure. */
const changedElsewhere = (error: unknown) =>
  error instanceof StorageError && ["not-found", "precondition-failed"].includes(error.code);

/** One state object per mounted account. An item has at most one outstanding mutation. */
export function createWalletState(
  repository: WalletStore,
  onFailure: (error: unknown, failure?: WalletDeleteFailure | WalletArrangeFailure) => void,
  {
    copy,
    began: opening,
    shown = { phase: "loading", items: [], busy: [] },
    removeFile,
    onFileKept,
  }: {
    /** Kept up to date with every load and change, and shown when the first load can't finish. */
    copy?: WalletCopy;
    /** `loadBegins()` from before the repository was opened: that already reads the first list. */
    began?: number;
    /** What is already on the screen. */
    shown?: WalletSnapshot;
    /** Deletes a photo or PDF, unless another card uses it. */
    removeFile?: (url: string) => Promise<void>;
    /** Told of one that had to go and couldn't be deleted. */
    onFileKept?: (url: string, sessionEnded: boolean) => void;
  } = {},
) {
  let snapshot = shown;
  let active = true;
  let readVersion = 0;
  /** Files of cards, by address, whose change may have reached the pod: the next load tells. */
  const inDoubt = new Map<string, string>();
  const listeners = new Set<() => void>();
  const deletionTimers = new Map<ReturnType<typeof setTimeout>, () => void>();
  const publish = (next: WalletSnapshot) => {
    if (active) {
      snapshot = next;
      for (const listener of listeners) listener();
    }
  };
  function available(url: string) {
    if (!active) throw new Error("This Wallet session has ended");
    if (snapshot.busy.includes(url)) throw new Error("This item is still saving");
  }
  async function refresh() {
    if (!active || snapshot.busy.length) return;
    const version = ++readVersion;
    const watch = copy?.watch();
    const began = opening ?? loadBegins();
    opening = undefined;
    try {
      let skippedRecords = 0;
      const listed = await repository.list(() => {
        ++skippedRecords;
      });
      const going = listed.flatMap(({ url }) => leaving.get(url) ?? []);
      const items = listed.filter(
        ({ url }) => !leaving.has(url) && (landed.get(url) ?? 0) <= began,
      );
      if (active && version === readVersion && snapshot.busy.length === 0) {
        const loadedAt = new Date();
        copy?.save({ items, skippedRecords, savedAt: loadedAt }, (url) =>
          active ? repository.preview(url) : undefined,
        );
        publish({
          ...snapshot,
          phase: "ready",
          items,
          skippedRecords,
          loadedAt,
          stale: false,
          unsaved: copy?.unsaved ?? false,
          fileUnsaved: undefined,
          error: undefined,
        });
        for (const [url, file] of inDoubt)
          settle(
            file,
            listed.find((card) => card.url === url),
          );
        inDoubt.clear();
        // A card whose delete fails belongs in the list again.
        if (going.length)
          void Promise.all(going).then((deleted) => {
            if (deleted.includes(false)) void refresh();
          });
      }
    } catch (error) {
      const failure = watch?.failure(error) ?? "answered";
      if (!active || version !== readVersion) return;
      const ready = snapshot.phase === "ready";
      const saved = failure === "unreached" && !ready ? copy?.standIn(true) : undefined;
      if (saved) publish({ ...snapshot, ...savedSnapshot(saved), error: undefined });
      // Cards already on the screen stay there: a till is no place to lose them.
      else if (failure !== "answered" && ready) publish({ ...snapshot, stale: true });
      else publish({ phase: "error", items: [], busy: [], error, denied: watch?.denied() });
    }
  }
  /** Only for a file whose card no longer has it in the pod: that change can't be taken back. */
  function discard(file: string | undefined) {
    if (file) void removeFile?.(file).catch(() => onFileKept?.(file, !active));
  }
  /** Discards the file of a card that turned out to be gone, or to have lost it. */
  function settle(file: string, card: WalletRecord | undefined) {
    if (!sameFile(card?.file, file)) discard(file);
  }
  /** The card as the pod has it now, or `undefined` when it has gone. */
  async function reread(url: string) {
    try {
      return await repository.read(url);
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return undefined;
      throw error;
    }
  }
  /** A change made before the first list arrived cancelled that read, so read again after it. */
  function settled() {
    if (snapshot.phase === "loading") void refresh();
  }
  async function save(
    data: WalletItemData,
    existing?: WalletRecord,
    file?: Blob,
    credentialSource?: string,
  ) {
    const url = existing?.url ?? `pending:${crypto.randomUUID()}`;
    available(url);
    ++readVersion;
    const optimistic = { ...data, url, etag: existing?.etag ?? null };
    publish({
      ...snapshot,
      items: [...snapshot.items.filter((item) => item.url !== url), optimistic],
      busy: [...snapshot.busy, url],
    });
    /** The file this save takes off the card, once it is on its way. */
    let dropped: string | undefined;
    try {
      const fileUrl = file ? await repository.upload(file) : data.file;
      const credential = credentialSource
        ? await repository.storeCredential(credentialSource)
        : data.credential;
      if (!sameFile(existing?.file, fileUrl)) dropped = existing?.file;
      const saved = await repository.save({ ...data, file: fileUrl, credential }, existing);
      copy?.change(saved.url, saved);
      const fileUnsaved =
        file && saved.file && (await copy?.keepUpload(saved.file, file)) === false
          ? saved.file
          : undefined;
      publish({
        ...snapshot,
        items: snapshot.items.map((item) => (item.url === url ? saved : item)),
        unsaved: copy?.unsaved ?? false,
        fileUnsaved,
        busy: snapshot.busy.filter((id) => id !== url),
      });
      settled();
      discard(dropped);
      return saved;
    } catch (error) {
      publish({
        ...snapshot,
        items: [
          ...snapshot.items.filter((item) => item.url !== url),
          ...(existing ? [existing] : []),
        ],
        busy: snapshot.busy.filter((id) => id !== url),
      });
      settled();
      if (dropped && answerLost(error)) {
        const old = dropped;
        void reread(url).then(
          (card) => settle(old, card),
          () => inDoubt.set(url, old),
        );
      }
      onFailure(error);
      throw error;
    }
  }
  /**
   * Gives cards their place in the list. All move on the screen at once, are saved a few at a time,
   * and a failure is told once.
   */
  async function arrange(places: readonly { item: WalletRecord; position: number | undefined }[]) {
    if (!active) return;
    // As they are now: one may have been changed or deleted while the cards were being arranged.
    const found = places.flatMap(({ item, position }) => {
      const card = snapshot.items.find(({ url }) => url === item.url);
      return card ? [{ card, position }] : [];
    });
    const queue = found.filter(({ card }) => !snapshot.busy.includes(card.url));
    let failure: unknown = queue.length < found.length ? "still saving" : undefined;
    const put = (card: WalletRecord) => ({
      ...snapshot,
      items: snapshot.items.map((item) => (item.url === card.url ? card : item)),
    });
    ++readVersion;
    for (const { card, position } of queue) snapshot = put({ ...card, position });
    publish({ ...snapshot, busy: [...snapshot.busy, ...queue.map(({ card }) => card.url)] });
    const free = (url: string) => snapshot.busy.filter((id) => id !== url);
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { card, position } = next;
        try {
          const saved = await repository.save({ ...card, position }, card);
          copy?.change(saved.url, saved);
          publish({ ...put(saved), busy: free(card.url) });
        } catch (error) {
          failure ??= error;
          publish({ ...put(card), busy: free(card.url) });
        }
      }
    };
    await Promise.all(Array.from({ length: TOGETHER }, work));
    if (failure) onFailure(failure, { action: "arrange" });
  }
  /** The deletes that can be taken back, without this one. */
  const without = (item: WalletRecord) => snapshot.undoable?.filter((entry) => entry.item !== item);
  function remove(item: WalletRecord) {
    available(item.url);
    ++readVersion;
    const takeBack = () => {
      if (!deletionTimers.has(timer) || !active) return;
      clearTimeout(timer);
      deletionTimers.delete(timer);
      publish({
        ...snapshot,
        items: [...snapshot.items, item],
        busy: snapshot.busy.filter((id) => id !== item.url),
        undoable: without(item),
      });
    };
    publish({
      ...snapshot,
      items: snapshot.items.filter((record) => record.url !== item.url),
      busy: [...snapshot.busy, item.url],
      undoable: [...(snapshot.undoable ?? []), { item, undo: takeBack }],
    });
    const commitDelete = () => {
      if (!deletionTimers.delete(timer)) return;
      clearTimeout(timer);
      publish({ ...snapshot, undoable: without(item) });
      const gone = () => {
        copy?.change(item.url);
        publish({ ...snapshot, busy: snapshot.busy.filter((id) => id !== item.url) });
        discard(item.file);
      };
      const failed = (error: unknown) => {
        publish({
          ...snapshot,
          items: [...snapshot.items, item],
          busy: snapshot.busy.filter((id) => id !== item.url),
        });
        onFailure(error, { action: "delete", item, sessionEnded: !active });
      };
      void sendDelete(item.url, repository.remove(item)).then(gone, (error) => {
        if (!answerLost(error) && !changedElsewhere(error)) return failed(error);
        void reread(item.url).then(
          (card) => {
            if (card) return failed(error);
            landed.set(item.url, ++arrivals);
            gone();
          },
          () => {
            if (item.file) inDoubt.set(item.url, item.file);
            failed(error);
          },
        );
      });
    };
    const timer = setTimeout(commitDelete, DELETE_UNDO_SECONDS * 1000);
    deletionTimers.set(timer, commitDelete);
    return takeBack;
  }
  function dispose() {
    active = false;
    ++readVersion;
    for (const commitDelete of deletionTimers.values()) commitDelete();
    deletionTimers.clear();
    listeners.clear();
  }
  return {
    repository,
    fileCopied(url: string) {
      if (snapshot.fileUnsaved === url) publish({ ...snapshot, fileUnsaved: undefined });
    },
    refresh,
    save,
    arrange,
    remove,
    dispose,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type WalletState = ReturnType<typeof createWalletState>;
