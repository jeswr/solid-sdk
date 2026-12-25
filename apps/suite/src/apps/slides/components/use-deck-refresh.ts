// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import type { SlidesStore } from "../state/slides-store";

/** Other devices need a periodic check even if this window never loses focus. */
const LOOK_AGAIN = 10_000;
/** Signals are hints to re-read the open file. No file content or permissions travel between tabs. */
export function useDeckRefresh(store: SlidesStore, session: PodSession, url: string) {
  useEffect(() => {
    let reading = false;
    let again = false;
    let active = true;
    const look = () => {
      if (!active || document.visibilityState !== "visible") return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      void store
        .refresh(url)
        .catch(() => {
          // Intermittent network errors wait for the next check. The store pauses on a refusal.
        })
        .finally(() => {
          reading = false;
          if (again) {
            again = false;
            look();
          }
        });
    };
    const unsubscribe = session.subscribe((changed) => {
      if (changed === url) look();
    });
    // The demo storage already broadcasts changes across windows.
    let channel: BroadcastChannel | undefined;
    if (session.mode !== "demo" && typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(
          JSON.stringify(["slides:saved", session.webId, session.storageUrl, url]),
        );
        channel.onmessage = look;
      } catch {
        // Browser storage may be blocked. Focus and visibility still work.
      }
    }
    const off = store.onSaved((changed) => {
      if (changed !== url) return;
      try {
        channel?.postMessage("saved");
      } catch {
        // A tab closing its channel must not turn a successful save into a failed one.
      }
    });
    look();
    const timer = setInterval(look, LOOK_AGAIN);
    addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      active = false;
      clearInterval(timer);
      removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
      unsubscribe();
      off();
      channel?.close();
    };
  }, [store, session, url]);
}
