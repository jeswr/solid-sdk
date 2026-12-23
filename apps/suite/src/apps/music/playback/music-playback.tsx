// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Mounted once around every app, so music carries on from one to the next. It costs a page
 * nothing: the player, its session and the now-playing bar are downloaded when Music opens.
 */
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { queueMemory } from "./memory";
import { createPlaybackStore, PlaybackContext, type PlaybackStore } from "./store";

type Host = ComponentType<{ store: PlaybackStore }>;

export function MusicPlayback({ children }: { children: ReactNode }) {
  const [store] = useState(createPlaybackStore);
  const [Host, setHost] = useState<Host>();
  const wanted = useSyncExternalStore(
    store.subscribe,
    () => store.wanted,
    () => false,
  );
  useEffect(() => {
    if (!wanted || Host) return;
    let live = true;
    import("./playback-host").then(
      (module) => {
        if (live) setHost(() => module.PlaybackHost);
      },
      // Offline before the first song: Music still opens, and tries again next time.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [wanted, Host]);
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        // Stopping first, or the player would write the queue down again as it closes.
        if (store.player?.session.webId === account.webId) store.player.clear();
        queueMemory(account).clear();
      }),
    [store],
  );
  return (
    <PlaybackContext value={store}>
      {children}
      {wanted && Host ? <Host store={store} /> : null}
    </PlaybackContext>
  );
}
