// AUTHORED-BY Claude Opus 5.6
import type { Category } from "@jeswr/solid-money";
import { useRef } from "react";
import { reparent } from "../lib/data/categories";
import { PartlyDeletedError, ReplacedError } from "../lib/data/ledger";
import { deleteUnusedCategory, mergeCategory } from "../lib/data/merge-category";
import {
  type MergedCategory,
  type NotBack,
  undoMerge,
  withCategoryBack,
} from "../lib/data/undo-merge";
import { useMoney } from "../state/money-context";
import { monthTitle } from "./format";
import { useUndoable } from "./undoable";

const counted = (count: number, what: string) =>
  count ? [`${count.toLocaleString()} ${what}${count === 1 ? "" : "s"}`] : [];
/** Says what an Undo left as it was, or nothing when all of it is back. */
export function notBackText(label: string, left: readonly NotBack[]): string | undefined {
  const sum = (of: (one: NotBack) => number) => left.reduce((total, one) => total + of(one), 0);
  const months = [...new Set(left.flatMap((one) => one.months))].sort();
  const changed = [
    ...counted(
      sum((one) => one.transactions),
      "transaction",
    ),
    ...(months.length > 3
      ? [`the budgets for ${months.length} months`]
      : months.map((month) => `the budget for ${monthTitle(month)}`)),
    ...counted(
      sum((one) => one.rules),
      "rule",
    ),
  ];
  const rest = [
    ...(left.some((one) => one.rulesUnreadable)
      ? ["Your rules can't be read, so its rules were left alone."]
      : []),
    ...(left.some((one) => one.topLevel)
      ? ["It is at the top level now, because the category it was under is gone."]
      : []),
  ];
  if (!changed.length && !rest.length) return undefined;
  const list = new Intl.ListFormat("en-GB").format(changed);
  return [
    `“${label}” is back${changed.length ? `, except for what was changed since: ${list}` : ""}.`,
    ...rest,
  ].join(" ");
}

/**
 * Deletes a category, or merges it into another, and offers Undo. One that nothing uses goes from
 * the screen at once. Resolves "saved", or "stopped" when only part of it was done.
 */
export function useTakeCategory() {
  const { session, categories } = useMoney();
  const undoable = useUndoable();
  /** What tries that stopped have moved already, so that one Undo brings back all of it. */
  const stopped = useRef(new Map<string, readonly MergedCategory[]>());
  return (gone: Category, to?: { into?: Category | undefined }) => {
    const children = categories.filter((row) => row.parent === gone.id).map(({ id }) => id);
    const without = (current: readonly Category[]) =>
      current.flatMap((row) =>
        row.id === gone.id ? [] : [row.parent === gone.id ? reparent(row, gone.parent) : row],
      );
    return undoable<readonly MergedCategory[]>({
      id: `mon-category-${gone.id}`,
      // Another device may have been first; then Undo has nothing to bring back.
      message: (done) =>
        !done
          ? `“${gone.label}” was already deleted`
          : to?.into
            ? `Merged “${gone.label}” into “${to.into.label}”`
            : `Deleted “${gone.label}”`,
      write: async () => {
        const earlier = stopped.current.get(gone.id) ?? [];
        try {
          const done = await (to
            ? mergeCategory(session, gone.id, to.into?.id)
            : deleteUnusedCategory(session, gone.id));
          const parts = [...earlier, ...(done ? [done] : [])];
          return parts.length ? parts : undefined;
        } catch (cause) {
          if (!(cause instanceof PartlyDeletedError)) throw cause;
          const parts = [...earlier, cause.deleted as MergedCategory];
          stopped.current.set(gone.id, parts);
          throw new PartlyDeletedError(parts, cause, cause.message, cause.offer, cause.action);
        }
      },
      undo: async (parts) => {
        const left: NotBack[] = [];
        for (const part of [...parts].reverse()) left.push(await undoMerge(session, part));
        stopped.current.delete(gone.id);
        const text = notBackText(gone.label, left);
        if (text) throw new ReplacedError(text);
      },
      all: {
        // A merge waits for the pod in its dialog, as what it moves is on other pages.
        ...(to
          ? {}
          : {
              after: (snapshot) => ({ ...snapshot, categories: without(snapshot.categories) }),
            }),
        before: (snapshot) => ({
          ...snapshot,
          categories: withCategoryBack(snapshot.categories, gone, children),
        }),
      },
    });
  };
}
