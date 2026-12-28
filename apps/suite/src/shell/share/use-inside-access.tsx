// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkingInside,
  type InsideAccess,
  type InsideOptions,
  insideFailed,
  insideNotice,
  insideNotRestored,
  mergeInside,
} from "./inside-access";

export interface InsideWalk {
  /** Whose access changed: a WebID, a group's IRI or "public". One walk each. */
  key: string;
  name: string;
  /** The folder still gives them some access. */
  reduced?: boolean;
  run: (options: InsideOptions) => Promise<InsideAccess>;
}
interface Entry extends InsideWalk {
  text: string;
  busy: boolean;
  result?: InsideAccess;
  /** Nothing is known yet about the items inside: offer to look. */
  again?: boolean;
}

/**
 * Walks run after the folder's own change is saved, so they never hold the dialog open. A walk
 * goes on when the dialog closes, and then says what is left in a toast.
 */
export function useInsideAccess(active?: () => boolean) {
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const set = useCallback((key: string, entry?: Entry) => {
    if (!mounted.current) return;
    setEntries((before) => [
      ...before.filter((other) => other.key !== key),
      ...(entry ? [entry] : []),
    ]);
  }, []);
  /** Show a finished entry, or, once the dialog has closed, say it in a toast. */
  const report = useCallback(
    (key: string, entry: Entry | undefined, attention: boolean) => {
      // A warning can contain both a WebID and private file names. The
      // dialog may have closed because a different account took over.
      if (active?.() === false) return;
      if (mounted.current) set(key, entry);
      else if (entry && attention)
        toast.warning(entry.text, { duration: Number.POSITIVE_INFINITY });
    },
    [set, active],
  );
  const start = useCallback(
    async (walk: InsideWalk, before?: InsideAccess) => {
      running.current.get(walk.key)?.abort();
      const controller = new AbortController();
      running.current.set(walk.key, controller);
      set(walk.key, { ...walk, text: checkingInside(walk.name), busy: true });
      let notice: { text: string; attention: boolean } | undefined;
      let result: InsideAccess | undefined;
      try {
        const now = await walk.run({
          signal: controller.signal,
          ...(before?.next ? { from: before.next } : {}),
        });
        result = mergeInside(before, now);
        notice = insideNotice(walk.name, result, walk.reduced);
      } catch {
        notice = { text: insideFailed(walk.name), attention: true };
      }
      // Stopped because the same access was given again: nothing to report.
      if (running.current.get(walk.key) !== controller) return;
      running.current.delete(walk.key);
      report(
        walk.key,
        notice && {
          ...walk,
          text: notice.text,
          busy: false,
          ...(result ? { result } : { again: true }),
        },
        !!notice?.attention,
      );
    },
    [set, report],
  );
  /** It isn't known whether the folder's change was saved: say so, and offer to look inside. */
  const unclear = useCallback(
    (walk: InsideWalk) =>
      report(walk.key, { ...walk, text: insideFailed(walk.name), busy: false, again: true }, true),
    [report],
  );
  const shown = useRef(entries);
  shown.current = entries;
  /**
   * Call once the folder's access is saved again: stop looking for what it left, and say when
   * items inside may already have lost it (they are left alone).
   */
  const regained = useCallback(
    (key: string, name: string) => {
      const walking = running.current.get(key);
      walking?.abort();
      running.current.delete(key);
      const changed = shown.current.find((entry) => entry.key === key)?.result?.changed.length;
      set(
        key,
        walking || changed
          ? {
              key,
              name,
              text: insideNotRestored(name),
              busy: false,
              run: async () => ({ changed: [], remaining: [], unchecked: [] }),
            }
          : undefined,
      );
    },
    [set],
  );
  return { entries, start, unclear, regained };
}

export function InsideNotices({
  entries,
  onContinue,
}: {
  entries: readonly Entry[];
  onContinue: (walk: InsideWalk, before?: InsideAccess) => void;
}) {
  return (
    <div role="status">
      {entries.map((entry) => (
        <div key={entry.key} className="text-sm">
          <p>{entry.text}</p>
          {!entry.busy && entry.result?.next && (
            <Button variant="link" onClick={() => onContinue(entry, entry.result as InsideAccess)}>
              Check more items
            </Button>
          )}
          {!entry.busy && entry.again && (
            <Button variant="link" onClick={() => onContinue(entry)}>
              Check again
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
