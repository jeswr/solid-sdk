// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import { withoutPictures } from "../lib/images";
import { accessDenied, NO_ACCESS } from "../lib/model/errors";
import { createNotesStore, type NoteChanges, type StoredNote } from "../lib/model/store";
import { NoteLinkError, noteHref, PrivateNoteError } from "../lib/shared-note";
import { fitNoteTitle } from "../lib/ui/capture";
import { getPendingDrafts } from "../state/draft-registry";

/** The store of the account's own notes, wherever an open note is from. */
export const ownNotes = (session: PodSession) =>
  createNotesStore({
    fetch: appFolderFetch(session, "notes"),
    podRoot: session.storageUrl,
    webId: session.webId,
  });

/** Makes a note of one's own of words that someone else's note doesn't take any more. */
export function useRescue(session: PodSession) {
  const router = useRouter();
  const [rescuing, setRescuing] = useState(false);
  const rescue = async (
    save: (create: (words: NoteChanges) => Promise<StoredNote>) => Promise<unknown>,
  ) => {
    let pictures = 0;
    let recordings = 0;
    let url: string | undefined;
    const keep = async (words: NoteChanges) => {
      const plain = withoutPictures(words.body ?? "");
      const saved = await ownNotes(session).create({
        ...words,
        ...fitNoteTitle(words.title ?? "", plain.html),
      });
      pictures += plain.pictures;
      recordings += plain.recordings ?? 0;
      url = saved.url;
      return saved;
    };
    setRescuing(true);
    try {
      await save(keep);
      if (session.active?.() === false) return;
      const href = url && noteHref(url);
      const open = () => {
        if (href && session.active?.() !== false) router.push(href);
      };
      toast.success(
        pictures || recordings
          ? `Saved in your notes, without the ${[pictures && "pictures", recordings && "recordings"].filter(Boolean).join(" and ")}. Those belong to the other note.`
          : "Saved in your notes",
        href ? { action: { label: "Open", onClick: open } } : {},
      );
    } catch (error) {
      if (session.active?.() === false) return;
      toast.error(
        accessDenied(error)
          ? `${NO_ACCESS} Your words are still here.`
          : "Couldn't save a note of your own. Your words are still here.",
      );
    } finally {
      setRescuing(false);
    }
  };
  return { rescuing, rescue };
}

/** The choice about words that can't go into their note any more. */
export function KeptWordsChoice({
  denied,
  busy,
  onSave,
  onDiscard,
}: {
  denied?: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  return (
    <div role="alert" className="notes-conflict">
      <p>
        {denied && `${NO_ACCESS} `}
        Your last changes can't be saved in this note. They are kept in this browser until you
        choose. Discarding your changes can't be undone.
      </p>
      <Button disabled={busy} onClick={onSave}>
        Save as my own note
      </Button>
      <Button variant="outline" disabled={busy} onClick={onDiscard}>
        Discard
      </Button>
    </div>
  );
}

/** Whether a failed read means that this account's words can't go into the note. */
export const closedTo = (error: Error) =>
  error instanceof PrivateNoteError
    ? error.reason === "denied"
    : error instanceof NoteLinkError ||
      [404, 410].includes((error as { status?: number }).status ?? 0);

/**
 * Words this account left for a note that is shown without its editor: only to look at, or not
 * at all. While the note may still open for writing (`closed` is false) they wait for that, unless
 * the note already refused them.
 */
export function KeptWords({
  session,
  url,
  closed,
}: {
  session: PodSession;
  url: string;
  closed: boolean;
}) {
  const pending = getPendingDrafts(session.webId);
  // Those of a tab that was closed as well.
  const read = useCallback(() => pending.outside((at) => at !== url)[0], [pending, url]);
  const [found, setFound] = useState(read);
  const { rescuing, rescue } = useRescue(session);
  useEffect(() => {
    const reload = () => setFound(read());
    reload();
    window.addEventListener("storage", reload);
    const stop = pending.subscribe(reload);
    return () => {
      window.removeEventListener("storage", reload);
      stop();
    };
  }, [pending, read]);
  if (!found || !(closed || found.status === "read-only")) return null;
  return (
    <KeptWordsChoice
      denied={!closed && found.status === "read-only"}
      busy={rescuing}
      onSave={() =>
        void rescue(async (create) => {
          // Different words from several tabs become a note each.
          await pending.recover(found.note, (input = {}) => create(input));
          const latest = pending.get(url)?.draft;
          if (!latest) return;
          await create({ title: latest.title, body: latest.body, labels: latest.labels });
          pending.discard(url);
        })
      }
      onDiscard={() => {
        pending.discardAll(url);
        setFound(read());
      }}
    />
  );
}
