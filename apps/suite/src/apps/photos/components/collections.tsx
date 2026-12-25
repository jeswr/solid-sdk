// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from "@jeswr/suite-ui";
import {
  Album,
  CheckCheck,
  CheckCircle2,
  Download,
  Grid3x3,
  Heart,
  HeartOff,
  Images,
  LayoutGrid,
  ListMinus,
  MoreHorizontal,
  Play,
  Plus,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { decodeRef, encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { refusalMessage } from "@/lib/wac-view";
import { AppHeading } from "@/shell/app-frame";
import { photoOpened } from "../lib/browser/last-viewed";
import { sharedFromHere } from "../lib/data/access";
import { changeMembers, type StoredAlbum } from "../lib/data/albums";
import { collectionPhotos, countItems, dateRange } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import { isSharedLink } from "../lib/data/shared-link";
import { useOfferUndo } from "../state/offer-undo";
import { usePhotos } from "../state/photos-context";
import { openOver, usePageAddress } from "./address";
import { AlbumDetailsDialog, AlbumDialog, ConfirmDialog, PickPhotosDialog } from "./album-dialogs";
import { downloadPhotos } from "./download";
import { LibraryState } from "./library-state";
import { OnThisDay } from "./on-this-day";
import { type Density, PhotoGrid, photoHref } from "./photo-grid";
import { useRequestUpload } from "./photos-app";
import { type SelectionAction, SelectionBar, useSelection } from "./selection";
import { SharePhotos, type ShareTarget, sharedText, useSharedCount } from "./share-photos";
import { SharedAlbumScreen } from "./shared-screens";

const DENSITY = "photos-density";
/** How large photos are drawn, remembered on this device. */
export function useDensity() {
  const [density, setDensity] = useState<Density>("comfortable");
  useEffect(() => {
    try {
      if (localStorage.getItem(DENSITY) === "compact") setDensity("compact");
    } catch {
      /* Storage may be disabled. */
    }
  }, []);
  return [
    density,
    (value: Density) => {
      setDensity(value);
      try {
        localStorage.setItem(DENSITY, value);
      } catch {
        /* Storage may be disabled. */
      }
    },
  ] as const;
}
export function DensityControl({
  density,
  onChange,
}: {
  density: Density;
  onChange: (density: Density) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={density}
      aria-label="Photo size"
      onValueChange={(value) => {
        if (value) onChange(value as Density);
      }}
    >
      <ToggleGroupItem value="comfortable" aria-label="Large photos" title="Large photos">
        <LayoutGrid size={18} aria-hidden="true" />
      </ToggleGroupItem>
      <ToggleGroupItem value="compact" aria-label="Small photos" title="Small photos">
        <Grid3x3 size={18} aria-hidden="true" />
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/**
 * A page of photos to browse, choose from and act on. `head` replaces the title row, which makes
 * way for the actions while photos are chosen.
 */
export function PhotoCollection({
  photos,
  from,
  title,
  meta,
  actions,
  before,
  empty,
  grouped = true,
  album,
}: {
  photos: LibraryPhoto[];
  from: string;
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  before?: ReactNode;
  empty: ReactNode;
  grouped?: boolean;
  album?: StoredAlbum | undefined;
}) {
  const state = usePhotos();
  const [density, setDensity] = useDensity();
  const { selecting, selected, setSelected, start, clear } = useSelection(from);
  const [adding, setAdding] = useState(false);
  const [sharing, setSharing] = useState<ShareTarget>();
  /** Several photos are shared as an album, which is made first. */
  const [sharingNew, setSharingNew] = useState(false);
  const [sharedAlbum, setSharedAlbum] = useState<string>();
  const made = state.albums.find(({ url }) => url === sharedAlbum);
  const chosen = photos.filter((photo) => selected.has(photo.ref));
  const refs = chosen.map(({ ref }) => ref);
  const marked = new Set(state.favourites);
  const unmark = chosen.length > 0 && refs.every((ref) => marked.has(ref));
  const only = chosen.length === 1 ? chosen[0] : undefined;
  /** The photo that takes the focus once the actions have gone. */
  const [landing, setLanding] = useState<{ ref: string | undefined }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(photos);
  shown.current = photos;
  const first = photos.findIndex((photo) => selected.has(photo.ref));
  const around = [
    ...photos.slice(Math.max(0, first)),
    ...photos.slice(0, Math.max(0, first)).reverse(),
  ];
  const finish = (ok: boolean) => {
    if (!ok) return;
    const left = new Set(shown.current.map(({ ref }) => ref));
    setLanding({ ref: around.find(({ ref }) => left.has(ref))?.ref });
    clear();
  };
  useEffect(() => {
    if (landing && !landing.ref) heading.current?.focus();
  }, [landing]);
  const bulk: SelectionAction[] = [
    {
      id: "share",
      label: "Share",
      icon: <Share2 size={18} />,
      // Imported photos are not kept in the library, and can't be opened to anyone.
      disabled: chosen.some((photo) => photo.readOnly),
      onSelect: () => {
        if (only) setSharing({ kind: "photo", photo: only });
        else setSharingNew(true);
      },
    },
    {
      id: "album",
      label: "Add to album",
      icon: <Plus size={18} />,
      onSelect: () => setAdding(true),
    },
    {
      id: "favourite",
      label: unmark ? "Remove favourite" : "Favourite",
      icon: unmark ? <HeartOff size={18} /> : <Heart size={18} />,
      onSelect: () => {
        void state.favourite(refs, !unmark).then(finish);
      },
    },
    ...(album
      ? [
          {
            id: "remove",
            extra: true,
            label: "Remove from album",
            icon: <ListMinus size={18} />,
            onSelect: () => {
              void state
                .editAlbum(
                  album.url,
                  (value) => changeMembers(value, refs, false),
                  "Removed from album",
                )
                .then(finish);
            },
          },
        ]
      : []),
    {
      id: "download",
      extra: true,
      label: "Download",
      icon: <Download size={18} />,
      onSelect: () => void downloadPhotos(state.session, chosen),
    },
    {
      id: "all",
      extra: true,
      label: "Select all",
      icon: <CheckCheck size={18} />,
      disabled: chosen.length === photos.length,
      onSelect: () => setSelected(new Set(photos.map(({ ref }) => ref))),
    },
    {
      id: "trash",
      label: "Delete",
      icon: <Trash2 size={18} />,
      disabled: chosen.some((photo) => photo.readOnly),
      onSelect: () => {
        void state.moveToTrash(chosen).then(finish);
      },
    },
  ];
  return (
    <div className="pho-page" data-selecting={selecting}>
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading ref={heading} tabIndex={-1}>
            {title}
          </AppHeading>
          {meta}
        </div>
        <div className="pho-header-actions">
          {actions}
          {photos.length > 0 && !album && (
            <>
              <DensityControl density={density} onChange={setDensity} />
              <Button
                variant="outline"
                aria-label="Select photos"
                className="pho-select-photos"
                onClick={start}
              >
                <CheckCircle2 size={18} />
                <span>Select</span>
              </Button>
            </>
          )}
        </div>
      </header>
      {selecting && <SelectionBar count={chosen.length} actions={bulk} onClear={clear} />}
      <LibraryState parts={from === "/photos"}>
        {before}
        {photos.length ? (
          <PhotoGrid
            photos={photos}
            from={from}
            grouped={grouped}
            selecting={selecting}
            selected={selected}
            onSelection={setSelected}
            album={album}
            density={density}
            landing={landing}
          />
        ) : (
          empty
        )}
      </LibraryState>
      <AlbumDialog open={adding} refs={refs} onClose={() => setAdding(false)} onDone={clear} />
      <AlbumDialog
        open={sharingNew}
        refs={refs}
        createOnly
        sharing={dateRange(chosen) ?? "Shared photos"}
        onClose={() => setSharingNew(false)}
        onDone={(url) => {
          setSharedAlbum(url);
          clear();
        }}
      />
      <SharePhotos
        target={made ? { kind: "album", album: made } : sharing}
        onClose={() => {
          setSharing(undefined);
          setSharedAlbum(undefined);
        }}
      />
    </div>
  );
}

export function CollectionScreen({
  kind = "timeline",
}: {
  kind?: "timeline" | "favourites" | "album";
}) {
  const { pathname } = usePageAddress();
  if (kind === "album") return <AlbumRoute pathname={pathname} />;
  return kind === "favourites" ? <Favourites /> : <Timeline />;
}
function Timeline() {
  const state = usePhotos();
  const requestUpload = useRequestUpload();
  return (
    <PhotoCollection
      photos={state.photos}
      from="/photos"
      title="Photos"
      before={<OnThisDay photos={state.photos} />}
      empty={
        <EmptyState
          icon={<Images size={24} />}
          title="No photos yet"
          body="Upload photos and videos, or drop them anywhere on this page."
          primaryAction={<Button onClick={requestUpload}>Upload photos and videos</Button>}
        />
      }
    />
  );
}
function Favourites() {
  const state = usePhotos();
  const from = "/photos/favourites";
  return (
    <PhotoCollection
      photos={collectionPhotos(state.photos, state.albums, state.favourites, from)}
      from={from}
      title="Favourites"
      empty={
        <EmptyState
          icon={<Heart size={24} />}
          title="No favourites yet"
          body="Select the heart on a photo or video to keep it here."
          primaryAction={
            <Button asChild>
              <Link href="/photos">Go to Photos</Link>
            </Button>
          }
        />
      }
    />
  );
}
function AlbumRoute({ pathname }: { pathname: string }) {
  const state = usePhotos();
  let url: string | undefined;
  try {
    url = decodeRef(pathname.split("/").at(-1) ?? "");
  } catch {
    /* An invalid address shows the same page as a missing album. */
  }
  const album = state.albums.find((item) => item.url === url);
  if (album) return <AlbumPage album={album} from={pathname} />;
  if (url && isSharedLink(url, "albums", state.session.storageUrl))
    return <SharedAlbumScreen key={url} url={url} />;
  return (
    <div className="pho-page">
      <LibraryState>
        <EmptyState
          icon={<Album size={24} />}
          title="Album not found"
          body="It may have been deleted."
          primaryAction={
            <Button asChild>
              <Link href="/photos/albums">Go to Albums</Link>
            </Button>
          }
        />
      </LibraryState>
    </div>
  );
}
function AlbumPage({ album, from }: { album: StoredAlbum; from: string }) {
  const state = usePhotos();
  const router = useRouter();
  const offerUndo = useOfferUndo();
  const optionsButton = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"details" | "delete" | "pick" | "share">();
  const close = () => setDialog(undefined);
  const photos = collectionPhotos(
    state.photos,
    state.albums,
    state.favourites,
    `/photos/a/${encodeRef(album.url)}`,
  );
  const range = dateRange(photos);
  const shared = useSharedCount(album.url, dialog === "share");
  const first = photos[0];
  /** Who loses access when a shared album goes, which can't be undone; a private one just goes. */
  const [losing, setLosing] = useState<string>();
  async function remove(undo: boolean) {
    const ok = await state.removeAlbum(album);
    if (ok) {
      const label = `Deleted “${album.name}”`;
      if (undo) offerUndo(label, () => state.restoreAlbum(album));
      else toast(label, { duration: 10_000 });
      router.push("/photos/albums");
    }
    return ok;
  }
  async function askOrDelete() {
    try {
      const text = sharedText(await sharedFromHere(state.session, album.url));
      setLosing(text);
      if (text) setDialog("delete");
      else await remove(true);
    } catch (error) {
      toast.error(
        `Couldn't check who this album is shared with, so it wasn't deleted. ${refusalMessage(error) ?? "Try again."}`,
      );
    }
  }
  return (
    <>
      <PhotoCollection
        photos={photos}
        from={from}
        grouped={false}
        album={album}
        title={album.name}
        meta={
          <>
            {album.description && <p className="pho-description">{album.description}</p>}
            <p className="pho-meta">
              {[countItems(photos), range].filter(Boolean).join(" · ")}
              {shared && ` · ${shared}`}
            </p>
          </>
        }
        actions={
          <>
            <Button onClick={() => setDialog("share")} aria-label="Share album">
              <Share2 size={18} />
              <span>Share</span>
            </Button>
            <Button variant="outline" onClick={() => setDialog("pick")} aria-label="Add photos">
              <Plus size={18} />
              <span>Add photos</span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton ref={optionsButton} label="Album options" variant="outline">
                  <MoreHorizontal size={20} />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {first && (
                  <DropdownMenuItem
                    onSelect={() => {
                      photoOpened(from, first.ref, 0);
                      openOver(`${photoHref(first.ref, from)}&play=1`);
                    }}
                  >
                    <Play size={16} aria-hidden="true" /> Slideshow
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setDialog("details")}>
                  Edit name and description
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void askOrDelete()}>
                  Delete album
                </DropdownMenuItem>
                {photos.length > 1 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="max-w-64 whitespace-normal text-xs font-normal">
                      To change the order, drag a photo. With the keyboard, move to a photo and
                      press Alt with the up or down arrow.
                    </DropdownMenuLabel>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        empty={
          <EmptyState
            icon={<Album size={24} />}
            title="This album is empty"
            primaryAction={<Button onClick={() => setDialog("pick")}>Add photos</Button>}
          />
        }
      />
      {dialog === "details" && <AlbumDetailsDialog album={album} onClose={close} />}
      <PickPhotosDialog album={album} open={dialog === "pick"} onClose={close} />
      <SharePhotos
        target={dialog === "share" ? { kind: "album", album } : undefined}
        onClose={close}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onClose={close}
        title={`Delete “${album.name}”?`}
        description={`${losing}. They lose the album and its photos, unless a photo is also in another album you share with them. Your photos stay in your library.`}
        action="Delete album"
        returnTo={optionsButton}
        onConfirm={() => remove(false)}
      />
    </>
  );
}
