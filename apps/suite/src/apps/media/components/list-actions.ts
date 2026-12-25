// AUTHORED-BY Claude Opus 5.6
"use client";
/** What Media's pages do with lists: saved at once, said, and undone where it is easy to regret. */
import {
  type MediaList,
  type MediaListEdit,
  MediaPrivacyError,
  type MediaRecord,
} from "@jeswr/solid-media-log";
import { toast } from "@jeswr/suite-ui";
import {
  leaveUpNext,
  listItemOf,
  missingFrom,
  moveUpNext,
  settledWorks,
  takeOut,
  upNext,
  upNextList,
} from "../lib/lists";
import type { ListStore } from "../state/list-store";

type Undo = (label: string, restore: () => Promise<void>) => void;
export interface ListActions {
  create: (
    data: { title: string; description?: string | undefined },
    records?: readonly MediaRecord[],
  ) => Promise<MediaList>;
  /** Rejects when it could not be saved, for a form that stays open. */
  edit: (list: MediaList, edits: MediaListEdit[]) => Promise<void>;
  /** The same, telling the person when it fails instead of rejecting. */
  change: (list: MediaList, edits: MediaListEdit[]) => void;
  /** Resolves to how many were not on it yet. */
  add: (list: MediaList, records: readonly MediaRecord[]) => Promise<number>;
  takeOff: (list: MediaList, ids: readonly string[], title: string) => void;
  /** Resolves to whether it was deleted. */
  remove: (list: MediaList) => Promise<boolean>;
  /** Moves something in the order for what is next; `shown` is the part of it in view. */
  moveNext: (shown: readonly MediaRecord[], from: number, to: number) => void;
  /** Takes something that was started or finished out of that order. Returns what undoes it. */
  leaveNext: (record: MediaRecord) => (() => Promise<void>) | undefined;
}
export function listError(error: unknown, fallback: string): string {
  return error instanceof TypeError || error instanceof MediaPrivacyError
    ? error.message
    : fallback;
}
export function listActions(
  store: ListStore,
  recordsNow: () => readonly MediaRecord[],
  offerUndo: Undo,
): ListActions {
  const next = () => upNextList(store.getSnapshot().lists)?.data;
  const change: ListActions["change"] = (list, edits) => {
    void store
      .edit(list.url, edits)
      .catch((error: unknown) =>
        toast.error(listError(error, `Couldn't save ${list.data.title}. Try again.`)),
      );
  };
  return {
    create: ({ title, description }, records = []) =>
      store.create((url) => ({
        title,
        description,
        purpose: "collection",
        items: records.map((record) => listItemOf(url, record)),
      })),
    edit: (list, edits) => store.edit(list.url, edits),
    change,
    async add(list, records) {
      const latest = store.getSnapshot().lists.find(({ url }) => url === list.url) ?? list;
      const missing = missingFrom(latest.data, records, recordsNow());
      if (missing.length)
        await store.edit(list.url, [
          { kind: "add", items: missing.map((record) => listItemOf(list.url, record)) },
        ]);
      return missing.length;
    },
    takeOff(list, ids, title) {
      const { edits, undo } = takeOut(list.data, ids);
      void store.edit(list.url, edits).then(
        () =>
          offerUndo(`Removed '${title}' from '${list.data.title}'`, () =>
            store.edit(list.url, undo),
          ),
        (error: unknown) => toast.error(listError(error, `Couldn't remove ${title}. Try again.`)),
      );
    },
    async remove(list) {
      try {
        offerUndo(`Deleted '${list.data.title}'`, await store.remove(list.url));
        return true;
      } catch (error) {
        toast.error(listError(error, `Couldn't delete ${list.data.title}. Try again.`));
        return false;
      }
    },
    moveNext(shown, from, to) {
      const records = recordsNow();
      const list = next();
      const edits = moveUpNext(upNext(records, list), shown, from, to, list);
      if (!edits) return;
      const settled = settledWorks(list, records);
      void store
        .editUpNext((url) => [...edits(url), { kind: "remove", ids: settled }])
        .catch((error: unknown) =>
          toast.error(listError(error, "Couldn't save your order. Try again.")),
        );
    },
    leaveNext(record) {
      const leaving = leaveUpNext(next(), record);
      if (!leaving) return undefined;
      // Only what is wanted is shown in that order, so a failure here changes nothing to see.
      const left = store.editUpNext(leaving.edits).catch(() => {});
      return async () => {
        await left;
        await store.editUpNext(leaving.undo);
      };
    },
  };
}
