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
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { announceSignOut, queueMemory } from "./memory";
import { createPlaybackStore, PlaybackContext, type PlaybackStore } from "./store";

type Host = ComponentType<{ store: PlaybackStore }>;

export function MusicPlayback({ children }: { children: ReactNode }) {
  const accounts = useOptionalAccounts();
  const ready = !accounts || accounts.status === "ready";
  const owner = accounts?.active;
  // Work can be queued before the first player mounts. Detaching that player
  // alone cannot keep a pending Play or a folder's file names with its owner.
  const scope = ready
    ? JSON.stringify([owner?.id, owner?.webId, owner?.storageUrl, accounts?.sessionVersion])
    : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each session owns its player and pending work.
  const store = useMemo(createPlaybackStore, [scope]);
  useEffect(
    () => () => {
      if (store.adding.busy) store.adding.stop();
      store.sharing.end();
    },
    [store],
  );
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
    if (!ready || !wanted || failed || Host) return;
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
  }, [ready, wanted, failed, Host, store]);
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
      {ready && wanted && Host ? <Host store={store} /> : null}
    </PlaybackContext>
  );
}
