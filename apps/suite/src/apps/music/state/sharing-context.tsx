// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
/** Sharing as Music's pages see it: what is shared, how far the copying is, and its dialogs. */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toastFailure } from "@/lib/load-failure";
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
const shareDialog = () => import("../components/share-list").then(({ ShareList }) => ShareList);
type ShareDialog = Awaited<ReturnType<typeof shareDialog>>;

/** The control that has the keyboard, or the button of the menu that it is in. */
function opener(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  const menu = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return menu ? document.getElementById(menu) : active;
}

/** An edit is often followed by another. */
const SETTLE_MS = 1_000;

export function SharingProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const { snapshot, saving, error, lastingFetch, needed } = useMusic();
  const [own] = useState(createSharingHold);
  const hold = (useContext(PlaybackContext)?.sharing ?? own) as SharingHold<SharingKeeper>;
  /** What was still copying when Music closed goes on here. */
  const keeperNow = () =>
    hold.find(session) ??
    createSharingKeeper(session, hold, {
      fetch: lastingFetch,
      needed,
      async audience(folder) {
        const { webId, storageUrl, mode } = session;
        const [{ VerifiedWacSharingAdapter }, { audienceOf }] = await Promise.all([
          import("@/shell/share/verified-wac-adapter"),
          import("../lib/shared/access"),
        ]);
        const adapter = new VerifiedWacSharingAdapter({
          webId,
          storageUrl,
          mode,
          fetch: lastingFetch,
        });
        return audienceOf(adapter, folder, webId, AbortSignal.timeout(30_000));
      },
    });
  const [keeper, setKeeper] = useState(keeperNow);
  const [made, setMade] = useState(session);
  const [dialog, setDialog] = useState<{ ShareList: ShareDialog; target: ShareTarget }>();
  const from = useRef<HTMLElement | null>(null);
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
      share(target) {
        from.current = opener();
        void shareDialog().then(
          (ShareList) => setDialog({ ShareList, target }),
          (error: unknown) => toastFailure(error, "Couldn’t open the sharing. Try again."),
        );
      },
      changed: () => setVersion((now) => now + 1),
    }),
    [state, keeper, version],
  );
  return (
    <Context value={value}>
      {children}
      {dialog && (
        <dialog.ShareList
          key={dialog.target.id}
          target={dialog.target}
          onClose={() => {
            setDialog(undefined);
            // The first of its two dialogs had the keyboard when the second one opened.
            setTimeout(() => {
              if (document.activeElement === document.body) from.current?.focus();
            }, 0);
          }}
        />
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
