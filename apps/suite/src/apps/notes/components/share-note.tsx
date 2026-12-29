// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo, useRef, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareDialog, type SharingAdapter, wacShareCapabilities } from "../../../shell/share";
import { noteImages } from "../lib/images";
import type { StoredNote } from "../lib/model/store";
import { isRecording } from "../lib/recordings";
import { noteHref } from "../lib/shared-note";
import { NoteSharingAdapter } from "../lib/sharing";
import { useNotesContext } from "../state/notes-context";
import { picturesShared, picturesToClose } from "../state/share-pictures";

export function ShareNote({
  note,
  session,
  onClose,
  adapter: supplied,
}: {
  note: StoredNote;
  session: PodSession;
  onClose: () => void;
  adapter?: SharingAdapter;
}) {
  const { url, body, revisions } = note;
  const { notes = [], allRead = true } = useNotesContext();
  const all = useRef<typeof notes | undefined>(notes);
  all.current = allRead ? notes : undefined;
  /** What the last look at the pictures said about who can't see them, once there was one. */
  const [looked, setLooked] = useState<{
    unseen: number | undefined;
    kept: NoteSharingAdapter["kept"];
  }>();
  const nameOf = useDisplayNames([looked?.kept?.webId], session);
  const adapter = useMemo(() => {
    const sharing = new NoteSharingAdapter(
      {
        url,
        body,
        // A picture that just left the note, if it couldn't be taken back from its people yet.
        revisions: [
          ...revisions,
          ...picturesToClose(session.webId, url).map((src) => ({ body: `<img src="${src}">` })),
        ],
      },
      session,
      supplied,
      () => {
        // A note missing here may give the same people a picture, so its access is left alone,
        // and the dialog says that it couldn't be changed.
        if (!all.current) throw new Error("Not every note could be read.");
        return all.current;
      },
    );
    const load = sharing.load.bind(sharing);
    sharing.load = async (...args) => {
      // A picture just added is being shared: what is shown and changed here comes after that.
      await picturesShared(url);
      const state = await load(...args);
      setLooked({ unseen: sharing.unseenBy(state), kept: sharing.kept });
      return state;
    };
    return sharing;
  }, [url, body, revisions, session, supplied]);
  const pictures = adapter.images.length;
  const shown = new Set(noteImages(body, session.storageUrl).map(({ src }) => src));
  const unshared = shown.size - pictures;
  const recordings = adapter.images.filter(isRecording).length;
  const noun = !recordings ? "picture" : recordings === pictures ? "recording" : "file";
  return (
    <ShareDialog
      open
      onOpenChange={onClose}
      url={note.url}
      name={note.title || "Untitled note"}
      kind="document"
      adapter={adapter}
      caps={wacShareCapabilities}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={new URL(noteHref(note.url), window.location.href).href}
      notice={
        <>
          {pictures > 0 && (
            <p>
              {pictures === 1 ? `The ${noun}` : `The ${pictures} ${noun}s`} in this note{" "}
              {pictures === 1 ? "is" : "are"} shared along with it, for viewing or listening only.
              Someone removed here can't open {pictures === 1 ? "it" : "them"} any more, unless
              another note shared with them shows the same {noun}.
            </p>
          )}
          {looked?.kept && (
            <p role="status">
              {looked.kept.webId ? nameOf(looked.kept.webId) : "Anyone with a link"} can still open
              a {noun} of this note, because{" "}
              {looked.kept.notes.map(({ title }) => `“${title || "Untitled note"}”`).join(", ")}{" "}
              {looked.kept.notes.length === 1 ? "shows" : "show"} it too. Take that access away
              there as well, or take the {noun} out of{" "}
              {looked.kept.notes.length === 1 ? "that note" : "those notes"}.
            </p>
          )}
          {!!looked?.unseen && (
            <p>
              {looked.unseen === 1 ? `1 ${noun}` : `${looked.unseen} ${noun}s`} can't be seen by
              everyone here yet. Choose Share {noun}s to change that.
            </p>
          )}
          {unshared > 0 && (
            <p>
              {unshared === 1 ? "1 picture belongs" : `${unshared} pictures belong`} to a document
              in Docs and {unshared === 1 ? "isn't" : "aren't"} shared with this note.
            </p>
          )}
          <p>
            A picture you add to this note later is shared with the same people, and with nobody
            else. While people have this note, any other picture put in it waits until you choose
            Share pictures here. One you take out stays open to them only while an earlier version,
            or another note they have, shows it. The same goes for recordings.
          </p>
          <p>
            Everyone with access sees the labels, reminder and earlier versions, including words
            deleted since. Pin and colour stay yours.
          </p>
          <p>People who can edit may tick and write while you do: both changes are kept.</p>
        </>
      }
      {...(pictures > 0 && looked && looked.unseen !== 0
        ? {
            additionalAction: {
              label: `Share ${noun}s`,
              run: () => adapter.shareImages(new AbortController().signal),
            },
          }
        : {})}
    />
  );
}
