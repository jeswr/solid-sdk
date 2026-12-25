// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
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
  ErrorState,
  LoadingSkeleton,
  Toaster,
  UploadDock,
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
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { takeHandedOver } from "../lib/browser/handed-over";
import { REMOVE_LOCATION_HELP } from "../lib/model/location-copy";
import { PhotosProvider, usePhotos } from "../state/photos-context";
import { AlbumDialog } from "./album-dialogs";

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
function Chrome({ children }: { children: ReactNode }) {
  const photos = usePhotos();
  const pathname = useRoutePathname();
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const [strip, setStrip] = useState(true);
  const uploadNow = useRef(photos.upload);
  useEffect(() => {
    let remove = true;
    try {
      remove = localStorage.getItem("photos-remove-location") !== "false";
    } catch {
      /* Storage may be disabled. */
    }
    setStrip(remove);
    const files = takeHandedOver();
    if (files.length) uploadNow.current(files, remove);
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
              <Plus size={24} aria-hidden="true" />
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
  const uploaded = photos.uploads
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
        }}
        actions={uploadMenu("pho-upload-mobile", true)}
      >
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
              ? "Saving…"
              : photos.announcement}
        </div>
        {photos.uploads.length > 0 && (
          <div className="pho-dock">
            <UploadDock
              inline
              items={photos.uploads}
              canPause={false}
              onPause={() => {}}
              onResume={() => {}}
              onCancel={photos.cancelUpload}
              onRetry={photos.retryUpload}
            />
            {photos.uploads.every((item) =>
              ["done", "skipped", "failed"].includes(item.status),
            ) && (
              <div className="pho-dock-actions">
                {uploaded.length > 0 && (
                  <Button onClick={() => setFiling(uploaded)}>
                    <Plus size={18} aria-hidden="true" />
                    Add to album
                  </Button>
                )}
                <Button variant="outline" onClick={photos.dismissUploads}>
                  Dismiss
                </Button>
              </div>
            )}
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
function SessionGate({ children }: { children: ReactNode }) {
  const session = usePodSessionState();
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
        <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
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
    >
      <Chrome>{children}</Chrome>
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
