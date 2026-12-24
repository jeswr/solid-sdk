// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { watchLive } from "@/lib/session/watch-live";
import { useSlides } from "./slides-context";

/** Keeps an open presentation up to date with what other people save to it. */
export function useLiveDeck(url: string, open: boolean) {
  const { store, session } = useSlides();
  const live = open && store.isSaved(url);
  useEffect(() => {
    if (!live) return;
    // A pod that can't be reached now is asked again at the next change, focus or reconnection.
    const look = () => void store.refresh(url).catch(() => {});
    const visible = () => {
      if (document.visibilityState === "visible") look();
    };
    const stop = watchLive(session, url, look);
    addEventListener("online", look);
    addEventListener("focus", look);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stop();
      removeEventListener("online", look);
      removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [live, url, store, session]);
}
