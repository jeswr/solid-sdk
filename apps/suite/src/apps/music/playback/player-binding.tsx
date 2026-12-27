// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { useEffect, useRef } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { createPlayer } from "./player";
import { syncQueue } from "./resume";
import type { PlaybackStore } from "./store";

/** One player for one account: it stops when the person leaves the account. */
export function PlayerBinding({ store, session }: { store: PlaybackStore; session: PodSession }) {
  const latest = useRef(session);
  latest.current = session;
  useEffect(() => {
    const player = createPlayer({
      session: () => latest.current,
      resume: syncQueue(() => latest.current),
      onListen: store.listened,
    });
    store.attach(player);
    const unbind = store.adding.bind(() => latest.current);
    return () => {
      unbind();
      store.sharing.end();
      store.detach(player);
      player.dispose();
    };
  }, [store]);
  return null;
}
