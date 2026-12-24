// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareDialog, type SharingAdapter, wacShareCapabilities } from "../../../shell/share";
import { noteImages } from "../lib/images";
import type { StoredNote } from "../lib/model/store";
import { noteHref } from "../lib/shared-note";
import { NoteSharingAdapter } from "../lib/sharing";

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
  const { url, body } = note;
  const adapter = useMemo(
    () => new NoteSharingAdapter({ url, body }, session, supplied),
    [url, body, session, supplied],
  );
  const pictures = adapter.images.length;
  const shown = new Set(noteImages(body, session.storageUrl).map(({ src }) => src));
  const unshared = shown.size - pictures;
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
              {pictures === 1 ? "The picture" : `The ${pictures} pictures`} in this note{" "}
              {pictures === 1 ? "is" : "are"} shared along with it, to look at only. If another note
              shows the same picture, removing someone here takes it from them there too.
            </p>
          )}
          {unshared > 0 && (
            <p>
              {unshared === 1 ? "1 picture belongs" : `${unshared} pictures belong`} to a document
              in Docs and {unshared === 1 ? "isn't" : "aren't"} shared with this note.
            </p>
          )}
          <p>
            A picture added after you share isn't shared by itself: open Share again and choose
            Share pictures.
          </p>
          <p>
            Everyone with access also sees the note's labels, its reminder and its earlier versions,
            with words that were deleted since. Pin and colour stay yours. People who can edit may
            tick items and write at the same time as you, and what both of you did is kept.
          </p>
        </>
      }
      {...(adapter.images.length
        ? {
            additionalAction: {
              label: "Share pictures",
              run: () => adapter.shareImages(new AbortController().signal),
            },
          }
        : {})}
    />
  );
}
