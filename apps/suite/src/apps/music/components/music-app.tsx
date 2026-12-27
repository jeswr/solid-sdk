// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (smart playlists, settings in the sidebar)
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  ErrorState,
  LoadingSkeleton,
  Switch,
  Toaster,
} from "@jeswr/suite-ui";
import {
  CloudOff,
  Disc3,
  Download,
  Heart,
  History,
  House,
  ListMusic,
  Music2,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { AppShortcuts } from "@/apps/bookmarks/components/app-shortcuts";
import { useRoutePathname } from "@/lib/route-params";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useShortcut } from "@/shell/shortcuts/provider";
import { DOWNLOADED } from "../lib/collections";
import { playlistHref } from "../lib/navigation";
import { smartId } from "../lib/smart/saved";
import { DownloadsProvider } from "../state/downloads-context";
import { MusicProvider, useMusic } from "../state/music-context";
import { PlayerProvider } from "../state/player-context";
import { SharingProvider, useSharing } from "../state/sharing-context";
import { useMusicSearchItems } from "../state/use-search-items";
import { AddingStatus, AddMenu, AddMusicProvider } from "./add-files";
import { useDownloadsKeepUp } from "./downloads";
import { MusicPlayer } from "./player";
import { CreatePlaylist, NewPlaylist } from "./playlist-dialogs";
import { CopyingStatus } from "./sharing-status";

// The suite's list of shared things reads the inbox, for which the library doesn't wait.
const SharedWithYou = lazy(() =>
  import("./shared-with-you").then(
    ({ SharedWithYou }) => ({ default: SharedWithYou }),
    // Without a connection the rest of Music is still there.
    () => ({ default: () => null }),
  ),
);
const navigation = [
  ["Home", "/music", House],
  ["Songs", "/music/tracks", Music2],
  ["Albums", "/music/albums", Disc3],
  ["Artists", "/music/artists", Users],
  ["Playlists", "/music/playlists", ListMusic],
  ["Liked songs", "/music/liked", Heart],
  ["History", "/music/history", History],
  ["Trash", "/music/trash", Trash2],
] as const;
function Sidebar({ session }: { session: PodSession }) {
  const pathname = useRoutePathname();
  const music = useMusic();
  const { sharing, keeper } = useSharing();
  const downloaded = music.snapshot?.downloaded?.size
    ? playlistHref(smartId(music.storage, DOWNLOADED))
    : undefined;
  const lists = [
    ...(music.snapshot?.playlists ?? []).map(({ id, name }) => ({ id, name, Icon: ListMusic })),
    ...(music.snapshot?.smart?.playlists ?? []).map(({ id, name }) => ({
      id: smartId(music.storage, id),
      name,
      Icon: Sparkles,
    })),
  ];
  return (
    <nav className="mus-sidebar" aria-label="Music">
      <AddMenu />
      <ul>
        {navigation.map(([name, href, Icon]) => (
          <li key={href}>
            <Link href={href} aria-current={pathname === href ? "page" : undefined}>
              <Icon size={18} aria-hidden="true" />
              {name}
              {name === "Songs" && music.snapshot ? (
                <span className="mus-nav-count">{music.snapshot.library.tracks.length}</span>
              ) : null}
            </Link>
          </li>
        ))}
        {downloaded && (
          <li>
            <Link href={downloaded} aria-current={pathname === downloaded ? "page" : undefined}>
              <Download size={18} aria-hidden="true" />
              Downloaded
              <span className="mus-nav-count">{music.snapshot?.downloaded?.size}</span>
            </Link>
          </li>
        )}
      </ul>
      <div className="mus-sidebar-heading">
        <h2>Your playlists</h2>
        <CreatePlaylist compact />
      </div>
      <ul>
        {lists.map(({ id, name, Icon }) => (
          <li key={id}>
            <Link
              href={playlistHref(id)}
              aria-current={pathname === playlistHref(id) ? "page" : undefined}
            >
              <Icon size={16} aria-hidden="true" />
              <span className="mus-truncate">{name}</span>
              {sharing && keeper.folder(id) && (
                <Share2
                  size={14}
                  className="mus-shared-mark"
                  role="img"
                  aria-label="Shared by you"
                />
              )}
            </Link>
          </li>
        ))}
      </ul>
      <Suspense fallback={null}>
        <SharedWithYou session={session} />
      </Suspense>
      <div className="mus-sidebar-foot">
        <Settings />
      </div>
    </nav>
  );
}
function Settings() {
  const music = useMusic();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost">
          <Settings2 size={18} aria-hidden="true" />
          Music settings
        </Button>
      </DialogTrigger>
      <DialogContent className="mus-dialog">
        <DialogHeader>
          <DialogTitle>Music settings</DialogTitle>
          <DialogDescription>
            Cover art from your own files is always shown. Other covers can be loaded from the web.
          </DialogDescription>
        </DialogHeader>
        <div className="mus-setting-row">
          <label htmlFor="mus-artwork">Load images from Spotify</label>
          <Switch
            id="mus-artwork"
            checked={music.snapshot?.preferences.value.artwork === "hot-link"}
            disabled={
              !music.snapshot ||
              music.snapshot.failures?.some((failure) => failure.url.endsWith("/preferences.json"))
            }
            onCheckedChange={music.artwork}
            aria-describedby="mus-artwork-help"
          />
        </div>
        <p id="mus-artwork-help" className="mus-muted">
          Off by default. When it is on, Spotify can see your IP address.
        </p>
      </DialogContent>
    </Dialog>
  );
}
/** The player listens for its own keys; here they are only named, for the list that `?` opens. */
const NAMED = [
  ["Space", "Play or pause"],
  ["Shift+N", "Next song"],
  ["Shift+P", "Previous song"],
] as const;
function NamedKey({ keys, label }: { keys: string; label: string }) {
  useShortcut({
    id: `music.${keys}`,
    keys,
    label,
    group: "Music",
    run() {},
    when: () => false,
  });
  return null;
}
/** Inside the frame, which is where the shell listens for keys. */
function Shortcuts() {
  const music = useMusic();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <AppShortcuts
        group="Music"
        shortcuts={[
          ["c", "New playlist", () => setCreating(true), Boolean(music.snapshot) && !creating],
        ]}
      />
      {NAMED.map(([keys, label]) => (
        <NamedKey key={keys} keys={keys} label={label} />
      ))}
      <NewPlaylist open={creating} onOpenChange={setCreating} />
    </>
  );
}
function Chrome({ session, children }: { session: PodSession; children: ReactNode }) {
  const pathname = useRoutePathname();
  const music = useMusic();
  useMusicSearchItems();
  useDownloadsKeepUp();
  return (
    <AppFrame
      app="music"
      flush
      sidebar={<Sidebar session={session} />}
      search={{
        placeholder: "Search in Music",
        action: "/music/search",
        scopeLabel: "in Music",
        suggest: true,
      }}
    >
      <Shortcuts />
      <div className="mus-frame-body">
        <div className="mus-content">
          <AddingStatus />
          <CopyingStatus />
          {music.snapshot?.offline && (
            <p role="status" className="mus-offline">
              <CloudOff size={16} aria-hidden="true" />
              {music.snapshot.downloaded?.size
                ? "No connection. Your downloaded songs still play."
                : "No connection. Download songs to play them offline."}
            </p>
          )}
          {children}
          <p role="status" aria-live="polite" className={music.saving ? "mus-save" : "mus-sr-only"}>
            {music.saving ? "Saving…" : music.notice}
          </p>
        </div>
        {pathname === "/music/import" || pathname === "/music/trash" ? null : (
          <div className="mus-fab-slot">
            <AddMenu floating />
          </div>
        )}
        <MusicPlayer />
      </div>
    </AppFrame>
  );
}
function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status === "loading")
    return (
      <div className="mus-content">
        <AppHeading>Music</AppHeading>
        <LoadingSkeleton label="Opening Music" preset="grid" />
      </div>
    );
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out")
    return (
      <div className="mus-content">
        <AppHeading>Music</AppHeading>
        <p role="status">Sign in to open your Music</p>
      </div>
    );
  if (state.status === "error")
    return (
      <div className="mus-content">
        <AppHeading>Can’t open Music</AppHeading>
        <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
      </div>
    );
  return (
    <DownloadsProvider
      key={`${state.session.webId}-${state.session.storageUrl}`}
      session={state.session}
    >
      <MusicProvider session={state.session}>
        <PlayerProvider session={state.session}>
          <SharingProvider session={state.session}>
            <AddMusicProvider>
              <Chrome session={state.session}>{children}</Chrome>
            </AddMusicProvider>
          </SharingProvider>
        </PlayerProvider>
      </MusicProvider>
    </DownloadsProvider>
  );
}
export function MusicApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
