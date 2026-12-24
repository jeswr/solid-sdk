// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useOptionalUndo } from "@/shell/undo/provider";
import type { MusicPlaylist } from "../lib/data/playlists";
import type { SavedSmartPlaylist } from "../lib/smart/saved";
import { type Undo, useMusic } from "../state/music-context";
import { useSharing } from "../state/sharing-context";
import { problemOf } from "./sharing-status";

type Named = Pick<MusicPlaylist, "id" | "name">;
/** Says what has been done, with a way to take it back: in the message, or with Ctrl+Z. */
export function useOfferUndo() {
  const history = useOptionalUndo();
  return (label: string, undo: Undo) => {
    if (history) history.push({ label, undo });
    else
      toast(label, {
        action: { label: "Undo", onClick: () => void undo().catch(() => {}) },
      });
  };
}

/**
 * Deletes a playlist at once and offers to undo it. Its songs stay in the library. Others can't open
 * a shared one any more, and Undo doesn't change that, so it says so.
 */
export function useDeletePlaylist() {
  const music = useMusic();
  const { keeper, share } = useSharing();
  const router = useRouter();
  const offer = useOfferUndo();
  async function endSharing({ id, name }: Named) {
    try {
      await keeper.end(id);
    } catch (error) {
      toast.error(`People may still be able to open “${name}”. ${problemOf(error)}`, {
        action: { label: "Try again", onClick: () => void endSharing({ id, name }) },
      });
    }
  }
  const sharedNoMore =
    ({ id, name }: Named, undo: Undo) =>
    async () => {
      await undo();
      toast(`“${name}” is back, but it’s no longer shared`, {
        action: { label: "Share…", onClick: () => share({ id, name, kind: "playlist" }) },
      });
    };
  async function finish(name: string, deleting: Promise<Undo | undefined>) {
    // The page goes with the playlist. A failure has a message of its own.
    router.push("/music/playlists");
    const undo = await deleting;
    if (undo) offer(`Deleted “${name}”`, undo);
    return Boolean(undo);
  }
  return {
    async playlist(playlist: MusicPlaylist) {
      const shared = Boolean(keeper.folder(playlist.id));
      const deleting = music.remove(playlist);
      const deleted = await finish(
        playlist.name,
        shared ? deleting.then((undo) => undo && sharedNoMore(playlist, undo)) : deleting,
      );
      if (deleted && shared) await endSharing(playlist);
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
