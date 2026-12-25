// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
} from "@jeswr/suite-ui";
import {
  Download,
  Heart,
  ImageOff,
  MoreHorizontal,
  Plus,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { decodeRef } from "@/lib/refs";
import { matchRouteParams } from "@/lib/route-params";
import { openedFrom, photoShown } from "../lib/browser/last-viewed";
import { changeMembers, coverAlbum } from "../lib/data/albums";
import { collectionPhotos, needsPlaces, safeFrom } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import { documentOf, isSharedLink } from "../lib/data/shared-link";

import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { useViewing } from "./address";
import { AlbumDialog } from "./album-dialogs";
import { downloadPhoto } from "./download";
import { LibraryState } from "./library-state";
import { PhotoEditor } from "./photo-editor";
import { photoHref } from "./photo-grid";
import { PhotoInfo } from "./photo-info";
import { SharePhotos } from "./share-photos";
import { SharedPhotoScreen } from "./shared-screens";
import { Viewer } from "./viewer";

const PATTERN = "/photos/p/[ref]";

function useClose() {
  const router = useRouter();
  return useCallback(
    (from: string) => {
      // Going back keeps the collection's place in the history; a link opened directly has none.
      if (openedFrom(from)) router.back();
      else router.replace(from, { scroll: false });
    },
    [router],
  );
}
export function LightboxScreen() {
  const state = usePhotos();
  const viewing = useViewing();
  const close = useClose();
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
  // A photo is deleted once the viewer has left it, so that it never shows as missing.
  const leaving = useRef<{ photo: LibraryPhoto; left: () => void }>(undefined);
  /** Deleted here just now: the page is on its way to what comes next. */
  const deleted = useRef<string>(undefined);
  const trash = useRef(state.moveToTrash);
  trash.current = state.moveToTrash;
  const removeLeft = useCallback(() => {
    leaving.current?.left();
    leaving.current = undefined;
  }, []);
  useEffect(() => {
    if (leaving.current && leaving.current.photo.ref !== ref) removeLeft();
  }, [ref, removeLeft]);
  useEffect(() => removeLeft, [removeLeft]);
  const remove = useCallback(
    (photo: LibraryPhoto) => {
      removeLeft();
      const { promise, resolve } = Promise.withResolvers<void>();
      leaving.current = { photo, left: resolve };
      // Known to the undo history at once, so that Ctrl+Z means this photo.
      void trash.current([photo], promise);
      deleted.current = photo.ref;
      // Never kept waiting for long by a page that is slow to open.
      setTimeout(removeLeft, 500);
    },
    [removeLeft],
  );
  const { places } = usePlaceNames(state.session, photos, needsPlaces(from));
  const collection = useMemo(
    () => collectionPhotos(photos, albums, favourites, from, places),
    [photos, albums, favourites, from, places],
  );
  /** The photo in the editor stays there, also when it is deleted elsewhere meanwhile. */
  const [editing, setEditing] = useState<LibraryPhoto>();
  const photo =
    photos.find((item) => item.ref === ref) ?? (editing?.ref === ref ? editing : undefined);
  if (deleted.current !== ref) deleted.current = undefined;
  if (photo)
    return (
      <OwnPhoto
        photo={photo}
        photos={collection}
        from={from}
        play={search.get("play") === "1"}
        onDelete={remove}
        onEditing={setEditing}
      />
    );
  if (ref && isSharedLink(ref, "items", state.session.storageUrl))
    return <SharedPhotoScreen key={documentOf(ref)} url={documentOf(ref)} />;
  if (viewing) {
    // The page below shows that the library is loading, or can't be read.
    const known = state.status === "ready" || state.status === "empty";
    if (!known || deleted.current) return null;
    return (
      <Dialog open onOpenChange={(open) => !open && close(from)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Photo not found</DialogTitle>
            <DialogDescription>It may be in the trash, or deleted.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => close(from)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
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
/** Once the editor's place in the history has gone, so that Back from the copy leaves the viewer. */
function afterLayer(run: () => void) {
  const until = Date.now() + 1_000;
  let timer: ReturnType<typeof setTimeout>;
  const look = () => {
    if (window.history.state?.suiteLayer && Date.now() < until) timer = setTimeout(look, 30);
    else run();
  };
  timer = setTimeout(look, 30);
  return () => clearTimeout(timer);
}
function OwnPhoto({
  photo,
  photos,
  from,
  play,
  onDelete,
  onEditing,
}: {
  photo: LibraryPhoto;
  photos: readonly LibraryPhoto[];
  from: string;
  play: boolean;
  /** Deletes the photo as soon as another one, or the page, is shown. */
  onDelete: (photo: LibraryPhoto) => void;
  onEditing: (photo: LibraryPhoto | undefined) => void;
}) {
  const state = usePhotos();
  const leave = useClose();
  /** A saved copy that is about to be shown, unless the person leaves first. */
  const showing = useRef<() => void>(undefined);
  useEffect(() => () => showing.current?.(), []);
  const [dialog, setDialog] = useState<"add" | "share" | "edit">();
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
  const close = useCallback(() => leave(from), [from, leave]);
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
                onDelete(photo);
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
                <DropdownMenuItem
                  onSelect={() => {
                    onEditing(photo);
                    setDialog("edit");
                  }}
                >
                  <SlidersHorizontal size={16} aria-hidden="true" /> Edit
                </DropdownMenuItem>
              )}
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
      {dialog === "edit" && (
        <PhotoEditor
          photo={photo}
          onClose={() => {
            onEditing(undefined);
            setDialog(undefined);
          }}
          onSaved={(copy) => {
            onEditing(undefined);
            setDialog(undefined);
            if (copy) showing.current = afterLayer(() => navigate(copy));
          }}
        />
      )}
      <SharePhotos
        target={dialog === "share" ? { kind: "photo", photo } : undefined}
        onClose={() => setDialog(undefined)}
      />
    </Viewer>
  );
}
