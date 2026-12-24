// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { readContacts } from "@/shell/share/contacts";
import { useForms } from "./forms-context";

/** Names from the signed-in person's own contacts, read once there is somebody to name. */
export function useContactNames(wanted: boolean) {
  const { session } = useForms();
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const found = new Map<string, string>();
    void (async () => {
      for await (const people of readContacts(session)) {
        if (!live) return;
        for (const { webId, displayName } of people)
          if (webId && displayName) found.set(webId, displayName);
        setNames(new Map(found));
      }
    })().catch(() => {}); // Without contacts, the addresses themselves are shown.
    return () => {
      live = false;
      setNames(new Map());
    };
  }, [session, wanted]);
  return (webId: string | undefined) => webId && names.get(webId);
}
