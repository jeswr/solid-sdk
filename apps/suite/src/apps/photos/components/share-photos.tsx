// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingPerson } from "@jeswr/suite-ui";
import { Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { refusalMessage } from "@/lib/wac-view";
import { GroupRemovalContext } from "@/shell/groups/group-sharing";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { SAVE_WRITE_TIMEOUT_MS } from "@/shell/share/bounded";
import { ShareError } from "@/shell/share/types";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";
import { has, type Principal, sharedWith } from "../lib/data/access";
import { sharingAlbums, UnreadableAlbumError } from "../lib/data/access-jobs";
import type { StoredAlbum } from "../lib/data/albums";
import type { LibraryPhoto } from "../lib/data/library";
import { type AccessChange, PhotoSharingAdapter } from "../lib/data/photo-access";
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
    let live = true;
    setText(undefined);
    sharedWith(session, url).then(
      (who) => live && setText(sharedText(who)),
      (error) => live && setText(refusalMessage(error) ?? "Couldn't check who can open this"),
    );
    return () => {
      live = false;
    };
  }, [session, url, changing]);
  return text;
}
/** What was last read about each album, so that a list seen again shows it at once. */
const marks = new WeakMap<object, Map<string, string | undefined>>();

/** Says on an album in a list that others can open it. Read once the album is on the screen. */
export function SharedMark({ url }: { url: string }) {
  const { session } = usePhotos();
  const known = marks.get(session) ?? new Map<string, string | undefined>();
  marks.set(session, known);
  const [text, setText] = useState(known.get(url));
  const place = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const node = place.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    let live = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      observer.disconnect();
      sharedWith(session, url).then(
        (who) => {
          known.set(url, sharedText(who));
          if (live) setText(known.get(url));
        },
        // The album's own page says when this can't be read. A list never says "private".
        () => {},
      );
    });
    observer.observe(node);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [session, url, known]);
  return (
    <p ref={place} className="pho-shared">
      {text && (
        <>
          <Users size={14} aria-hidden="true" /> {text}
        </>
      )}
    </p>
  );
}
export function sharedText(who: readonly Principal[]): string | undefined {
  if (who.some(({ type }) => type === "public")) return "Anyone with the link";
  const groups = who.filter(({ type }) => type === "group").length;
  const people = who.length - groups;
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
/** A reason not to report that access was removed; the dialog shows it as it is. */
class NotRemovedError extends ShareError {
  constructor(message: string) {
    super("unsupported");
    this.message = message;
  }
}
/** How long the dialog waits for the photos' files before it says that they are still going. */
const FILES_WAIT_MS = 10_000;

const asPrincipal = (change: AccessChange): Principal =>
  change.type === "link" ? { type: "public" } : { type: "webid", id: change.webId };

/**
 * A photo in a shared album can't be closed by itself: the album would still show it. Refuses
 * before anything changes, and names the album.
 */
export async function refuseIfInSharedAlbum(
  context: Parameters<typeof sharingAlbums>[0],
  ref: string,
  who: Principal,
): Promise<void> {
  let through: string[];
  try {
    const albums = await sharingAlbums(context, (members) => members.includes(ref), [who]);
    through = albums.filter((album) => has(album.who, who)).map(({ name }) => `“${name}”`);
  } catch (error) {
    throw new NotRemovedError(
      error instanceof UnreadableAlbumError
        ? `Photos couldn't read the album “${error.album}”, which may show this photo to them, so nothing was changed. Try again.`
        : "Photos couldn't check which shared albums this is in, so nothing was changed. Try again.",
    );
  }
  if (!through.length) return;
  const names = new Intl.ListFormat(undefined).format(through);
  throw new NotRemovedError(
    who.type === "public"
      ? `Anyone with the link to ${names} can open this photo too. Stop sharing the album by link, or take the photo out of it.`
      : `They can still open this photo in ${names}, which is shared with them. Remove them from the album, or take the photo out of it.`,
  );
}
function Dialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const { session, io, access } = usePhotos();
  const { contacts, names } = useContacts(session);
  const album = target.kind === "album" ? target.album : undefined;
  const url = target.kind === "album" ? target.album.url : target.photo.url;
  const refs = useRef<readonly string[]>([]);
  refs.current = target.kind === "album" ? target.album.members : [target.photo.ref];
  const single = target.kind === "photo";
  const adapter = useMemo(
    () =>
      new PhotoSharingAdapter(
        url,
        new VerifiedWacSharingAdapter(session),
        names,
        async (change, write) => {
          const who = asPrincipal(change);
          if (change.view) {
            const opening = access.prepare({
              op: "open",
              target: url,
              refs: refs.current,
              who: [who],
            });
            await write().finally(() => void opening.run());
            return;
          }
          if (single) await refuseIfInSharedAlbum({ session, io }, refs.current[0] as string, who);
          const closing = access.prepare({
            op: "close",
            target: url,
            refs: refs.current,
            who: [who],
          });
          // Also after a failure: the write may have gone through although its answer was lost.
          await write().catch((error: unknown) => {
            void closing.run();
            throw error;
          });
          const result = await Promise.race([
            closing.run(),
            new Promise<"going">((resolve) => setTimeout(resolve, FILES_WAIT_MS, "going")),
          ]);
          if (result === "going")
            throw new NotRemovedError(
              "The album is closed to them, and its photos are still being closed. You can close this window: Photos tells you if something fails.",
            );
          if (!result || result.failed)
            throw new NotRemovedError(
              `They can't open ${single ? "this photo's details" : "the album"} any more, but ${
                single ? "the photo itself" : "some of its photos"
              } may still be open to them. Use “Try again” in the message on the page.`,
            );
        },
      ),
    [session, url, single, io, access, names],
  );
  const count = album
    ? new Set(album.members).size - album.members.filter((ref) => !ref.startsWith(io.root)).length
    : 1;
  const elsewhere = album ? album.members.length - count : 0;
  // The dialog removes a group by itself. The group may see the photos until that has settled, and
  // a removal may have gone through although its answer was lost, so the photos are checked then;
  // groups that still have the album keep them.
  const removing = useCallback(
    (id: string) => {
      const closing = access.prepare({
        op: "close",
        target: url,
        refs: refs.current,
        who: [{ type: "group", id }],
      });
      const sent = Date.now();
      // Given up on for lack of an answer, the removal may still go through after this.
      return () => void closing.run({ late: Date.now() - sent >= SAVE_WRITE_TIMEOUT_MS });
    },
    [access, url],
  );
  return (
    <GroupRemovalContext value={removing}>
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
          void access.add({ op: "open", target: url, refs: refs.current, groups: true });
        }}
        notice={
          <ul className="pho-share-notice">
            {album ? (
              <>
                <li>
                  People can view and download{" "}
                  {count === 1 ? "the photo" : `the ${count} photos and videos`} in this album, at
                  full size and with any location they hold. Photos that you add later are shared
                  too.
                </li>
                {elsewhere > 0 && (
                  <li>
                    {elsewhere === 1 ? "1 imported photo is" : `${elsewhere} imported photos are`}{" "}
                    not kept in your library, and can't be shared from here.
                  </li>
                )}
                <li>
                  Take a photo out of the album, or delete it, to close it to them. They may have
                  kept a copy.
                </li>
              </>
            ) : (
              <li>
                People can view and download this{" "}
                {target.kind === "photo" && target.photo.kind === "video" ? "video" : "photo"} at
                full size, with any location it holds.
              </li>
            )}
            <li>
              Send people the link: they aren't told. It opens in Solid Suite. Groups get a message.
            </li>
          </ul>
        }
      />
    </GroupRemovalContext>
  );
}
