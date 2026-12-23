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
} from "@jeswr/suite-ui";
import {
  Album,
  CheckCircle2,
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
import { type ReactNode, useEffect, useState } from "react";
import { decodeRef, encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { changeMembers, type StoredAlbum } from "../lib/data/albums";
import { collectionPhotos, countItems, dateRange } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import { isSharedLink } from "../lib/data/shared-link";
import { usePhotos } from "../state/photos-context";
import { AlbumDetailsDialog, AlbumDialog, ConfirmDialog, PickPhotosDialog } from "./album-dialogs";
import { LibraryState } from "./library-state";
import { OnThisDay } from "./on-this-day";
import { type Density, PhotoGrid, photoHref } from "./photo-grid";
import { useRequestUpload } from "./photos-app";
import { type SelectionAction, SelectionBar, useSelection } from "./selection";
import { SharePhotos, type ShareTarget, useSharedCount } from "./share-photos";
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
  const chosen = photos.filter((photo) => selected.has(photo.ref));
  const refs = chosen.map(({ ref }) => ref);
  const marked = new Set(state.favourites);
  const unmark = chosen.length > 0 && refs.every((ref) => marked.has(ref));
  const only = chosen.length === 1 ? chosen[0] : undefined;
  const bulk: SelectionAction[] = [
    ...(only && !only.readOnly
      ? [
          {
            id: "share",
            label: "Share",
            icon: <Share2 size={18} />,
            onSelect: () => setSharing({ kind: "photo" as const, photo: only }),
          },
        ]
      : []),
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
        void state.favourite(refs, !unmark).then((ok) => ok && clear());
      },
    },
    ...(album
      ? [
          {
            id: "remove",
            label: "Remove from album",
            icon: <ListMinus size={18} />,
            onSelect: () => {
              void state
                .editAlbum(
                  album.url,
                  (value) => changeMembers(value, refs, false),
                  "Removed from album",
                )
                .then((ok) => ok && clear());
            },
          },
        ]
      : []),
    {
      id: "trash",
      label: "Move to trash",
      icon: <Trash2 size={18} />,
      disabled: chosen.some((photo) => photo.readOnly),
      onSelect: () => {
        void state.moveToTrash(chosen).then((ok) => ok && clear());
      },
    },
  ];
  return (
    <div className="pho-page" data-selecting={selecting}>
      <header className="pho-page-header">
        <div className="pho-header-text">
          <h1>{title}</h1>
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
      <LibraryState>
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
          />
        ) : (
          empty
        )}
      </LibraryState>
      <AlbumDialog open={adding} refs={refs} onClose={() => setAdding(false)} onDone={clear} />
      <SharePhotos target={sharing} onClose={() => setSharing(undefined)} />
    </div>
  );
}

export function CollectionScreen({
  kind = "timeline",
}: {
  kind?: "timeline" | "favourites" | "album";
}) {
  const pathname = useRoutePathname();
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
    return <SharedAlbumScreen url={url} />;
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
                <IconButton label="Album options" variant="outline">
                  <MoreHorizontal size={20} />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {first && (
                  <DropdownMenuItem
                    onSelect={() => router.push(`${photoHref(first.ref, from)}&play=1`)}
                  >
                    <Play size={16} aria-hidden="true" /> Slideshow
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setDialog("details")}>
                  Edit name and description
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("delete")}>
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
        description="Your photos stay in your library."
        action="Delete album"
        onConfirm={async () => {
          const ok = await state.removeAlbum(album);
          if (ok) router.push("/photos/albums");
          return ok;
        }}
      />
    </>
  );
}
