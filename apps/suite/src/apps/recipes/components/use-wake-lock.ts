// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";

export type WakeState = "off" | "on" | "refused" | "unsupported";
/** Keep the screen on while `wanted`. The browser drops the lock whenever the page is hidden. */
export function useWakeLock(wanted: boolean): WakeState {
  const [state, setState] = useState<WakeState>("off");
  useEffect(() => {
    if (!("wakeLock" in navigator)) {
      setState("unsupported");
      return;
    }
    if (!wanted) {
      setState("off");
      return;
    }
    let live = true;
    let lock: WakeLockSentinel | undefined;
    let requesting = false;
    const request = async () => {
      if (requesting || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      requesting = true;
      try {
        const acquired = await navigator.wakeLock.request("screen");
        if (!live) {
          await acquired.release();
          return;
        }
        lock = acquired;
        setState("on");
      } catch {
        if (live) setState("refused");
      } finally {
        requesting = false;
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => {});
    };
  }, [wanted]);
  return state;
}
