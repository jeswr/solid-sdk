// AUTHORED-BY Claude Opus 5.6
"use client";
/** Sharing as Music's pages see it: what is shared, how far the copying is, and its dialogs. */
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { createSharingHold, type SharingHold } from "../playback/sharing";
import { PlaybackContext } from "../playback/store";
import { useMusic } from "./music-context";
import { createSharingKeeper, type SharingKeeper, type SharingState } from "./sharing-keeper";

export interface ShareTarget {
  readonly id: string;
  readonly name: string;
  readonly kind: "playlist" | "album";
}
interface SharingContextValue extends SharingState {
  readonly keeper: SharingKeeper;
  /** Changes whenever who can open something may have changed. */
  readonly version: number;
  share(target: ShareTarget): void;
  changed(): void;
}
const Context = createContext<SharingContextValue | undefined>(undefined);
// Most visits never open it, and it brings the suite's share dialog along.
const ShareList = lazy(() =>
  import("../components/share-list").then(({ ShareList }) => ({ default: ShareList })),
);

/** An edit is often followed by another. */
const SETTLE_MS = 1_000;

export function SharingProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const { snapshot, saving, error, lastingFetch } = useMusic();
  const [own] = useState(createSharingHold);
  const hold = (useContext(PlaybackContext)?.sharing ?? own) as SharingHold<SharingKeeper>;
  /** What was still copying when Music closed goes on here. */
  const keeperNow = () => hold.find(session) ?? createSharingKeeper(session, hold, lastingFetch);
  const [keeper, setKeeper] = useState(keeperNow);
  const [made, setMade] = useState(session);
  const [target, setTarget] = useState<ShareTarget>();
  const [version, setVersion] = useState(0);
  if (made !== session) {
    setMade(session);
    setKeeper(keeperNow());
  }
  useEffect(() => keeper.open(session), [keeper, session]);
  const state = useSyncExternalStore(keeper.subscribe, keeper.getState, keeper.getState);
  const library = snapshot?.library;
  // Only a library that was read in full, with no change still on its way, says what to share.
  const complete =
    !saving &&
    !error &&
    !snapshot?.offline &&
    !snapshot?.libraryError &&
    !snapshot?.failures?.some((failure) => failure.area === "library");
  useEffect(() => {
    if (!library || !complete) return;
    const timer = setTimeout(
      () =>
        void keeper.follow(library).catch(() => {
          // Asked again with the next look at the library.
        }),
      SETTLE_MS,
    );
    return () => clearTimeout(timer);
  }, [keeper, library, complete]);
  const value = useMemo<SharingContextValue>(
    () => ({
      ...state,
      keeper,
      version,
      share: setTarget,
      changed: () => setVersion((now) => now + 1),
    }),
    [state, keeper, version],
  );
  return (
    <Context value={value}>
      {children}
      {target && (
        <Suspense fallback={null}>
          <ShareList key={target.id} target={target} onClose={() => setTarget(undefined)} />
        </Suspense>
      )}
    </Context>
  );
}
export function useSharing(): SharingContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("SharingProvider is required");
  return value;
}
/** The library's own list, when others can open it. */
export function useShared(id: string) {
  const { keeper, sharing, jobs } = useSharing();
  const folder = sharing && keeper.folder(id);
  return { folder, link: sharing?.lists[id], job: jobs[id] };
}
