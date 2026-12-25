// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, IconButton, LoadingSkeleton } from "@jeswr/suite-ui";
import { Album, CheckCircle2, Download, FolderDown, Images, Lock, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import { AppHeading } from "@/shell/app-frame";
import type { SessionResourceGrant } from "@/shell/session/types";
import { AskForAccess } from "@/shell/share/ask-for-access";
import { plainFileHref } from "../../drive/lib/files/urls";
import { countItems, dateRange } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import {
  anonymousFetch,
  inDemo,
  opensAtOnce,
  readSharedPhotos,
  SharedLinkError,
  type SharedPhotos,
} from "../lib/data/shared-library";
import { documentOf, photosFolder } from "../lib/data/shared-link";
import { usePhotos } from "../state/photos-context";
import { DensityControl, useDensity } from "./collections";
import { downloadPhoto, fileName } from "./lightbox";
import { MediaSourceProvider } from "./media-source";
import { PhotoGrid } from "./photo-grid";
import { PhotoFacts } from "./photo-info";
import { useUploadChoice } from "./photos-app";
import { SelectionBar, useSelection } from "./selection";
import { Viewer } from "./viewer";

type Kind = "albums" | "items";
interface Read {
  result: SharedPhotos | SharedLinkError;
}
/**
 * Someone else's album or photo. It is read without the person's sign-in first; their account
 * is used only after they agree, and another server is asked only after they choose to open it.
 */
function useShared(url: string, kind: Kind) {
  const { session } = usePhotos();
  const [opened, setOpened] = useState(() => opensAtOnce(url, session));
  const [grant, setGrant] = useState<SessionResourceGrant>();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<Read>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt reads again
  useEffect(() => {
    if (!opened) return;
    let live = true;
    setRead(undefined);
    const own = inDemo(url, session) || grant !== undefined;
    readSharedPhotos(url, kind, own ? session.fetch : anonymousFetch, own).then(
      (result) => live && setRead({ result }),
      (error: unknown) => {
        // Access that didn't help is ended rather than kept.
        grant?.revoke();
        if (live)
          setRead({
            result: error instanceof SharedLinkError ? error : new SharedLinkError("unreachable"),
          });
      },
    );
    return () => {
      live = false;
    };
  }, [url, kind, opened, grant, session, attempt]);
  const ask = session.mode === "solid" ? session.grantResource : undefined;
  return {
    opened,
    open: () => setOpened(true),
    read: read?.result,
    retry: () => setAttempt((value) => value + 1),
    ...(ask
      ? {
          account: async () => {
            setGrant(await ask(photosFolder(url, kind) as string));
          },
        }
      : {}),
  };
}
const NOUN = { albums: "album", items: "photo" } as const;
function Waiting({
  url,
  kind,
  shared,
}: {
  url: string;
  kind: Kind;
  shared: ReturnType<typeof useShared>;
}) {
  const { session } = usePhotos();
  const { host } = new URL(url);
  const noun = NOUN[kind];
  const home = (
    <Button asChild>
      <Link href="/photos">Go to your photos</Link>
    </Button>
  );
  const { read } = shared;
  if (!shared.opened)
    return (
      <EmptyState
        icon={kind === "albums" ? <Album size={24} /> : <Images size={24} />}
        title={`Open this shared ${noun}?`}
        body={`It is kept at ${host}, which will see that someone opened it.`}
        primaryAction={<Button onClick={shared.open}>Open {noun}</Button>}
      />
    );
  if (!read) return <LoadingSkeleton preset="grid" label={`Opening shared ${noun}…`} />;
  const reason = read instanceof SharedLinkError ? read.reason : "missing";
  if (reason === "private" && shared.account)
    return (
      <div className="pho-shared-private">
        <EmptyState
          icon={<Lock size={24} />}
          title={`This ${noun} is shared with certain people`}
          body="If you're one of them, open it with your account."
        />
        <OpenWithAccount
          url={photosFolder(url, kind) as string}
          kind={noun}
          open={shared.account}
        />
      </div>
    );
  if (reason === "private" || reason === "denied")
    return (
      <EmptyState
        icon={<Lock size={24} />}
        title={`You can't open this ${noun}`}
        body="Ask the person who sent the link to share it with your account."
        primaryAction={
          <>
            {reason === "denied" && (
              <AskForAccess session={session} url={documentOf(url)} viewOnly />
            )}
            {home}
          </>
        }
      />
    );
  if (reason === "unreachable")
    return (
      <EmptyState
        icon={<Lock size={24} />}
        title={`Couldn't reach ${host}`}
        body="The server may be offline, or may not allow other sites to read from it."
        primaryAction={<Button onClick={shared.retry}>Try again</Button>}
      />
    );
  if (reason === "other")
    return (
      <EmptyState
        icon={<Images size={24} />}
        title={`This isn't ${kind === "albums" ? "an album" : "a photo"} from Photos`}
        body="The link leads to something that Photos can't open."
        primaryAction={
          <Button asChild>
            <Link href={plainFileHref(url)}>Open in Drive</Link>
          </Button>
        }
      />
    );
  return (
    <EmptyState
      icon={<Images size={24} />}
      title={`This ${noun} is no longer here`}
      body="It may have been deleted or moved."
      primaryAction={home}
    />
  );
}
/** Copies of someone's photos in the person's own library, through the usual upload. */
function useSaveCopies(source: SharedPhotos["source"] | undefined) {
  const { upload } = usePhotos();
  const { stripLocation } = useUploadChoice();
  const [saving, setSaving] = useState(false);
  /** Resolves with the photos that were not copied. */
  const save = async (photos: readonly LibraryPhoto[]): Promise<string[]> => {
    if (!source || saving) return photos.map(({ ref }) => ref);
    setSaving(true);
    const failed: string[] = [];
    for (const photo of photos)
      try {
        const response = await source.fetch(photo.contentUrl);
        const blob = await response.blob();
        if (!response.ok || !/^(?:image|video)\//.test(blob.type)) throw new Error("Unavailable");
        upload([new File([blob], fileName(photo), { type: blob.type })], stripLocation);
      } catch {
        failed.push(photo.ref);
      }
    setSaving(false);
    if (failed.length) {
      const { toast } = await import("@jeswr/suite-ui");
      toast.error(
        `${failed.length === 1 ? "1 photo" : `${failed.length} photos`} couldn't be copied.`,
      );
    }
    return failed;
  };
  return { save, saving };
}
export function SharedAlbumScreen({ url }: { url: string }) {
  const shared = useShared(url, "albums");
  const album = shared.read instanceof SharedLinkError ? undefined : shared.read;
  if (!album)
    return (
      <div className="pho-page">
        <Waiting url={url} kind="albums" shared={shared} />
      </div>
    );
  return (
    <MediaSourceProvider source={album.source}>
      <SharedAlbum url={url} album={album} />
    </MediaSourceProvider>
  );
}
function SharedAlbum({ url, album }: { url: string; album: SharedPhotos }) {
  const [density, setDensity] = useDensity();
  const { selecting, selected, setSelected, start, clear } = useSelection(url);
  const [open, setOpen] = useState<{ ref: string; play: boolean }>();
  const { save, saving } = useSaveCopies(album.source);
  const { photos } = album;
  const photo = photos.find(({ ref }) => ref === open?.ref);
  const grid = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    const last = open?.ref;
    setOpen(undefined);
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLElement>(`a[data-photo-ref="${CSS.escape(last ?? "")}"]`)
        ?.focus(),
    );
  }, [open]);
  const chosen = photos.filter(({ ref }) => selected.has(ref));
  const from = useMemo(() => `shared:${url}`, [url]);
  return (
    <div className="pho-page" data-selecting={selecting} ref={grid}>
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading>{album.title}</AppHeading>
          {album.description && <p className="pho-description">{album.description}</p>}
          <p className="pho-meta">
            {[countItems(photos), dateRange(photos), `Shared from ${new URL(url).host}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {photos.length > 0 && (
          <div className="pho-header-actions">
            <Button
              variant="outline"
              aria-label="Play slideshow"
              onClick={() => setOpen({ ref: (photos[0] as LibraryPhoto).ref, play: true })}
            >
              <Play size={18} />
              <span>Slideshow</span>
            </Button>
            <DensityControl density={density} onChange={setDensity} />
            <Button variant="outline" aria-label="Select photos" onClick={start}>
              <CheckCircle2 size={18} />
              <span>Select</span>
            </Button>
          </div>
        )}
      </header>
      {album.hidden > 0 && (
        <div className="pho-warning" role="status">
          {album.hidden === 1 ? "1 photo" : `${album.hidden} photos`} in this album couldn't be
          opened, or {album.hidden === 1 ? "isn't" : "aren't"} shared with you.
        </div>
      )}
      {selecting && (
        <SelectionBar
          count={chosen.length}
          onClear={clear}
          actions={[
            {
              id: "save",
              label: "Save to my photos",
              icon: <FolderDown size={18} />,
              disabled: saving,
              onSelect: () =>
                void save(chosen).then((failed) => {
                  if (failed.length) setSelected(new Set(failed));
                  else clear();
                }),
            },
          ]}
        />
      )}
      {photos.length ? (
        <PhotoGrid
          photos={photos}
          from={from}
          grouped={false}
          selecting={selecting}
          selected={selected}
          onSelection={setSelected}
          density={density}
          favourites={[]}
          onOpen={(ref) => setOpen({ ref, play: false })}
        />
      ) : (
        <EmptyState icon={<Album size={24} />} title="No photos to show" />
      )}
      {photo && (
        <SharedViewer
          photos={photos}
          photo={photo}
          source={album.source}
          play={open?.play ?? false}
          onNavigate={({ ref }) => setOpen({ ref, play: false })}
          onClose={close}
        />
      )}
    </div>
  );
}
function SharedViewer({
  photos,
  photo,
  source,
  play = false,
  onNavigate,
  onClose,
}: {
  photos: readonly LibraryPhoto[];
  photo: LibraryPhoto;
  source: SharedPhotos["source"];
  play?: boolean;
  onNavigate: (photo: LibraryPhoto) => void;
  onClose: () => void;
}) {
  const { save, saving } = useSaveCopies(source);
  return (
    <Viewer
      photos={photos}
      photo={photo}
      play={play}
      onNavigate={onNavigate}
      onClose={onClose}
      info={
        <>
          {photo.description && <p>{photo.description}</p>}
          <PhotoFacts photo={photo} />
        </>
      }
      actions={
        <>
          <IconButton
            label="Save to my photos"
            variant="ghost"
            disabled={saving}
            onClick={() => void save([photo])}
          >
            <FolderDown size={20} />
          </IconButton>
          <IconButton
            label="Download original"
            variant="ghost"
            onClick={() => void downloadPhoto(source, photo)}
          >
            <Download size={20} />
          </IconButton>
        </>
      }
    />
  );
}
export function SharedPhotoScreen({ url }: { url: string }) {
  const router = useRouter();
  const shared = useShared(url, "items");
  const found = shared.read instanceof SharedLinkError ? undefined : shared.read;
  const photo = found?.photos[0];
  if (!found || !photo)
    return (
      <div className="pho-page">
        <Waiting url={url} kind="items" shared={shared} />
      </div>
    );
  return (
    <MediaSourceProvider source={found.source}>
      <SharedViewer
        photos={found.photos}
        photo={photo}
        source={found.source}
        onNavigate={() => {}}
        onClose={() => router.replace("/photos")}
      />
    </MediaSourceProvider>
  );
}
