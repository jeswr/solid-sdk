// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useOptionalUndo } from "@/shell/undo/provider";
import type { MusicTrack } from "../lib/data/library";
import type { MusicPlaylist } from "../lib/data/playlists";
import type { LibraryAlbum } from "../lib/library";
import type { SavedSmartPlaylist } from "../lib/smart/saved";
import { songs } from "../lib/words";
import { type Undo, useMusic } from "../state/music-context";
import { type ShareTarget, useSharing } from "../state/sharing-context";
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
  async function end(target: ShareTarget): Promise<void> {
    try {
      await keeper.end(target.id, target.name);
    } catch (error) {
      toast.error(endingProblem(error, target.name), {
        action: { label: "Try again", onClick: () => void end(target) },
      });
    }
  }
  return {
    end,
    isShared: (id: string) => Boolean(keeper.folder(id)),
    /** Says what Undo doesn't bring back. */
    notShared: (target: ShareTarget) =>
      toast(`“${target.name}” is back, but it’s no longer shared`, {
        action: { label: "Share…", onClick: () => share(target) },
      }),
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
                  sharing.notShared(target);
                }),
            )
          : deleting,
      );
      if (shared && !deleted) sharing.onlyEnded(target);
      await ending;
    },
    smart: (saved: SavedSmartPlaylist) =>
      finish(
        saved.name,
        music.saveSmart({ id: saved.id }).then((deleted) =>
          deleted
            ? async () => {
                if (!(await music.saveSmart(saved)))
                  throw new Error("The playlist was not restored");
              }
            : undefined,
        ),
      ),
  };
}

/** Deletes songs at once and offers to undo it. The answer is whether they were deleted. */
export function useDeleteSongs() {
  const music = useMusic();
  const offer = useOfferUndo();
  return async (
    tracks: readonly { id: string; title: string }[],
    what = tracks.length === 1 ? `“${tracks[0]?.title}”` : songs(tracks.length),
    undone = () => {},
  ): Promise<boolean> => {
    const deleted = await music.removeTracks(tracks.map(({ id }) => id));
    if (!deleted) return false;
    const withdraw = offer(`Deleted ${what}`, async () => {
      await deleted.undo();
      undone();
    });
    deleted.offered(withdraw);
    return true;
  };
}
/** Deletes an album with its songs, and what others could open of it. */
export function useDeleteAlbum() {
  const remove = useDeleteSongs();
  const sharing = useEndSharing();
  const router = useRouter();
  return async ({ id, title, tracks }: LibraryAlbum) => {
    const target: ShareTarget = { id, name: title, kind: "album" };
    const shared = sharing.isShared(id);
    const ending = shared ? sharing.end(target) : undefined;
    router.push("/music/albums");
    const undone = shared ? () => void sharing.notShared(target) : undefined;
    const deleted = await remove(tracks as readonly MusicTrack[], `“${title}”`, undone);
    if (shared && !deleted) sharing.onlyEnded(target);
    await ending;
  };
}
