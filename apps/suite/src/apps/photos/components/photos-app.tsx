// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropZoneOverlay,
  LoadingSkeleton,
  Toaster,
  toast,
} from "@jeswr/suite-ui";
import {
  Album,
  FolderInput,
  HardDrive,
  Heart,
  Images,
  MapPin,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppShortcuts } from "@/apps/bookmarks/components/app-shortcuts";
import { decodeRef } from "@/lib/refs";
import { normalizePathname } from "@/lib/route-params";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { setDocumentTitle } from "@/shell/lib/document-title";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { takeHandedOver } from "../lib/browser/handed-over";
import { REMOVE_LOCATION_HELP } from "../lib/model/location-copy";
import { PhotosProvider, usePhotos } from "../state/photos-context";
import { usePhotosSearchItems } from "../state/use-search-items";
import { usePageAddress, ViewingProvider } from "./address";
import { AlbumDialog } from "./album-dialogs";
import { LibraryFailure } from "./library-state";
import { LightboxScreen } from "./lightbox";
import { UploadPanel } from "./upload-panel";

const UploadContext = createContext<{ request: () => void; stripLocation: boolean }>({
  request: () => {},
  stripLocation: true,
});
export function useRequestUpload() {
  return useContext(UploadContext).request;
}
/** Whether the person has uploads lose their location. */
export function useUploadChoice() {
  const { stripLocation } = useContext(UploadContext);
  return { stripLocation };
}
/** The section that a page belongs to: an album's page is in Albums. */
function active(pathname: string) {
  return pathname.startsWith("/photos/a/") ? "/photos/albums" : pathname;
}
const SECTIONS: Record<string, string> = {
  "/photos/albums": "Albums",
  "/photos/favourites": "Favourites",
  "/photos/places": "Places",
  "/photos/trash": "Trash",
  "/photos/storage": "Storage",
  "/photos/import": "Import",
  "/photos/search": "Search",
};
/** The tab and the history say which photo, album or section is open. */
function usePageName({ photos, albums }: Pick<ReturnType<typeof usePhotos>, "photos" | "albums">) {
  const pathname = normalizePathname(usePathname() ?? "/");
  const name = useMemo(() => {
    const [, kind, ref] = /^\/photos\/([ap])\/([^/]+)$/.exec(pathname) ?? [];
    if (!ref) return SECTIONS[pathname];
    try {
      const url = decodeRef(ref);
      return kind === "p"
        ? photos.find((photo) => photo.ref === url)?.name
        : albums.find((album) => album.url === url)?.name;
    } catch {
      return undefined; // The page itself says that the address is no good.
    }
  }, [pathname, photos, albums]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each address has its own title
  useEffect(() => {
    setDocumentTitle([...(name ? [name] : []), "Photos", "Solid Suite"].join(" · "));
  }, [name, pathname]);
}
function Chrome({ session, children }: { session: PodSession; children: ReactNode }) {
  const photos = usePhotos();
  const { pathname } = usePageAddress();
  usePageName(photos);
  usePhotosSearchItems(photos);
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const [strip, setStrip] = useState(true);
  const uploadNow = useRef(photos.upload);
  const account = useRef(session);
  useEffect(() => {
    let remove = true;
    try {
      remove = localStorage.getItem("photos-remove-location") !== "false";
    } catch {
      /* Storage may be disabled. */
    }
    setStrip(remove);
    const { files, lost } = takeHandedOver(account.current);
    if (files.length) uploadNow.current(files, remove);
    if (lost)
      toast.error("Your photos weren't uploaded, because the page loaded again.", {
        action: { label: "Choose again", onClick: () => picker.current?.click() },
      });
  }, []);
  const request = () => picker.current?.click();
  // biome-ignore lint/correctness/useExhaustiveDependencies: request only reads a ref
  const uploading = useMemo(() => ({ request, stripLocation: strip }), [strip]);
  const uploadMenu = (className: string, floating = false) => (
    <div className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {floating ? (
            <Button aria-label="Upload" title="Upload">
              {/* In a span: the top bar makes its icon buttons smaller than this one. */}
              <span className="flex">
                <Plus size={24} aria-hidden="true" />
              </span>
            </Button>
          ) : (
            <Button>
              <Upload size={18} aria-hidden="true" />
              Upload
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={request}>Upload files</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => folderPicker.current?.click()}>
            Upload folder
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/photos/import">Import from Google Takeout</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={strip}
            onCheckedChange={(value) => {
              setStrip(value);
              try {
                localStorage.setItem("photos-remove-location", String(value));
              } catch {
                /* Storage may be disabled. */
              }
            }}
          >
            Remove location from uploads
          </DropdownMenuCheckboxItem>
          <DropdownMenuLabel className="max-w-72 whitespace-normal text-xs font-normal">
            {REMOVE_LOCATION_HELP}
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  /** What has just been uploaded and is in the library, to put in an album together. */
  const uploaded = photos.uploads.items
    .filter(({ status }) => status === "done")
    .map(({ id }) => `${photos.io.root}items/${id}.ttl#it`)
    .filter((ref) => photos.photos.some((photo) => photo.ref === ref));
  const [filing, setFiling] = useState<string[]>([]);
  const navigation = [
    { href: "/photos", name: "Photos", icon: Images, count: photos.photos.length },
    { href: "/photos/albums", name: "Albums", icon: Album, count: photos.albums.length },
    {
      href: "/photos/favourites",
      name: "Favourites",
      icon: Heart,
      count: photos.photos.filter((photo) => photos.favourites.includes(photo.ref)).length,
    },
    { href: "/photos/places", name: "Places", icon: MapPin, count: undefined },
    { href: "/photos/trash", name: "Trash", icon: Trash2, count: photos.trash.length },
    { href: "/photos/storage", name: "Storage", icon: HardDrive, count: undefined },
    { href: "/photos/import", name: "Import", icon: FolderInput, count: undefined },
  ];
  return (
    <UploadContext value={uploading}>
      <AppFrame
        app="photos"
        flush
        sidebar={
          <div className="pho-sidebar">
            {uploadMenu("pho-upload-desktop")}
            <nav aria-label="Photos">
              <ul>
                {navigation.map(({ href, name, icon: Icon, count }) => (
                  <li key={href}>
                    <Link href={href} aria-current={active(pathname) === href ? "page" : undefined}>
                      <Icon size={20} aria-hidden="true" />
                      <span>{name}</span>
                      {count !== undefined && (
                        <span className="pho-count" title={`${count} items`}>
                          {count}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        }
        search={{
          placeholder: "Search in Photos",
          action: "/photos/search",
          scopeLabel: "in Photos",
          suggest: true,
        }}
        actions={uploadMenu("pho-upload-mobile", true)}
      >
        <AppShortcuts group="Photos" shortcuts={[["c", "Upload photos", request]]} />
        <input
          ref={picker}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          aria-label="Upload photos and videos"
          onChange={(event) => {
            photos.upload(Array.from(event.target.files ?? []), strip);
            event.target.value = "";
          }}
        />
        <input
          ref={folderPicker}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          {...{ webkitdirectory: "" }}
          aria-label="Upload photos and videos folder"
          onChange={(event) => {
            photos.upload(Array.from(event.target.files ?? []), strip);
            event.target.value = "";
          }}
        />
        <DropZoneOverlay
          folderName="photos and videos"
          onFiles={(files) => {
            photos.upload(
              files.files.map((entry) => entry.file),
              strip,
            );
          }}
        >
          {children}
        </DropZoneOverlay>
        <div className="pho-save-status" role="status">
          {photos.accessProgress
            ? `Updating who can open your photos: ${photos.accessProgress.done} of ${photos.accessProgress.total}`
            : photos.saving
              ? photos.counted || "Saving…"
              : photos.announcement}
        </div>
        {photos.uploads.items.length > 0 && (
          <div className="pho-dock" ref={measureDock}>
            <UploadPanel
              uploads={photos.uploads}
              onPause={photos.pauseUploads}
              onResume={photos.resumeUploads}
              onStop={photos.stopUploads}
              onRetry={() => photos.retryUploads(strip)}
              onDuplicates={photos.uploadDuplicates}
              onChoose={request}
              onDismiss={photos.dismissUploads}
              onAddToAlbum={uploaded.length ? () => setFiling(uploaded) : undefined}
            />
          </div>
        )}
        <AlbumDialog
          open={filing.length > 0}
          refs={filing}
          onClose={() => setFiling([])}
          onDone={photos.dismissUploads}
        />
      </AppFrame>
    </UploadContext>
  );
}
/** Messages stay above the uploads on a phone, however much of them is open. */
function measureDock(dock: HTMLElement | null) {
  if (!dock || typeof ResizeObserver === "undefined") return;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() =>
    style.setProperty("--pho-dock-h", `${dock.offsetHeight}px`),
  );
  observer.observe(dock);
  return () => {
    observer.disconnect();
    style.removeProperty("--pho-dock-h");
  };
}
function SessionGate({ children }: { children: ReactNode }) {
  const session = usePodSessionState();
  // Settings > Offline governs this device's copy; unknown (null) while the settings load.
  const settings = useOptionalPreferences();
  const keep = !settings ? true : settings.ready ? settings.preferences.offline : null;
  if (session.status === "loading")
    return <LoadingSkeleton preset="grid" label="Opening Photos…" />;
  // Native builds start signed out until native sign-in lands.
  if (session.status === "signed-out")
    return (
      <div className="pho-page">
        <AppHeading>Photos</AppHeading>
        <p role="status">Sign in to open your Photos</p>
      </div>
    );
  if (session.status === "error")
    return (
      <div className="pho-page">
        <AppHeading>Photos</AppHeading>
        <LibraryFailure failure={classifyError(session.error)} retry={() => location.reload()} />
      </div>
    );
  return (
    <PhotosProvider
      key={JSON.stringify([
        session.session.mode,
        session.session.webId,
        session.session.storageUrl,
      ])}
      session={session.session}
      keep={keep}
    >
      <ViewingProvider viewer={<LightboxScreen />}>
        <Chrome session={session.session}>{children}</Chrome>
      </ViewingProvider>
    </PhotosProvider>
  );
}
export function PhotosApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
