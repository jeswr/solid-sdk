// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Album, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { StoredAlbum } from "../lib/data/albums";
import { albumPhotos, countItems, dateRange, recentAlbums } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import { usePhotos } from "../state/photos-context";
import { AlbumDialog } from "./album-dialogs";
import { LibraryFailure } from "./library-state";
import { PhotoImage } from "./photo-image";
import { SharedMark } from "./share-photos";
import { VideoBadge } from "./video-badge";

/** The picture for an album: the chosen cover, or its first photo that is still there. */
export function AlbumCover({ album, photos }: { album: StoredAlbum; photos: LibraryPhoto[] }) {
  const cover = photos.find(({ ref }) => ref === album.coverUrl) ?? photos[0];
  return (
    <div className="pho-album-cover" aria-hidden="true">
      {cover ? (
        <>
          <PhotoImage
            url={cover.thumbnailUrl ?? (cover.kind === "video" ? undefined : cover.contentUrl)}
            name=""
          />
          <VideoBadge photo={cover} />
        </>
      ) : (
        <Album size={32} />
      )}
    </div>
  );
}
export function AlbumsScreen() {
  const state = usePhotos();
  const router = useRouter();
  const [create, setCreate] = useState(false);
  const albums = useMemo(
    () =>
      recentAlbums(state.albums, state.photos).map((album) => ({
        album,
        photos: albumPhotos(album, state.photos),
      })),
    [state.albums, state.photos],
  );
  const failed = state.albumFailures.length;
  const failure = `${failed === 1 ? "1 album" : `${failed} albums`} couldn't be read.`;
  const retry = () => {
    void state.refresh();
  };
  return (
    <div className="pho-page">
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading>Albums</AppHeading>
        </div>
        <Button onClick={() => setCreate(true)}>
          <Plus size={18} />
          New album
        </Button>
      </header>
      {failed > 0 && albums.length > 0 && (
        <div className="pho-warning" role="status">
          {failure}{" "}
          <Button variant="ghost" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {state.status === "loading" ? (
        <LoadingSkeleton preset="grid" label="Loading albums…" />
      ) : state.status === "error" || (failed > 0 && !albums.length) ? (
        <LibraryFailure
          failure={
            state.status === "error" ? state.failure : classifyError(state.albumFailures[0]?.error)
          }
          retry={retry}
        >
          {failed > 0 && <p>{failure}</p>}
        </LibraryFailure>
      ) : !albums.length ? (
        <EmptyState
          icon={<Album size={24} />}
          title="No albums yet"
          body="Put photos of a trip or a person together, and share them."
          primaryAction={<Button onClick={() => setCreate(true)}>New album</Button>}
        />
      ) : (
        <ul className="pho-albums">
          {albums.map(({ album, photos }) => {
            const range = dateRange(photos);
            return (
              <li key={album.url}>
                <Link href={`/photos/a/${encodeRef(album.url)}`} className="pho-album-card">
                  <AlbumCover album={album} photos={photos} />
                  <h2>{album.name}</h2>
                  <p>{countItems(photos)}</p>
                  {range && <p>{range}</p>}
                  <SharedMark url={album.url} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <AlbumDialog
        open={create}
        refs={[]}
        createOnly
        onClose={() => setCreate(false)}
        onDone={(url) => {
          if (url) router.push(`/photos/a/${encodeRef(url)}`);
        }}
      />
    </div>
  );
}
