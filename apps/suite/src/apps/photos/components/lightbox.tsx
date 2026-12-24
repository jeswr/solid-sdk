// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  Download,
  Heart,
  ImageOff,
  MoreHorizontal,
  Plus,
  RotateCw,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { decodeRef } from "@/lib/refs";
import { matchRouteParams } from "@/lib/route-params";
import { openedFrom, photoShown } from "../lib/browser/last-viewed";
import { changeMembers, coverAlbum } from "../lib/data/albums";
import { collectionPhotos, needsPlaces, safeFrom } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import { documentOf, isSharedLink } from "../lib/data/shared-link";

import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { AlbumDialog } from "./album-dialogs";
import { LibraryState } from "./library-state";
import { photoHref } from "./photo-grid";
import { PhotoInfo } from "./photo-info";
import { SharePhotos } from "./share-photos";
import { SharedPhotoScreen } from "./shared-screens";
import { Viewer } from "./viewer";

const PATTERN = "/photos/p/[ref]";

/** Save a photo's original file, under its own name. */
export async function downloadPhoto(
  source: { fetch: typeof fetch; storageUrl: string },
  photo: LibraryPhoto,
) {
  try {
    const response = await createPodScopedFetch(source.storageUrl, { fetch: source.fetch })(
      photo.contentUrl,
    );
    if (!response.ok) throw new Error("Download failed");
    const url = downloadBlobUrl(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName(photo);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Download started");
  } catch {
    toast.error("Couldn't download this. Please try again.");
  }
}
/** A photo's name with the extension of its file, which a renamed or sample photo may lack. */
export function fileName({ name, contentUrl }: Pick<LibraryPhoto, "name" | "contentUrl">) {
  const extension = /\.[a-z0-9]{2,5}$/i.exec(new URL(contentUrl).pathname)?.[0] ?? "";
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}${extension}`;
}

export function LightboxScreen() {
  const state = usePhotos();
  const pathname = usePathname() ?? "";
  const search = useSearchParams();
  const from = safeFrom(search.get("from"));
  const { photos, albums, favourites } = state;
  // The page stays while the address moves between photos, so nothing is loaded again.
  const ref = useMemo(() => {
    try {
      const params = matchRouteParams(PATTERN, pathname);
      return params ? decodeRef(params.ref as string) : undefined;
    } catch {
      return undefined; // An invalid address shows the same page as a missing photo.
    }
  }, [pathname]);
  const { places } = usePlaceNames(state.session, photos, needsPlaces(from));
  const collection = useMemo(
    () => collectionPhotos(photos, albums, favourites, from, places),
    [photos, albums, favourites, from, places],
  );
  const photo = photos.find((item) => item.ref === ref);
  if (photo)
    return (
      <OwnPhoto photo={photo} photos={collection} from={from} play={search.get("play") === "1"} />
    );
  if (ref && isSharedLink(ref, "items", state.session.storageUrl))
    return <SharedPhotoScreen key={documentOf(ref)} url={documentOf(ref)} />;
  return (
    <div className="pho-page">
      <LibraryState>
        <EmptyState
          icon={<ImageOff size={24} />}
          title="Photo not found"
          body="It may be in the trash, or deleted."
          primaryAction={
            <Button asChild>
              <Link href={from}>Go to Photos</Link>
            </Button>
          }
        />
      </LibraryState>
    </div>
  );
}
function OwnPhoto({
  photo,
  photos,
  from,
  play,
}: {
  photo: LibraryPhoto;
  photos: readonly LibraryPhoto[];
  from: string;
  play: boolean;
}) {
  const state = usePhotos();
  const router = useRouter();
  const [dialog, setDialog] = useState<"add" | "share">();
  const favourite = state.favourites.includes(photo.ref);
  const album = from.startsWith("/photos/a/")
    ? state.albums.find(({ url }) => {
        try {
          return url === decodeRef(from.slice("/photos/a/".length));
        } catch {
          return false;
        }
      })
    : undefined;
  const navigate = useCallback(
    (target: LibraryPhoto) => {
      photoShown(target.ref);
      window.history.replaceState(null, "", photoHref(target.ref, from));
    },
    [from],
  );
  const close = useCallback(() => {
    // Going back keeps the collection's place in the history; a link opened directly has none.
    if (openedFrom(from)) router.back();
    else router.replace(from, { scroll: false });
  }, [from, router]);
  const download = () => void downloadPhoto(state.session, photo);
  return (
    <Viewer
      photos={photos}
      photo={photo}
      onNavigate={navigate}
      onClose={close}
      play={play}
      busy={dialog !== undefined}
      info={<PhotoInfo key={photo.ref} photo={photo} />}
      actions={
        <>
          <IconButton
            label={favourite ? "Remove favourite" : "Favourite"}
            variant="ghost"
            aria-pressed={favourite}
            onClick={() => {
              void state.favourite([photo.ref], !favourite);
            }}
          >
            <Heart size={20} fill={favourite ? "currentColor" : "none"} />
          </IconButton>
          {!photo.readOnly && (
            <IconButton label="Share" variant="ghost" onClick={() => setDialog("share")}>
              <Share2 size={20} />
            </IconButton>
          )}
          {!photo.readOnly && (
            <IconButton
              label="Delete"
              variant="ghost"
              onClick={() => {
                const at = photos.findIndex(({ ref }) => ref === photo.ref);
                const beside = photos[at + 1] ?? photos[at - 1];
                void state.moveToTrash([photo]);
                if (beside) navigate(beside);
                else close();
              }}
            >
              <Trash2 size={20} />
            </IconButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More actions" variant="ghost">
                <MoreHorizontal size={20} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="pho-viewer-menu dark">
              <DropdownMenuItem onSelect={() => setDialog("add")}>
                <Plus size={16} aria-hidden="true" /> Add to album
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={download}>
                <Download size={16} aria-hidden="true" /> Download original
              </DropdownMenuItem>
              {!photo.readOnly && photo.kind !== "video" && (
                <DropdownMenuItem onSelect={() => void state.rotate(photo)}>
                  <RotateCw size={16} aria-hidden="true" /> Rotate
                </DropdownMenuItem>
              )}
              {album && (
                <>
                  <DropdownMenuItem
                    onSelect={() =>
                      void state.editAlbum(
                        album.url,
                        (value) => coverAlbum(value, photo.ref),
                        "Album cover updated",
                      )
                    }
                  >
                    Set as album cover
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      void state.editAlbum(
                        album.url,
                        (value) => changeMembers(value, [photo.ref], false),
                        "Photo removed from album",
                      )
                    }
                  >
                    Remove from album
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      <AlbumDialog
        open={dialog === "add"}
        refs={[photo.ref]}
        onClose={() => setDialog(undefined)}
      />
      <SharePhotos
        target={dialog === "share" ? { kind: "photo", photo } : undefined}
        onClose={() => setDialog(undefined)}
      />
    </Viewer>
  );
}
