// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import type { StoredNote } from "../lib/model/store";
import { shareAddedPictures } from "../lib/sharing";
import { getPendingDrafts } from "./draft-registry";

/** Sharing under way, by note: access changes of one note follow each other. */
const sharing = new Map<string, Promise<void>>();
/** Resolves once the pictures added to this note have the access of the note itself. */
export const picturesShared = (url: string) => sharing.get(url) ?? Promise.resolve();

function share(note: StoredNote, image: string, session: PodSession) {
  const work = picturesShared(note.url).then(async () => {
    try {
      await shareAddedPictures(note, [image], session);
    } catch {
      if (session.active?.() === false) return;
      toast.error("The people who have this note can't see the new picture yet.", {
        action: { label: "Try again", onClick: () => share(note, image, session) },
      });
    }
  });
  sharing.set(note.url, work);
  void work.then(() => {
    if (sharing.get(note.url) === work) sharing.delete(note.url);
  });
}

/**
 * A picture the owner just added to a note: once the note is saved with it, the people who have
 * the note can see it too. It must be one uploaded here. An address that only stands in the
 * text could have been written by anyone who may edit the note, to be shown the owner's files.
 */
export function sharePictureOnceSaved(url: string, image: string, session: PodSession) {
  const stop = getPendingDrafts(session.webId).subscribe((changed, saved) => {
    if (changed !== url || !saved?.body.includes(image)) return;
    stop();
    share(saved, image, session);
  });
}
