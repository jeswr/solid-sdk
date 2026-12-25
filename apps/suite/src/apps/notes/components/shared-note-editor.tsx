// AUTHORED-BY Claude Opus 5.6
"use client";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { Button, toast } from "@jeswr/suite-ui";
import { EditorContent, useEditor } from "@tiptap/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/pod-session";
import { useConnectionState } from "@/shell/sync/connection-state";
import { ChecklistTools, NotesTaskItem } from "../editor/checklist";
import { notesExtensions } from "../editor/extensions";
import { syncBody } from "../editor/sync-body";
import { withoutPictures } from "../lib/images";
import { noticesFetch } from "../lib/live-note";
import { createNotesStore, type StoredNote } from "../lib/model/store";
import { rememberNote } from "../lib/opened-notes";
import { noteHref } from "../lib/shared-note";
import { getPendingDrafts } from "../state/draft-registry";
import { lookAtNote, type NoteGone, useLiveNote } from "../state/use-live-note";
import { useNoteDraft } from "../state/use-note-draft";
import { LinkPopover } from "./link-popover";
import { NoteNews } from "./note-news";
import { NoteToolbar } from "./note-toolbar";
import { ReminderChip } from "./reminder-picker";

/** The first wait before a save that failed is tried again; each next one is twice as long. */
const RETRY_AFTER = 4000;

/**
 * Another person's note, opened with this account, which its owner lets change it. The text is
 * saved to their pod through the same drafts as one's own notes, so what both people do is kept.
 */
export function SharedNoteEditor({
  note: opened,
  ownerRoot,
  session,
  images,
  onGone,
}: {
  note: StoredNote;
  ownerRoot: string;
  session: PodSession;
  /** Reads the note's pictures. */
  images?: typeof fetch | undefined;
  /** The note can't be read any more, and no words of this person's wait for it. */
  onGone?: (why: NoteGone) => void;
}) {
  const [note, setNote] = useState(opened);
  const store = useMemo(
    () =>
      createNotesStore({
        fetch: refuseRedirects(session.fetch),
        podRoot: ownerRoot,
        webId: session.webId,
      }),
    [session, ownerRoot],
  );
  const own = useMemo(
    () =>
      createNotesStore({
        fetch: appFolderFetch(session, "notes"),
        podRoot: session.storageUrl,
        webId: session.webId,
      }),
    [session],
  );
  const pending = getPendingDrafts(session.webId);
  const { draft, change, flush, resolve, status, viewOnly, arrival } = useNoteDraft(
    note,
    store,
    setNote,
    pending,
    // What is recovered from another tab becomes a note of one's own, never one in their pod.
    (input) => own.create(input),
    true,
  );
  const [gone, setGone] = useState<NoteGone>();
  const unsent = status !== "saved";
  useEffect(() => {
    if (gone && !unsent) onGone?.(gone);
  }, [gone, unsent, onGone]);
  /** The words are somewhere else, or given up: what is left shows their note as it is. */
  const letGo = () => {
    pending.discard(note.url);
    if (viewOnly) setNote((current) => ({ ...current, readOnly: true }));
  };
  const [rescuing, setRescuing] = useState(false);
  /** Words that can't go into their note any more become a note of one's own. */
  const rescue = async () => {
    setRescuing(true);
    try {
      const { html, pictures } = withoutPictures(draft.body);
      const saved = await own.create({ title: draft.title, body: html, labels: draft.labels });
      letGo();
      toast.success(
        pictures
          ? "Saved in your notes, without the pictures. Those belong to the other note."
          : "Saved in your notes",
        { action: { label: "Open", onClick: () => router.push(noteHref(saved.url)) } },
      );
    } catch {
      toast.error("Couldn't save a note of your own. Your words are still here.");
    } finally {
      setRescuing(false);
    }
  };
  const router = useRouter();
  const connection = useConnectionState();
  const [announcement, announce] = useState("");
  const [linking, setLinking] = useState(false);
  const showTicked = useRef(false);
  const handler = useRef(change);
  handler.current = change;
  const typed = useRef<string>(undefined);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      ...notesExtensions(
        images ?? ("publicFetch" in session ? session.publicFetch : session.fetch),
        ownerRoot,
      ).map((extension) =>
        extension.name === "taskItem" ? NotesTaskItem.configure(extension.options) : extension,
      ),
      ChecklistTools.configure({
        shown: () => showTicked.current,
        onShow: (shown) => {
          showTicked.current = shown;
        },
        announce,
      }),
    ],
    content: draft.body,
    editable: !viewOnly,
    editorProps: {
      handlePaste: (_view, event) => {
        if (!event.clipboardData?.files.length) return false;
        toast.error("Pictures can't be added to someone else's note.");
        return true;
      },
      attributes: {
        "aria-label": "Note body",
        role: "textbox",
        "aria-multiline": "true",
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor, transaction }) => {
      // An empty line the editor added under a closing list by itself is nobody's change.
      if (!transaction.docChanged) return;
      const shown = typed.current;
      typed.current = editor.getHTML();
      handler.current({ body: typed.current }, shown);
    },
  });
  useEffect(() => {
    editor?.setEditable(!viewOnly && !gone, false);
  }, [editor, viewOnly, gone]);
  useEffect(() => {
    if (!editor || draft.body === typed.current) return;
    typed.current = draft.body;
    if (draft.body !== editor.getHTML()) syncBody(editor, draft.body);
  }, [draft.body, editor]);
  const http = useMemo(() => refuseRedirects(session.fetch), [session]);
  useLiveNote({
    url: note.url,
    enabled: true,
    notices: noticesFetch(note.url, session.storageUrl, session.fetch),
    look: (signal) =>
      lookAtNote({ note, http, store, pending, flush, found: setNote, gone: setGone, signal }),
  });
  const tries = useRef(0);
  useEffect(() => {
    if (status === "saved") tries.current = 0;
    if (status !== "failed" || connection !== "online") return;
    const timer = setTimeout(
      () => {
        tries.current++;
        void flush().catch(() => {});
      },
      Math.min(60_000, RETRY_AFTER * 2 ** tries.current),
    );
    return () => clearTimeout(timer);
  }, [status, connection, flush]);
  useEffect(() => rememberNote(session.webId, note.url, note.title), [session, note]);
  const people = useDisplayNames([note.creator], session);
  const stuck = unsent && (!!viewOnly || gone !== undefined);
  const saying = gone
    ? gone === "denied"
      ? "You can no longer open this note."
      : "Its owner moved or deleted this note."
    : viewOnly
      ? "View only. You can no longer change this note."
      : status === "saved"
        ? "Saved for everyone with access"
        : status === "saving"
          ? "Saving…"
          : status === "conflict"
            ? "Changes need review"
            : "Not saved yet. Your changes are kept on this device.";
  return (
    <article className="notes-shared-view">
      <p className="notes-shared-place">
        Shared with you {note.creator && `by ${people(note.creator)} `}from{" "}
        {new URL(ownerRoot).host}
        {" · "}
        <span role="status">{saying}</span>
        {status === "failed" && !gone && (
          <Button variant="link" onClick={() => void flush().catch(() => {})}>
            Try again
          </Button>
        )}
      </p>
      <NoteNews arrival={arrival} session={session} />
      <h1 className="sr-only">{draft.title || "Untitled note"}</h1>
      <textarea
        rows={1}
        className="notes-title-input"
        aria-label="Note title"
        placeholder="Title"
        value={draft.title}
        readOnly={!!viewOnly || !!gone}
        onChange={(event) => change({ title: event.target.value.replace(/[\r\n]+/g, " ") })}
      />
      {stuck && (
        <div role="alert" className="notes-conflict">
          <p>
            Your last changes can't be saved in this note. They are kept in this browser until you
            choose.
          </p>
          <Button disabled={rescuing} onClick={() => void rescue()}>
            Save as my own note
          </Button>
          <Button variant="outline" disabled={rescuing} onClick={letGo}>
            Discard
          </Button>
        </div>
      )}
      {status === "conflict" && !stuck && (
        <div role="alert" className="notes-conflict">
          <p>
            Someone else changed the same words as you. Keep mine keeps your words there and all
            their other changes. Load latest drops what you haven't saved.
          </p>
          <Button variant="outline" onClick={() => void resolve(false)}>
            Load latest
          </Button>
          <Button onClick={() => void resolve(true)}>Keep mine</Button>
        </div>
      )}
      {editor && !viewOnly && !gone && (
        <>
          <NoteToolbar editor={editor} announce={announce} onLink={() => setLinking(true)} />
          <LinkPopover editor={editor} open={linking} onOpenChange={setLinking} />
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <div className="notes-editor">
        {editor ? <EditorContent editor={editor} /> : <p>Opening note…</p>}
        <div className="notes-dialog-meta">
          <ReminderChip value={note.reminder} repeat={note.repeat} />
        </div>
      </div>
      <p>
        <Link href="/notes/shared">All notes shared with you</Link>
      </p>
    </article>
  );
}
