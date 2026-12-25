// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useMemo, useReducer } from "react";
import { deviceWritesEnded } from "@/lib/session/device-storage";
import { useSlides } from "../state/slides-context";

const prefix = "solid-slides:starred:";

/** Private to this account and cleared at sign-out. Each deck has its own entry so that
 * different stars set in two windows can't overwrite each other. */
export function useDeckStars(only?: string) {
  const { device, session, decks } = useSlides();
  const [revision, changed] = useReducer((value) => value + 1, 0);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(prefix)) changed();
    };
    addEventListener("storage", update);
    return () => removeEventListener("storage", update);
  }, []);
  const key = useMemo(
    () => (url: string) =>
      `${prefix}${JSON.stringify([session.webId, `${session.mode}:${session.storageUrl}`, url])}`,
    [session],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision changes when another tab updates the stars.
  const starred = useMemo(() => {
    const found = new Set<string>();
    try {
      const local = device();
      const entries = only === undefined ? decks : [{ url: only }];
      for (const { url } of entries) if (local.getItem(key(url)) === "1") found.add(url);
    } catch {
      // Browser storage is optional.
    }
    return found;
  }, [device, key, decks, only, revision]);
  const toggle = (url: string) => {
    if (deviceWritesEnded(session)) return;
    try {
      if (starred.has(url)) device().removeItem(key(url));
      else device().setItem(key(url), "1");
      changed();
    } catch {
      toast.error("This device couldn’t save your choice.");
    }
  };
  return { starred, toggle };
}
