// AUTHORED-BY Claude Opus 5.5
"use client";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { readUsage, recordUsage, type UsageMap, usageKey } from "./usage";

const UsageContext = createContext<{ usage: UsageMap; record(id: string): void }>({
  usage: new Map(),
  record: () => {},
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
  return (
    <UsageContext
      value={{
        usage,
        record: (id) => {
          if (!webId) return;
          try {
            // Start from what is stored now, so counts another tab saved since are kept.
            setUsage(
              recordUsage(localStorage, webId, readUsage(localStorage, webId), id, Date.now()),
            );
          } catch {
            /* Counting is a convenience; a blocked browser store never stops the action. */
          }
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
