// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useOptionalUndo } from "@/shell/undo/provider";
import type { MusicPlaylist } from "../lib/data/playlists";
import type { SavedSmartPlaylist } from "../lib/smart/saved";
import { type Undo, useMusic } from "../state/music-context";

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

/** Deletes a playlist at once and offers to undo it. Its songs stay in the library. */
export function useDeletePlaylist() {
  const music = useMusic();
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
    playlist: (playlist: MusicPlaylist) => finish(playlist.name, music.remove(playlist)),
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
