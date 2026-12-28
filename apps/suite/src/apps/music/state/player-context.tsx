// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
/** How Music's pages see the player that runs above them. */
import {
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { queueMemory } from "../playback/memory";
import { EMPTY_STATE, type Player, type PlayerActions, type PlayerState } from "../playback/player";
import { PlayerBinding } from "../playback/player-binding";
import type { QueueNotice } from "../playback/resume";
import { createPlaybackStore, PlaybackContext, type PlaybackStore } from "../playback/store";
import { useMusic } from "./music-context";

function usePlayback(): PlaybackStore {
  const store = useContext(PlaybackContext);
  if (!store) throw new Error("Music needs the player around it");
  return store;
}
function usePlayerObject(store: PlaybackStore): Player | undefined {
  return useSyncExternalStore(
    store.subscribe,
    () => store.player,
    () => undefined,
  );
}
const never = () => () => {};
const emptyNotice: QueueNotice = { status: "empty" };
const noQueue = () => emptyNotice;

/** Saving or checking the queue does not need to redraw every song in the library. */
export function useQueueSync() {
  const resume = usePlayerObject(usePlayback())?.resume;
  const notice = useSyncExternalStore(
    resume?.subscribe ?? never,
    resume?.getSnapshot ?? noQueue,
    noQueue,
  );
  return { resume, notice };
}

/** The player's state, without the position in the song, and everything it can do. */
export function usePlayer(): PlayerState & PlayerActions {
  const store = usePlayback();
  const player = usePlayerObject(store);
  const state = useSyncExternalStore(
    player?.subscribe ?? never,
    player?.getState ?? (() => EMPTY_STATE),
    () => EMPTY_STATE,
  );
  const actions = useMemo<PlayerActions>(
    () => ({
      playTracks: (...args) => store.run((player) => player.playTracks(...args)),
      enqueue: (...args) => store.run((player) => player.enqueue(...args)),
      dispatch: (action) => store.run((player) => player.dispatch(action)),
      toggle: () => store.run((player) => player.toggle()),
      next: () => store.run((player) => player.next()),
      previous: () => store.run((player) => player.previous()),
      jump: (id) => store.run((player) => player.jump(id)),
      seek: (seconds) => store.run((player) => player.seek(seconds)),
      setVolume: (volume) => store.run((player) => player.setVolume(volume)),
      setMuted: (muted) => store.run((player) => player.setMuted(muted)),
      setSleep: (sleep) => store.run((player) => player.setSleep(sleep)),
      clear: () => store.run((player) => player.clear()),
      // Asked only of a queue on the screen, so the player is there.
      keepCurrent: () => store.player?.keepCurrent() ?? (() => {}),
      restore: (...args) => store.run((player) => player.restore(...args)),
    }),
    [store],
  );
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}

/** Seconds into the current song; only what shows the time should ask for it. */
export function useElapsed(): number {
  const player = usePlayerObject(usePlayback());
  return useSyncExternalStore(
    player?.subscribeElapsed ?? never,
    player?.getElapsed ?? (() => 0),
    () => 0,
  );
}

/** Whether the player could not be downloaded, and a way to try again. */
export function usePlayerFailure(): { failed: boolean; retry: () => void } {
  const store = usePlayback();
  const failed = useSyncExternalStore(
    store.subscribe,
    () => store.failed,
    () => false,
  );
  return { failed, retry: store.retry };
}

/** Keeps the player and this open library in step. */
function PlayerLink() {
  const store = usePlayback();
  const player = usePlayerObject(store);
  const music = useMusic();
  const refresh = useRef(music.refresh);
  refresh.current = music.refresh;
  useEffect(() => store.onListen(() => void refresh.current()), [store]);
  const preferences = music.snapshot?.preferences.value;
  useEffect(() => {
    if (preferences) player?.setArtworkPolicy(preferences);
  }, [player, preferences]);
  const tracks = music.snapshot?.library.tracks;
  const library = music.snapshot?.library;
  // Only a library that was read in full, with no change still on its way, can say a song is gone.
  const settled =
    !music.saving &&
    !music.error &&
    !music.snapshot?.copied &&
    !music.snapshot?.failures?.some((failure) => failure.area === "library");
  useEffect(() => {
    if (settled && library) player?.follow(library);
  }, [player, library, settled]);
  const restored = useRef<Player | undefined>(undefined);
  useEffect(() => {
    if (!player || !tracks?.length || restored.current === player) return;
    restored.current = player;
    const saved = queueMemory(player.session).load();
    if (saved) player.restore(saved, tracks);
  }, [player, tracks]);
  usePlayerKeys(player);
  return null;
}

/** Space, Shift + N and Shift + P, while Music is open and nothing else wants the key. */
function usePlayerKeys(player: Player | undefined): void {
  useEffect(() => {
    if (!player) return;
    const handler = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.repeat ||
        event.isComposing
      )
        return;
      if (!(event.target instanceof Element)) return;
      const target = event.target;
      if (
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role=slider], [role=menu], [role=combobox], [role=textbox], [role=spinbutton]',
        )
      )
        return;
      const dialog = target.closest('[role="dialog"], [role="alertdialog"]');
      if (dialog && !dialog.hasAttribute("data-music-player")) return;
      const run = (action: () => void) => {
        event.preventDefault();
        action();
      };
      if (
        event.code === "Space" &&
        !target.closest(
          "button, a, summary, [role=button], [role=checkbox], [role=switch], [role=tab], [role=option], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=treeitem], [role=slider], [role=radio]",
        )
      )
        run(player.toggle);
      else if (event.shiftKey && event.key.toLowerCase() === "n") run(player.next);
      else if (event.shiftKey && event.key.toLowerCase() === "p") run(player.previous);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [player]);
}

/**
 * Connects Music to the player that the suite's layout holds. Where there is none (a standalone
 * preview, tests), Music runs its own, which ends with it.
 */
export function PlayerProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const shared = useContext(PlaybackContext);
  const [own] = useState(createPlaybackStore);
  const store = shared ?? own;
  useEffect(() => {
    store.want();
    return store.release;
  }, [store]);
  return (
    <PlaybackContext value={store}>
      {shared ? null : <PlayerBinding store={own} session={session} />}
      <PlayerLink />
      {children}
    </PlaybackContext>
  );
}
