// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useOptionalUndo } from "@/shell/undo/provider";
import type { MusicPlaylist } from "../lib/data/playlists";
import type { LibraryAlbum } from "../lib/library";
import { UnfinishedEndingError } from "../lib/shared/sharing";
import type { SavedSmartPlaylist } from "../lib/smart/saved";
import { songs } from "../lib/words";
import { type Undo, useMusic } from "../state/music-context";
import { type ShareTarget, useSharing } from "../state/sharing-context";
import type { TrashItem } from "../state/trash/item";
import { endingProblem } from "./sharing-status";

/**
 * Says what has been done, with a way to take it back: in the message, or with Ctrl+Z. The answer
 * withdraws the offer, when it has become too late.
 */
export function useOfferUndo() {
  const history = useOptionalUndo();
  return (label: string, undo: Undo): (() => void) => {
    if (history) {
      const id = history.push({ label, undo });
      return () => history.amend(id, undefined);
    }
    const id = toast(label, {
      action: { label: "Undo", onClick: () => void undo().catch(() => {}) },
    });
    return () => void toast.dismiss(id);
  };
}

/** Closes a list to everyone else, and says so if that is not certain. */
function useEndSharing() {
  const { keeper, share } = useSharing();
  /** Only confirmed closures can be named in a deletion or Undo message. */
  async function end(target: ShareTarget): Promise<ShareTarget | undefined> {
    try {
      await keeper.end(target.id, target.name);
      return target;
    } catch (error) {
      toast.error(endingProblem(error, target.name), {
        action: { label: "Try again", onClick: () => void end(target) },
      });
      return error instanceof UnfinishedEndingError && error.closed ? target : undefined;
    }
  }
  return {
    end,
    isShared: (id: string) => Boolean(keeper.folder(id)),
    /** Says what Undo doesn't bring back. */
    notShared: (target: ShareTarget) => {
      if (keeper.folder(target.id)) return;
      toast(`“${target.name}” is back, but it’s no longer shared`, {
        action: { label: "Share…", onClick: () => share(target) },
      });
    },
    /** It could not be deleted, but its sharing has ended before that was known. */
    onlyEnded: (target: ShareTarget) =>
      toast(`“${target.name}” was not deleted, but its sharing has ended`, {
        action: { label: "Share…", onClick: () => share(target) },
      }),
  };
}

/**
 * Deletes a playlist at once and offers to undo it. Its songs stay in the library. Others can't open
 * a shared one any more, and Undo doesn't change that, so it says so.
 */
export function useDeletePlaylist() {
  const music = useMusic();
  const sharing = useEndSharing();
  const router = useRouter();
  const offer = useOfferUndo();
  async function finish(name: string, deleting: Promise<Undo | undefined>) {
    // The page goes with the playlist. A failure has a message of its own.
    router.push("/music/playlists");
    const undo = await deleting;
    if (undo) offer(`Deleted “${name}”`, undo);
    return Boolean(undo);
  }
  return {
    async playlist(playlist: MusicPlaylist) {
      const { id, name } = playlist;
      const target: ShareTarget = { id, name, kind: "playlist" };
      const shared = sharing.isShared(id);
      // First, because it doesn't wait for anything that is still being saved.
      const ending = shared ? sharing.end(target) : undefined;
      const deleting = music.remove(playlist);
      const deleted = await finish(
        name,
        shared
          ? deleting.then(
              (undo) =>
                undo &&
                (async () => {
                  await undo();
                  if (await ending) sharing.notShared(target);
                }),
            )
          : deleting,
      );
      if ((await ending) && !deleted) sharing.onlyEnded(target);
    },
    smart(saved: SavedSmartPlaylist) {
      let copy: TrashItem | undefined;
      const deleting = music.saveSmart({ id: saved.id }, (item) => {
        copy = item;
      });
      return finish(
        saved.name,
        deleting.then((deleted) =>
          deleted && copy
            ? async () => {
                if (!copy || !(await music.restore(copy)))
                  throw new Error("The playlist was not restored");
              }
            : undefined,
        ),
      );
    },
  };
}

/**
 * Deletes songs at once and offers to undo it. An album that is left with no song goes too, and if
 * it was shared, others can't open it any more. The answer is whether they were deleted.
 */
export function useDeleteSongs() {
  const music = useMusic();
  const sharing = useEndSharing();
  const offer = useOfferUndo();
  return async (
    tracks: readonly { id: string; title: string }[],
    /** What is deleted, when the person already knows that its sharing ends. */
    what?: string,
  ): Promise<boolean> => {
    const going = new Set(tracks.map(({ id }) => id));
    const shared = (music.snapshot?.library.albums ?? []).flatMap((album): ShareTarget[] =>
      album.tracks.length > 0 &&
      album.tracks.every(({ id }) => going.has(id)) &&
      sharing.isShared(album.id)
        ? [{ id: album.id, name: album.title, kind: "album" }]
        : [],
    );
    // Asked for, it doesn't wait for anything that is still being saved. Otherwise it only follows
    // from the deletion: an album that stays, or gets a song on another device, stays shared.
    const asked = what ? shared.map(sharing.end) : [];
    const deleted = await music.removeTracks([...going]);
    if (deleted && !what)
      asked.push(...shared.filter(({ id }) => deleted.albums.includes(id)).map(sharing.end));
    const confirmed = Promise.all(asked).then((results) =>
      results.filter((target) => target !== undefined),
    );
    if (deleted) {
      const said = what ?? (tracks.length === 1 ? `“${tracks[0]?.title}”` : songs(tracks.length));
      // An album deletion was explicit. Only a song deletion needs to explain
      // that its album was also closed.
      const closed = what ? [] : await confirmed;
      const names = closed.map(({ name }) => `“${name}”`).join(", ");
      const ends = `${names} ${closed.length === 1 ? "is" : "are"} no longer shared`;
      const label = `Deleted ${said}${closed.length ? `. ${ends}` : ""}`;
      const withdraw = offer(label, async () => {
        await deleted.undo();
        (await confirmed).forEach(sharing.notShared);
      });
      deleted.offered(withdraw);
    } else (await confirmed).forEach(sharing.onlyEnded);
    await confirmed;
    return Boolean(deleted);
  };
}
/** Deletes an album with its songs, and what others could open of it. */
export function useDeleteAlbum() {
  const remove = useDeleteSongs();
  const router = useRouter();
  return async ({ title, tracks }: LibraryAlbum) => {
    router.push("/music/albums");
    await remove(tracks, `“${title}”`);
  };
}
