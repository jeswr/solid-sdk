// AUTHORED-BY Claude Opus 5.6
"use client";
import { usePathname } from "next/navigation";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { NowPlayingBar } from "./now-playing-bar";
import { PlayerBinding } from "./player-binding";
import type { PlaybackStore } from "./store";

/** The player has a session of its own: the one inside Music ends when Music closes. */
export function PlaybackHost({ store }: { store: PlaybackStore }) {
  return (
    <PodSessionProvider>
      <AccountPlayer store={store} />
    </PodSessionProvider>
  );
}
function AccountPlayer({ store }: { store: PlaybackStore }) {
  const state = usePodSessionState();
  const pathname = usePathname();
  if (state.status !== "ready") return null;
  const { session } = state;
  return (
    <>
      <PlayerBinding
        key={`${session.webId} ${session.storageUrl}`}
        store={store}
        session={session}
      />
      {/^\/music(?:\/|$)/u.test(pathname) ? null : <NowPlayingBar store={store} />}
    </>
  );
}
