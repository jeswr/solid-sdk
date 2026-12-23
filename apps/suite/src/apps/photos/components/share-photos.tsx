// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import {
  ShareDialog,
  type SharingState,
  WacSharingAdapter,
  wacShareCapabilities,
} from "@/shell/share";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";
import type { StoredAlbum } from "../lib/data/albums";
import type { LibraryPhoto } from "../lib/data/library";
import { type AccessChange, PhotoSharingAdapter, photoFiles } from "../lib/data/photo-access";
import { usePhotos } from "../state/photos-context";

export type ShareTarget =
  | { readonly kind: "album"; readonly album: StoredAlbum }
  | { readonly kind: "photo"; readonly photo: LibraryPhoto };

/** The people in the person's address book who can be shared with. */
function useContacts(session: PodSession) {
  const found = useMemo(
    () =>
      import("../lib/data/contacts")
        .then(({ sharingContacts }) => sharingContacts(session))
        // A person can still be added by their address.
        .catch((): SharingPerson[] => []),
    [session],
  );
  const [contacts, setContacts] = useState<SharingPerson[]>();
  useEffect(() => {
    let live = true;
    void found.then((people) => live && setContacts(people));
    return () => {
      live = false;
    };
  }, [found]);
  /** Names from the address book, unless reading it holds up the dialog. */
  const names = useMemo(
    () => async (): Promise<ReadonlyMap<string, string>> => {
      const people = await Promise.race([
        found,
        new Promise<SharingPerson[]>((resolve) => setTimeout(resolve, 1500, [])),
      ]);
      return new Map([
        ...people.flatMap(({ webId, displayName }) =>
          displayName ? [[webId, displayName] as const] : [],
        ),
        [session.webId, session.displayName] as const,
      ]);
    },
    [found, session],
  );
  return { contacts, names };
}
/** "Shared with 2 people", from the album's own access rules. */
export function useSharedCount(url: string, changing: boolean): string | undefined {
  const { session } = usePhotos();
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (changing) return;
    const controller = new AbortController();
    setText(undefined);
    new WacSharingAdapter(session).load(url, controller.signal).then(
      (state) => !controller.signal.aborted && setText(sharedText(state)),
      () => {
        /* An album without its own access rules is private. */
      },
    );
    return () => controller.abort();
  }, [session, url, changing]);
  return text;
}
export function sharedText(state: SharingState): string | undefined {
  if (state.general.mode === "link") return "Anyone with the link";
  const people = state.people.filter(({ role }) => role !== "owner").length;
  const groups = state.groups?.length ?? 0;
  const parts = [
    people && `${people} ${people === 1 ? "person" : "people"}`,
    groups && `${groups} group${groups === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return parts.length ? `Shared with ${parts.join(" and ")}` : undefined;
}

export function SharePhotos({
  target,
  onClose,
}: {
  target: ShareTarget | undefined;
  onClose: () => void;
}) {
  return target ? <Dialog target={target} onClose={onClose} /> : null;
}
function Dialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const state = usePhotos();
  const { session, io, changePhotoAccess, changeGroupAccess } = state;
  const { contacts, names } = useContacts(session);
  const album = target.kind === "album" ? target.album : undefined;
  const url = target.kind === "album" ? target.album.url : target.photo.url;
  const latest = useRef({ photos: state.photos, albums: state.albums });
  latest.current = { photos: state.photos, albums: state.albums };
  /** The files behind what is shared, as they are now. */
  const filesOf = useMemo(
    () => () => {
      const { photos, albums } = latest.current;
      const members = new Set(albums.find((item) => item.url === url)?.members);
      return photos
        .filter((photo) => members.has(photo.ref) || photo.url === url)
        .flatMap((photo) => photoFiles(io.root, photo.url, photo));
    },
    [io, url],
  );
  const adapter = useMemo(() => {
    const access = new VerifiedWacSharingAdapter(session);
    return new PhotoSharingAdapter(url, access, names, (change) => {
      void (async () => {
        const files = filesOf();
        const keep = change.view
          ? new Set<string>()
          : await stillShared(session, url, change, latest.current, io.root);
        // The photo's own document was changed by the dialog.
        await changePhotoAccess(
          files.filter((file) => file !== url && !keep.has(file)),
          [change],
        );
      })();
    });
  }, [session, url, filesOf, changePhotoAccess, io, names]);
  const count = album
    ? new Set(album.members).size - album.members.filter((ref) => !ref.startsWith(io.root)).length
    : 1;
  const elsewhere = album ? album.members.length - count : 0;
  /** The groups with access when the dialog opened or last saved, to see which one was removed. */
  const groups = useRef<Promise<ReadonlySet<string>>>(undefined);
  useEffect(() => {
    groups.current ??= groupsOf(session, url);
  }, [session, url]);
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={url}
      name={target.kind === "album" ? target.album.name : target.photo.name}
      kind={album ? "folder" : "file"}
      adapter={adapter}
      caps={wacShareCapabilities}
      roles={["viewer"]}
      selfWebId={session.webId}
      suiteHref={
        new URL(
          album ? `/photos/a/${encodeRef(url)}` : `/photos/p/${encodeRef(`${url}#it`)}`,
          window.location.href,
        ).href
      }
      {...(contacts ? { contacts } : {})}
      groupSession={session}
      onSaved={({ change }) => {
        if (change !== "group") return;
        const files = filesOf().filter((file) => file !== url);
        const before = groups.current;
        const after = groupsOf(session, url);
        groups.current = after;
        void (async () => {
          const held = await after;
          const removed = new Map<string, Set<string>>();
          for (const id of (await before) ?? [])
            if (!held.has(id))
              removed.set(
                id,
                await stillShared(session, url, { type: "group", id }, latest.current, io.root),
              );
          await changeGroupAccess(url, files, removed);
        })();
      }}
      notice={
        <ul className="pho-share-notice">
          {album ? (
            <>
              <li>
                People can view and download{" "}
                {count === 1 ? "the photo" : `the ${count} photos and videos`} in this album, at
                full size and with any location they hold. Photos that you add later are shared too.
              </li>
              {elsewhere > 0 && (
                <li>
                  {elsewhere === 1 ? "1 imported photo is" : `${elsewhere} imported photos are`} not
                  kept in your library, and can't be shared from here.
                </li>
              )}
              <li>
                Removing a photo from the album doesn't stop people who have it from opening it.
              </li>
            </>
          ) : (
            <li>
              People can view and download this{" "}
              {target.kind === "photo" && target.photo.kind === "video" ? "video" : "photo"} at full
              size, with any location it holds.
            </li>
          )}
          <li>
            Send people the link: they aren't told. It opens in Solid Suite. Groups get a message.
          </li>
        </ul>
      }
    />
  );
}
async function groupsOf(session: PodSession, url: string): Promise<ReadonlySet<string>> {
  try {
    const state = await new WacSharingAdapter(session).load(url, new AbortController().signal);
    return new Set(state.groups);
  } catch {
    return new Set();
  }
}
/** Files that the same person can still open through another album. */
async function stillShared(
  session: PodSession,
  url: string,
  change: AccessChange | { type: "group"; id: string },
  { photos, albums }: { photos: readonly LibraryPhoto[]; albums: readonly StoredAlbum[] },
  root: string,
): Promise<Set<string>> {
  const removed = new Set(albums.find((album) => album.url === url)?.members);
  const keep = new Set<string>();
  for (const album of albums) {
    if (album.url === url || !album.members.some((ref) => removed.has(ref))) continue;
    try {
      const state = await new WacSharingAdapter(session).load(
        album.url,
        new AbortController().signal,
      );
      const shared =
        change.type === "link"
          ? state.general.mode === "link"
          : change.type === "group"
            ? state.groups?.includes(change.id)
            : state.people.some(({ webId }) => webId === change.webId);
      if (!shared) continue;
    } catch {
      continue; // An album without its own access rules is not shared.
    }
    const members = new Set(album.members);
    for (const photo of photos)
      if (members.has(photo.ref))
        for (const file of photoFiles(root, photo.url, photo)) keep.add(file);
  }
  return keep;
}
