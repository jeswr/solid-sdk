// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
import { announceSignOut, queueMemory } from "./memory";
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
  const failed = useSyncExternalStore(
    store.subscribe,
    () => store.failed,
    () => false,
  );
  useEffect(() => {
    if (!wanted || failed || Host) return;
    let live = true;
    import("./playback-host").then(
      (module) => {
        if (live) setHost(() => module.PlaybackHost);
      },
      // Offline before the first song: Music still opens, says so and offers to try again.
      () => {
        if (live) store.fail();
      },
    );
    return () => {
      live = false;
    };
  }, [wanted, failed, Host, store]);
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        // Stopping first, or the player would write the queue down again as it closes.
        if (store.player?.session.webId === account.webId) store.player.signOut();
        queueMemory(account).clear();
        announceSignOut(account);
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
