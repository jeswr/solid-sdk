// AUTHORED-BY Claude Opus 5.6
"use client";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { Button, toast } from "@jeswr/suite-ui";
import { EditorContent, useEditor } from "@tiptap/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import { useConnectionState } from "@/shell/sync/connection-state";
import { ChecklistTools, NotesTaskItem } from "../editor/checklist";
import { notesExtensions } from "../editor/extensions";
import { syncBody } from "../editor/sync-body";
import { createNotesStore, type StoredNote } from "../lib/model/store";
import { rememberNote } from "../lib/opened-notes";
import { getPendingDrafts } from "../state/draft-registry";
import { useNoteDraft } from "../state/use-note-draft";
import { LinkPopover } from "./link-popover";
import { NoteToolbar } from "./note-toolbar";
import { ReminderChip } from "./reminder-picker";

/** How often an open shared note asks whether the other person changed it. */
const LOOK_EVERY = 8000;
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
}: {
  note: StoredNote;
  ownerRoot: string;
  session: PodSession;
  /** Reads the note's pictures. */
  images?: typeof fetch | undefined;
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
  const { draft, change, flush, resolve, status, viewOnly } = useNoteDraft(
    note,
    store,
    setNote,
    pending,
    // What is recovered from another tab becomes a note of one's own, never one in their pod.
    (input) => own.create(input),
  );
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
    editor?.setEditable(!viewOnly, false);
  }, [editor, viewOnly]);
  useEffect(() => {
    if (!editor || draft.body === typed.current) return;
    typed.current = draft.body;
    if (draft.body !== editor.getHTML()) syncBody(editor, draft.body);
  }, [draft.body, editor]);
  // Their pod sends this browser no news, so an open note looks for changes itself.
  useEffect(() => {
    let alive = true;
    const look = async () => {
      if (document.visibilityState === "hidden" || pending.get(note.url)) return;
      try {
        const latest = await store.read(note.url);
        if (alive && latest && latest.etag !== note.etag && !pending.get(note.url)) setNote(latest);
      } catch {
        // The next look, or the next save, says what is wrong.
      }
    };
    const timer = setInterval(() => void look(), LOOK_EVERY);
    const onReturn = () => void look();
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [store, pending, note.url, note.etag]);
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
  const saying = viewOnly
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
        Shared with you from {new URL(ownerRoot).host}
        {" · "}
        <span role="status">{saying}</span>
        {status === "failed" && (
          <Button variant="link" onClick={() => void flush().catch(() => {})}>
            Try again
          </Button>
        )}
      </p>
      <h1 className="sr-only">{draft.title || "Untitled note"}</h1>
      <textarea
        rows={1}
        className="notes-title-input"
        aria-label="Note title"
        placeholder="Title"
        value={draft.title}
        readOnly={!!viewOnly}
        onChange={(event) => change({ title: event.target.value.replace(/[\r\n]+/g, " ") })}
      />
      {status === "conflict" && !viewOnly && (
        <div role="alert" className="notes-conflict">
          <p>Someone else changed the same words</p>
          <Button variant="outline" onClick={() => void resolve(false)}>
            Load latest
          </Button>
          <Button onClick={() => void resolve(true)}>Keep mine</Button>
        </div>
      )}
      {editor && !viewOnly && (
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
