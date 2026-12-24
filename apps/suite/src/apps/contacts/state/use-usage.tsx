// AUTHORED-BY Claude Opus 5.5
"use client";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { combinedUsage, readUsage, recordUsage, saveUsage, type UsageMap, usageKey } from "./usage";

interface UsageValue {
  usage: UsageMap;
  record(id: string): void;
  /** Counts what was done with the merged-away contacts for the kept one. Returns the undo. */
  merge(kept: string, others: readonly string[]): () => void;
}
const UsageContext = createContext<UsageValue>({
  usage: new Map(),
  record: () => {},
  merge: () => () => {},
});

/** Per-account counts, in this browser, of emails, calls and profile visits from a card. */
export function UsageProvider({ children }: { children: ReactNode }) {
  const session = usePodSessionState();
  const webId = session.status === "ready" ? session.session.webId : undefined;
  const [usage, setUsage] = useState<UsageMap>(new Map());
  useEffect(() => {
    if (!webId) return;
    const sync = () => {
      try {
        setUsage(readUsage(localStorage, webId));
      } catch {
        setUsage(new Map());
      }
    };
    sync();
    const listen = (event: StorageEvent) => {
      if (event.key === usageKey(webId)) sync();
    };
    addEventListener("storage", listen);
    return () => removeEventListener("storage", listen);
  }, [webId]);
  const change = (next: (webId: string, stored: UsageMap) => UsageMap) => {
    if (!webId) return;
    try {
      // Start from what is stored now, so counts another tab saved since are kept.
      setUsage(next(webId, readUsage(localStorage, webId)));
    } catch {
      /* Counting is a convenience; a blocked browser store never stops the action. */
    }
  };
  return (
    <UsageContext
      value={{
        usage,
        record: (id) =>
          change((webId, stored) => recordUsage(localStorage, webId, stored, id, Date.now())),
        merge: (kept, others) => {
          let undo = () => {};
          change((webId, stored) => {
            const before = stored.get(kept);
            const next = combinedUsage(stored, [kept, ...others]);
            if (!next || next.count === before?.count) return stored;
            undo = () =>
              change((webId, stored) => saveUsage(localStorage, webId, stored, kept, before));
            return saveUsage(localStorage, webId, stored, kept, next);
          });
          return () => undo();
        },
      }}
    >
      {children}
    </UsageContext>
  );
}

export function useUsage() {
  return useContext(UsageContext);
}
