// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from "@jeswr/suite-ui";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, isMacOS, useEditor } from "@tiptap/react";
import {
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Pin,
  PinOff,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FindBar } from "@/apps/docs/components/find-bar";
import { ImageUpload } from "@/apps/docs/components/image-upload";
import { FindDecorations } from "@/apps/docs/editor/find-plugin";
import { imageTransfer, type RichImageTransfer } from "@/apps/docs/editor/image-transfer";
import { validateImage } from "@/apps/docs/lib/editor/logic";
import { ChipEditorTools, suiteChipExtension } from "@/components/chip-editor";
import { linkPastedItems } from "@/components/paste-item";
import { SaveTemplateDialog } from "@/components/templates/save-template-dialog";
import { dateLocale, formatDay } from "@/lib/dates";
import { strongVersion } from "@/lib/session/edit-scope";
import { useConnectionState } from "@/shell/sync/connection-state";
import { ChecklistTools, NotesTaskItem, showCaret } from "../editor/checklist";
import { noteViewExtensions } from "../editor/recordings";
import { syncBody } from "../editor/sync-body";
import { noteRecordings, notesMediaContainer, withoutRecordings } from "../lib/images";
import { movedNote, notesLinkingTo } from "../lib/links";
import { noteVersion, noticesFetch } from "../lib/live-note";
import {
  accessDenied,
  moveReview,
  NO_ACCESS,
  NoteMoveBlockedError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
} from "../lib/model/errors";
import type { NoteRevision } from "../lib/model/note";
import type { StoredNote } from "../lib/model/store";
import { noteText } from "../lib/model/text";
import { queueErrorMessage } from "../lib/offline/change-queue";
import { reminderInput } from "../lib/reminders/dates";
import { noteHref } from "../lib/shared-note";
import { captureTitle, fitNoteTitle, NOTE_TITLE_LIMIT } from "../lib/ui/capture";
import { checklistItems } from "../lib/ui/checklist";
import { downloadFile } from "../lib/ui/download";
import { getPendingDrafts } from "../state/draft-registry";
import { useFoundWord } from "../state/found-word";
import { useNotesContext } from "../state/notes-context";
import { offerReminderPermission } from "../state/reminders";
import { sharePictureOnceSaved } from "../state/share-pictures";
import { type NoteMove, useMoveWithUndo } from "../state/undo-move";
import { goneFrom, lookAtNote, useLiveNote } from "../state/use-live-note";
import { useNoteDraft } from "../state/use-note-draft";
import { ChecklistActions } from "./checklist-actions";
import { ColourPicker, ConfirmDialog, LabelChips, LabelPicker, LongTitleChoice } from "./controls";
import { useNoteDrawing } from "./drawing";
import { LinkPopover } from "./link-popover";
import { NoteDocsActions } from "./note-docs-actions";
import { NoteItemSuggestions } from "./note-item-suggestions";
import { NoteNews, NotePeople } from "./note-news";
import { NoteRecorder, type RecordingControl, useCanRecord } from "./note-recorder";
import { NoteToolbar } from "./note-toolbar";
import { NotesAvailability } from "./notes-states";
import { reviewRecordingName } from "./recording-player";
import { ReminderChip, ReminderPicker } from "./reminder-picker";
import { hasOpenItems, SendToTasksDialog } from "./send-to-tasks";
import { ShareNote } from "./share-note";
import { useNoteImages } from "./use-note-images";
import { NoteVersionHistory, restoredTitle } from "./version-history";

const WEEK = 7 * 24 * 60;
const PHOTOS = "image/png,image/jpeg,image/webp";

export function NoteDialog({ note }: { note: StoredNote }) {
  const {
    store,
    notes = [],
    commit,
    refresh,
    create,
    session,
    prefs,
    updatePrefs,
    pin,
    colour,
    openNote,
    cameFrom,
    closeNote,
    opener,
    mutations,
    refreshSharing,
    reportError,
    offlineChanges,
    sharedNotes,
    collaborators,
    wantSharing,
  } = useNotesContext();
  const { moveWithUndo } = useMoveWithUndo();
  const connection = useConnectionState();
  const shared = sharedNotes?.[note.url] === true;
  const {
    draft,
    change,
    restoreBody,
    flush,
    resolve,
    accept,
    status,
    modified,
    viewOnly,
    arrival,
  } = useNoteDraft(
    note,
    store,
    (saved) => commit(undefined, saved),
    getPendingDrafts(session.webId),
    undefined,
    shared,
  );
  useEffect(() => wantSharing?.([note.url]), [wantSharing, note.url]);
  // The demo pod tells of its changes itself.
  useLiveNote({
    url: note.url,
    enabled: shared && session.mode !== "demo",
    notices: noticesFetch(note.url, session.storageUrl, session.fetch),
    look: (signal) =>
      lookAtNote({
        signal,
        note,
        http: session.fetch,
        store,
        pending: getPendingDrafts(session.webId),
        flush,
        found: (latest) => commit(undefined, latest),
      }),
  });
  const [busy, setBusy] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const reviewChoice = useRef<HTMLButtonElement>(null);
  const actionPending = useRef(false);
  const [sharing, setSharing] = useState<StoredNote>();
  const [deleting, setDeleting] = useState(false);
  /** What a checklist move did, for screen readers. */
  const [announcement, announce] = useState("");
  const [sendingTasks, setSendingTasks] = useState(false);
  // Counting items reads the whole note, so in a long one it follows the typing.
  const counted = useDeferredValue(draft.body);
  const checklist = useMemo(() => checklistItems(counted), [counted]);
  // Which notes link here can't change while this one is open, except from another tab.
  const others = useDeferredValue(notes);
  const backlinks = useMemo(() => notesLinkingTo(others, note.url), [others, note.url]);
  const [image, setImage] = useState<{ file: File | null; transfer?: RichImageTransfer }>();
  const picker = useNoteImages();
  const cameraInput = useRef<HTMLInputElement>(null);
  const transfers = useRef<(data: DataTransfer | null, position?: number) => boolean>(() => false);
  const canRecord = useCanRecord();
  const [recording, setRecording] = useState(false);
  const recorder = useRef<RecordingControl | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  const openFind = () => {
    setMoreOpen(false);
    setFinding(true);
    findInput.current?.focus();
  };
  const [now, setNow] = useState(() => Date.now());
  const titleInput = useRef<HTMLTextAreaElement>(null);
  const shorten = useRef<HTMLButtonElement>(null);
  const trashed = note.location === "trashed";
  const longTitle = !trashed && !viewOnly && draft.title.length > NOTE_TITLE_LIMIT;
  const readOnly = trashed || busy || !!viewOnly || historyOpen;
  const canRestore = useRef(false);
  canRestore.current = !trashed && !viewOnly;
  const handler = useRef(change);
  handler.current = change;
  /** The body this editor last reported, which is what it shows. */
  const typed = useRef<string>(undefined);
  const ticked = useRef({ shown: !!prefs.showTicked, show: (_shown: boolean) => {} });
  ticked.current = {
    shown: !!prefs.showTicked,
    show: (shown) => updatePrefs((value) => ({ ...value, showTicked: shown })),
  };
  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions: [
        ...noteViewExtensions(session.fetch, session.storageUrl, restoreBody).map((extension) =>
          extension.name === "chip"
            ? suiteChipExtension()
            : extension.name === "taskItem"
              ? NotesTaskItem.configure(extension.options)
              : extension,
        ),
        ChecklistTools.configure({
          shown: () => ticked.current.shown,
          onShow: (shown) => ticked.current.show(shown),
          announce,
        }),
        FindDecorations,
      ],
      content: draft.body,
      editable: !readOnly,
      editorProps: {
        handlePaste: (_view, event) => transfers.current(event.clipboardData),
        handleDrop: (view, event, _slice, moved) => {
          if (moved) return false;
          const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          return transfers.current(event.dataTransfer, position);
        },
        attributes: {
          "aria-label": "Note body",
          role: "textbox",
          "aria-multiline": "true",
          spellcheck: "true",
        },
      },
      onUpdate: ({ editor, transaction }) => {
        // The editor adds an empty line under a closing list at the first click or search in it.
        // Nobody wrote that, so it saves nothing.
        if (!transaction.docChanged) return;
        if (actionPending.current || readOnly) return;
        const shown = typed.current;
        typed.current = editor.getHTML();
        handler.current({ body: typed.current }, shown);
      },
    },
    [note.url],
  );
  useFoundWord(editor, () => cameFrom?.(), announce);
  const addPicture = async (file: File) => {
    const added = await store.uploadImage(file);
    if (session.active?.() === false) throw new Error("This account has closed.");
    sharePictureOnceSaved(note.url, added, session);
    return added;
  };
  const drawing = useNoteDrawing(editor, !readOnly, session.fetch, addPicture, session.storageUrl);
  const chooseImage = (file: File, transfer?: RichImageTransfer) => {
    if (readOnly || image) return false;
    const error = (transfer?.images.map((item) => item.file) ?? [file])
      .map(validateImage)
      .find(Boolean);
    if (error) {
      toast.error(error);
      return false;
    }
    // A note can open with its first picture or recording selected. Add image must
    // leave it in place. Give the upload a caret, even between two pictures.
    if (editor && !editor.state.selection.empty) {
      const { selection, tr } = editor.state;
      const next = Selection.near(selection.$to);
      editor.view.dispatch(tr.setSelection(next.empty ? next : new GapCursor(selection.$to)));
    }
    setImage({ file, ...(transfer ? { transfer } : {}) });
    return true;
  };
  transfers.current = (data, position) => {
    if (readOnly || image) return true;
    try {
      const incoming = imageTransfer(data);
      if (!incoming) return false;
      if (position !== undefined) editor?.commands.setTextSelection(position);
      // Consume rejected local images too: they must never fall through to HTML insertion.
      chooseImage(incoming.file, incoming.rich);
      return true;
    } catch {
      toast.error("Couldn't read this image. Add it as a file.");
      return true;
    }
  };
  useEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);
  useEffect(() => {
    // What was typed here is already in the editor; writing out a long note to see that is dear.
    if (!editor || draft.body === typed.current) return;
    typed.current = draft.body;
    if (draft.body !== editor.getHTML()) syncBody(editor, draft.body);
  }, [draft.body, editor]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  // The title grows with its text, so a long one is never cut off.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    const element = titleInput.current;
    if (!element) return;
    element.style.height = "auto";
    if (element.scrollHeight) element.style.height = `${element.scrollHeight}px`;
  }, [draft.title]);
  const lock = () => {
    if (image || actionPending.current) return false;
    if (reviewRecordingName(editor)) return false;
    // One that isn't in the note yet comes first: it stops, and waits for an answer.
    if (recording && recorder.current?.hold()) return false;
    actionPending.current = true;
    // Apply the DOM/editor lock synchronously, before flush can take its snapshot.
    if (titleInput.current) titleInput.current.readOnly = true;
    editor?.setEditable(false, false);
    setBusy(true);
    return true;
  };
  const unlock = () => {
    actionPending.current = false;
    const locked =
      trashed ||
      historyOpen ||
      note.readOnly ||
      getPendingDrafts(session.webId).get(note.url)?.status === "read-only";
    if (titleInput.current) titleInput.current.readOnly = !!locked;
    editor?.setEditable(!locked, false);
    setBusy(false);
  };
  /**
   * What was typed is already kept on this device, and its writer outlives this dialog: closing
   * waits for no answer, so a slow or lost connection can't hold a person in the note. The card
   * says when a change is still not saved. Changes that need a review keep the note open.
   */
  const close = () => {
    if (longTitle) {
      shorten.current?.focus();
      return;
    }
    if (status === "conflict" && !viewOnly) {
      reviewChoice.current?.focus();
      return;
    }
    if (!lock()) return;
    if (!viewOnly) void flush().catch(() => {});
    closeNote();
  };
  const act = (work: (saved: StoredNote) => Promise<unknown>) => {
    if (!lock()) return Promise.resolve();
    return flush()
      .then((saved) => (session.active?.() === false ? undefined : work(saved)))
      .catch((error) => {
        if (session.active?.() === false) return;
        if (error instanceof NoteMoveBlockedError) reportError(error);
        else if (error instanceof NoteMoveUncertainError || error instanceof NoteMoveCleanupError) {
          toast.error(moveReview(error));
          void refresh();
        } else if (accessDenied(error)) toast.error(NO_ACCESS);
        else toast.error("Couldn't complete that action. Your note is still here.");
        unlock();
      });
  };
  /**
   * Offline, a move waits on this device. The open draft is already kept here and is saved
   * first on reconnect; the move follows it (see lib/offline/change-queue.ts).
   */
  const relocate = (action: NoteMove) => {
    if (connection === "online")
      return act(async (saved) => {
        await moveWithUndo(saved, action);
        if (session.active?.() !== false) closeNote();
      });
    if (!lock()) return;
    try {
      offlineChanges.queue([getPendingDrafts(session.webId).get(note.url)?.note ?? note], {
        type: action,
      });
      toast.success(
        "Saved on this device. The change will be made in your notes when you're back online.",
      );
      closeNote();
    } catch (error) {
      toast.error(
        queueErrorMessage(
          error,
          "Couldn't keep this change on this device. Your note is still here.",
        ),
      );
      unlock();
    }
  };
  // Keep the version shown for comparison. Either choice concerns these exact words.
  const [other, setOther] = useState<StoredNote | "missing" | "unavailable">();
  const [check, setCheck] = useState(0);
  const [changedAgain, setChangedAgain] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const missing = other === "missing";
  const compared = typeof other === "object" ? other : undefined;
  const checked = connection === "online" && strongVersion(compared?.etag);
  // biome-ignore lint/correctness/useExhaustiveDependencies: check retries the comparison
  useEffect(() => {
    setOther(undefined);
    setChangedAgain(false);
    if (status !== "conflict" || connection !== "online" || viewOnly) return;
    let alive = true;
    const compare = async () => {
      const at = await noteVersion(note.url, session.fetch);
      if (!alive) return;
      const gone = goneFrom(at);
      if (gone) {
        setOther(gone === "missing" ? "missing" : "unavailable");
        return;
      }
      const current = await store.read(note.url);
      if (alive) setOther(current ?? "unavailable");
    };
    void compare().catch(() => {
      if (alive) setOther("unavailable");
    });
    return () => {
      alive = false;
    };
  }, [status, note.url, session.fetch, store, connection, check, viewOnly]);
  const review = async (keepMine: boolean) => {
    if (!checked || !lock()) return;
    try {
      await resolve(keepMine, (latest) => {
        if (latest.etag === compared?.etag) return true;
        setOther(latest);
        setChangedAgain(true);
        return false;
      });
    } catch (error) {
      if (session.active?.() === false) return;
      setCheck((value) => value + 1);
      toast.error(
        accessDenied(error) ? NO_ACCESS : "Couldn't save your choice. Your words are still here.",
      );
    } finally {
      unlock();
    }
  };
  const letGo = async (keep: boolean) => {
    if (!lock()) return;
    if (keep) {
      try {
        await create(
          { ...fitNoteTitle(draft.title, draft.body), labels: draft.labels },
          prefs.pinned.includes(note.url),
          prefs.colours[note.url] ?? "default",
        );
        if (session.active?.() === false) {
          getPendingDrafts(session.webId).discard(note.url, draft);
          return;
        }
      } catch (error) {
        if (session.active?.() === false) return;
        toast.error(
          accessDenied(error) ? NO_ACCESS : "Couldn't save a new note. Your words are still here.",
        );
        unlock();
        return;
      }
    }
    try {
      getPendingDrafts(session.webId).discard(note.url, draft);
    } catch {
      toast.error(
        keep
          ? "New note saved. Check the changes still on this device before discarding them."
          : "Couldn't discard these changes. Check your draft and try again.",
      );
      unlock();
      return;
    }
    if (missing) commit(note, undefined);
    else if (compared) commit(note, compared);
    closeNote();
  };
  const rescue = (
    <>
      <Button ref={reviewChoice} disabled={busy} onClick={() => void letGo(true)}>
        Save as a new note
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => setDiscarding(true)}>
        Discard my changes
      </Button>
    </>
  );
  const retry = async () => {
    if (!lock()) return;
    try {
      await flush();
    } catch {
      // The save status retains the error and draft for another retry.
    } finally {
      unlock();
    }
  };
  const restoreVersion = async (revision: NoteRevision) => {
    if (!canRestore.current || !lock()) throw new Error("This note can't be restored.");
    try {
      // Flush through the shared registry before replacing the local draft. Its
      // writer preserves normal ETag conflicts, permission changes and retry recovery.
      const saved = await flush();
      if (!canRestore.current || saved.readOnly) throw new Error("This note is view only.");
      change({
        title: restoredTitle(revision.title, saved.title),
        body: revision.body,
        preserveCurrent: true,
      });
      await flush();
      setHistoryOpen(false);
    } finally {
      unlock();
    }
  };
  const versionHistoryButton = (
    <Button
      variant="ghost"
      disabled={trashed || busy}
      onClick={() => {
        setHistoryOpen(true);
        setMoreOpen(false);
      }}
    >
      Version history
    </Button>
  );
  const findButton = (
    <Button variant="ghost" disabled={busy} onClick={openFind}>
      Find in note
    </Button>
  );
  const age = Math.max(0, Math.floor((now - Date.parse(modified ?? "")) / 60_000));
  const ago = new Intl.RelativeTimeFormat(dateLocale());
  const relative =
    !Number.isFinite(age) || age < 1
      ? "just now"
      : age < 60
        ? ago.format(-age, "minute")
        : age < 1440
          ? ago.format(-Math.floor(age / 60), "hour")
          : age < WEEK
            ? ago.format(-Math.floor(age / 1440), "day")
            : formatDay(reminderInput(modified as string).slice(0, 10));
  const pinned = prefs.pinned.includes(note.url);
  const archived = note.location === "archived";
  const waiting =
    connection !== "online" &&
    (status === "failed" || status === "saving") &&
    getPendingDrafts(session.webId).kept(note.url);
  const statusText = viewOnly
    ? "View only — autosave stopped"
    : status === "saved"
      ? "Saved"
      : waiting
        ? "Waiting to sync"
        : status === "saving"
          ? "Saving…"
          : status === "conflict"
            ? "Changes need review"
            : "Couldn't save — ";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="notes-dialog"
        aria-hidden={historyOpen || undefined}
        data-note-colour={prefs.colours[note.url] ?? "default"}
        showCloseButton={false}
        onInteractOutside={(event) => {
          // Undo runs in the shell. Closing on pointerdown would destroy the editor first.
          if ((event.target as Element | null)?.closest?.("[data-sonner-toaster]"))
            event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          // Escape in the search, the "@" list or a recording's name closes only that.
          if (
            (event.target as Element).closest?.(
              ".notes-find, .suite-chip-picker, .notes-voice-rename",
            )
          )
            event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key.toLowerCase() !== "f" || event.shiftKey || event.altKey) return;
          if (!(isMacOS() ? event.metaKey : event.ctrlKey) || !editor) return;
          // The browser's own search can't see the ticked items that are folded away.
          event.preventDefault();
          openFind();
        }}
        onClickCapture={(event) => {
          // A chip whose note was archived or deleted finds nothing at the old address and links
          // to the bare file. The note is still here, under its new address.
          const link = (event.target as Element).closest("a");
          if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          if (editor?.isEditable && editor.view.dom.contains(link)) return;
          // A link can replace the dialog without going through its Close button.
          if (
            link.target !== "_blank" &&
            (reviewRecordingName(editor) || (recording && recorder.current?.hold()))
          ) {
            event.preventDefault();
            return;
          }
          const target = movedNote(notes, link.href);
          if (!target) return;
          event.preventDefault();
          openNote(target, opener.current ?? document.body);
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          // On a phone, focusing the title would cover the note with the keyboard.
          if (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches)
            (event.currentTarget as HTMLElement).focus();
          else titleInput.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">{viewOnly ? "View note" : "Edit note"}</DialogTitle>
        <DialogDescription className="sr-only">
          {trashed
            ? "Restore this note to edit it."
            : viewOnly
              ? "View only. Your local changes remain recoverable."
              : "Your changes save automatically to your pod."}
        </DialogDescription>
        <div className="notes-dialog-bar">
          <p className="notes-dialog-status">
            <span role="status" aria-live="polite">
              {longTitle ? "Shorten the title to save" : statusText}
              {!longTitle && status === "failed" && !viewOnly && !waiting && (
                <Button variant="link" disabled={busy} onClick={() => void retry()}>
                  Retry
                </Button>
              )}
            </span>
            <span className="notes-dialog-edited">Edited {relative}</span>
            {shared && <NotePeople webIds={collaborators?.[note.url] ?? []} session={session} />}
            <NoteNews arrival={arrival} session={session} />
          </p>
          {!viewOnly && !trashed && (
            <IconButton
              label={pinned ? "Unpin note" : "Pin note"}
              variant="ghost"
              disabled={busy}
              aria-pressed={pinned}
              onClick={() => pin(note.url)}
            >
              {pinned ? (
                <PinOff size={18} aria-hidden="true" />
              ) : (
                <Pin size={18} aria-hidden="true" />
              )}
            </IconButton>
          )}
          <IconButton label="Close" variant="ghost" disabled={busy} onClick={() => close()}>
            <X size={20} aria-hidden="true" />
          </IconButton>
        </div>
        <NotesAvailability trashed={trashed} />
        <textarea
          dir="auto"
          ref={titleInput}
          rows={1}
          className="notes-title-input"
          aria-label="Note title"
          aria-invalid={longTitle || undefined}
          placeholder="Title"
          value={draft.title}
          readOnly={readOnly}
          onChange={(event) => {
            if (!actionPending.current && !readOnly)
              change({ title: event.target.value.replace(/[\r\n]+/g, " ") });
          }}
          onKeyDown={(event) => {
            // Titles are one line: Enter goes on to the note itself.
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            editor?.commands.focus("start");
            if (editor) showCaret(editor.view);
          }}
        />
        {longTitle && (
          <LongTitleChoice
            button={shorten}
            draft={draft}
            disabled={readOnly}
            onKeep={(words) => {
              change(words);
              titleInput.current?.focus();
            }}
          />
        )}
        {[
          { ref: picker.input, "aria-label": "Choose note image", accept: picker.accept },
          // Opens the phone's own camera, which asks for no permission.
          {
            ref: cameraInput,
            "aria-label": "Photo from the camera",
            accept: PHOTOS,
            capture: "environment" as const,
          },
        ].map((props) => (
          <input
            key={props["aria-label"]}
            {...props}
            type="file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) chooseImage(file);
              event.target.value = "";
            }}
          />
        ))}
        {image && editor && (
          <ImageUpload
            editor={editor}
            className="notes-image-upload"
            file={image.file}
            transfer={image.transfer}
            uploadFile={async (file) => {
              try {
                return await addPicture(file);
              } catch (error) {
                if (session.active?.() !== false && accessDenied(error))
                  toast.error("You don't have access. Your image and description are still here.");
                throw error;
              }
            }}
            close={() => setImage(undefined)}
          />
        )}
        {!readOnly && editor && (
          <NoteToolbar
            editor={editor}
            announce={announce}
            onImage={picker.choose}
            onPictures={picker.other}
            onCamera={() => cameraInput.current?.click()}
            onImageAlt={() => setImage({ file: null })}
            onDraw={drawing.draw}
            onChangeDrawing={drawing.change}
            onRecord={canRecord && !recording ? () => setRecording(true) : undefined}
            onLink={() => setLinkOpen(true)}
          />
        )}
        {recording && editor && (
          <NoteRecorder
            note={note}
            title={draft.title}
            editor={editor}
            control={recorder}
            disabled={readOnly}
            announce={announce}
            close={() => setRecording(false)}
          />
        )}
        {!readOnly && editor && <NoteItemSuggestions editor={editor} />}
        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>
        {editor && <LinkPopover editor={editor} open={linkOpen} onOpenChange={setLinkOpen} />}
        {finding && editor && (
          <div className="notes-find">
            <FindBar editor={editor} close={() => setFinding(false)} inputRef={findInput} />
          </div>
        )}
        <div className="notes-editor">
          <ChipEditorTools editor={editor} session={session} linkPasted={linkPastedItems} />
          {editor ? <EditorContent editor={editor} /> : <p>Opening note…</p>}
          <div className="notes-dialog-meta">
            <ReminderChip value={note.reminder} repeat={note.repeat} now={new Date(now)} />
            <LabelChips links={false} labels={draft.labels} />
          </div>
          {backlinks.length > 0 && (
            <nav className="notes-backlinks" aria-label="Notes that link here">
              <h2>Linked from</h2>
              <ul>
                {backlinks.map((from) => (
                  <li key={from.url}>
                    <Link href={noteHref(from.url)} scroll={false}>
                      {from.title || captureTitle(noteText(from.body), 60) || "Untitled note"}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
        {status === "conflict" && !viewOnly && missing && (
          <div role="alert" className="notes-conflict">
            <p>
              This note was deleted or moved somewhere else. What you wrote since is only on this
              device. Discarding your changes can't be undone.
            </p>
            <Button ref={reviewChoice} disabled={busy} onClick={() => void letGo(true)}>
              Save as a new note
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void letGo(false)}>
              Discard my changes
            </Button>
          </div>
        )}
        {status === "conflict" && !viewOnly && !missing && (
          <div className="notes-conflict max-h-[45dvh] overflow-y-auto">
            <p role="alert">
              {changedAgain
                ? "This note changed again. Check the latest words before deciding."
                : checked || !compared
                  ? "This note changed somewhere else."
                  : "Your pod didn't provide a version that can be replaced safely."}{" "}
              {checked
                ? "Keep mine keeps your words there and all other changes. Load latest drops your unsaved changes."
                : connection !== "online"
                  ? "Reconnect to compare the versions."
                  : other === undefined
                    ? "Checking the version in your pod…"
                    : "Couldn't check the version in your pod. Your words are still here."}
            </p>
            {compared && (
              <details className="mb-2 max-h-[25dvh] overflow-auto [overflow-wrap:anywhere]">
                <summary className="min-h-11 cursor-pointer py-2 font-medium">
                  Version in your pod
                </summary>
                <strong>{compared.title || "Untitled note"}</strong>
                <p className="whitespace-pre-wrap">{noteText(compared.body)}</p>
                {!!compared.labels.length && <p>{compared.labels.join(", ")}</p>}
              </details>
            )}
            {connection === "online" && other && !checked && (
              <Button disabled={busy} onClick={() => setCheck((value) => value + 1)}>
                Check again
              </Button>
            )}
            <Button
              ref={checked ? reviewChoice : undefined}
              variant="outline"
              disabled={busy || !checked}
              onClick={() => void review(false)}
            >
              Load latest
            </Button>
            <Button disabled={busy || !checked} onClick={() => void review(true)}>
              Keep mine
            </Button>
            {connection === "online" && other && !checked && rescue}
            {getPendingDrafts(session.webId).kept(note.url) && (
              <Button
                ref={checked || other ? undefined : reviewChoice}
                variant="ghost"
                disabled={busy}
                onClick={() => closeNote()}
              >
                Review later
              </Button>
            )}
          </div>
        )}
        {viewOnly && (
          <div className="notes-conflict">
            <p>
              You don't have access to edit this note. Your local changes are kept on this device.
            </p>
            {getPendingDrafts(session.webId).get(note.url) && rescue}
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${draft.title}\n${draft.body}`);
                } catch {
                  if (session.active?.() !== false)
                    toast.error("Couldn't copy. Download your changes instead.");
                }
              }}
            >
              Copy local changes
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadFile("note.txt", "text/plain", `${draft.title}\n${draft.body}`, session)
              }
            >
              Download local changes
            </Button>
          </div>
        )}
        <footer className="notes-dialog-actions">
          {(viewOnly || trashed) && (
            <Popover open={moreOpen} onOpenChange={setMoreOpen}>
              <PopoverTrigger asChild>
                <IconButton
                  ref={moreButton}
                  label="More note actions"
                  variant="ghost"
                  disabled={busy}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                className="notes-popover notes-more-menu"
                aria-label="More note actions"
                onCloseAutoFocus={(event) => {
                  if (historyOpen || finding) event.preventDefault();
                }}
              >
                {findButton}
                {versionHistoryButton}
              </PopoverContent>
            </Popover>
          )}
          {viewOnly ? null : trashed ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void relocate("restore")}>
                Restore note
              </Button>
              <Button
                variant="ghost"
                disabled={busy || connection !== "online"}
                onClick={() => setDeleting(true)}
              >
                Delete forever
              </Button>
            </>
          ) : (
            <>
              <ReminderPicker
                disabled={busy}
                value={note.reminder}
                repeat={note.repeat}
                note={{ url: note.url, title: draft.title, reminderId: note.reminderId }}
                onChange={(reminder, repeat) =>
                  void act(async (saved) => {
                    const updated = await mutations.save(saved, {
                      reminder,
                      ...(repeat ? { repeat } : {}),
                    });
                    if (session.active?.() === false) return;
                    accept(updated);
                    if (reminder) offerReminderPermission(session.webId);
                    unlock();
                  })
                }
              />
              <LabelPicker
                disabled={busy}
                value={draft.labels}
                onChange={(labels) => change({ labels })}
              />
              <ColourPicker
                disabled={busy}
                value={prefs.colours[note.url] ?? "default"}
                onChange={(value) => colour(note.url, value)}
              />
              <IconButton
                label="Share note"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void act(async (saved) => {
                    // What another device added since, a picture say, is shared and taken back too.
                    const latest = await store.read(saved.url);
                    if (session.active?.() === false) return;
                    if (!latest) throw new Error("This note isn't here any more");
                    setSharing(latest);
                    unlock();
                  })
                }
              >
                <Share2 size={18} aria-hidden="true" />
              </IconButton>
              <IconButton
                label={archived ? "Unarchive note" : "Archive note"}
                variant="ghost"
                disabled={busy}
                onClick={() => void relocate(archived ? "unarchive" : "archive")}
              >
                {archived ? (
                  <ArchiveRestore size={18} aria-hidden="true" />
                ) : (
                  <Archive size={18} aria-hidden="true" />
                )}
              </IconButton>
              <IconButton
                label="Delete"
                variant="ghost"
                disabled={busy}
                onClick={() => void relocate("trash")}
              >
                <Trash2 size={18} aria-hidden="true" />
              </IconButton>
              <NoteDocsActions
                disabled={busy}
                run={act}
                recordings={noteRecordings(counted, session.storageUrl).length > 0}
                onCopied={unlock}
                open={moreOpen}
                onOpenChange={setMoreOpen}
                triggerRef={moreButton}
                onCloseAutoFocus={(event) => {
                  if (historyOpen || finding) event.preventDefault();
                }}
              >
                {findButton}
                {hasOpenItems(checklist) && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setMoreOpen(false);
                      setSendingTasks(true);
                    }}
                  >
                    Add to Tasks
                  </Button>
                )}
                <ChecklistActions
                  editor={editor}
                  disabled={busy}
                  onDone={() => setMoreOpen(false)}
                />
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setMoreOpen(false);
                    void act(async (saved) => {
                      await create(
                        { title: saved.title, body: saved.body, labels: saved.labels },
                        false,
                        prefs.colours[note.url] ?? "default",
                      );
                      if (session.active?.() === false) return;
                      toast.success("Copy added to your notes");
                      unlock();
                    });
                  }}
                >
                  Make a copy
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setMoreOpen(false);
                    setSavingTemplate(true);
                  }}
                >
                  Save as template
                </Button>
                {versionHistoryButton}
              </NoteDocsActions>
            </>
          )}
        </footer>
      </DialogContent>
      {historyOpen && (
        <NoteVersionHistory
          revisions={note.revisions}
          current={draft}
          readOnly={!!viewOnly || trashed}
          restore={restoreVersion}
          close={() => setHistoryOpen(false)}
          menu={moreButton}
          http={session.fetch}
          podRoot={session.storageUrl}
          session={session}
        />
      )}
      {drawing.dialog}
      {sharing && (
        <ShareNote
          note={sharing}
          session={session}
          onClose={() => {
            setSharing(undefined);
            refreshSharing?.(sharing.url);
          }}
        />
      )}
      {discarding && (
        <ConfirmDialog
          title="Discard local changes"
          description="This removes the unsaved words on this device. It cannot be undone. Your note in the pod stays as it is."
          close={() => setDiscarding(false)}
          confirm={() => letGo(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          permanent
          title="Delete forever"
          description="This note will be permanently deleted from your pod."
          close={() => setDeleting(false)}
          confirm={async () => {
            await mutations.deleteForever(note);
            if (session.active?.() !== false) closeNote();
          }}
        />
      )}
      {sendingTasks && (
        <SendToTasksDialog
          items={checklist}
          noteKey={note.created ?? note.url}
          session={session}
          close={() => setSendingTasks(false)}
        />
      )}
      {savingTemplate && (
        <SaveTemplateDialog
          session={session}
          app="notes"
          title={draft.title}
          open
          onOpenChange={setSavingTemplate}
          // Only Notes' own media are copied into the template.
          imagesFrom={notesMediaContainer(session.storageUrl)}
          content={async (resource) => {
            const { buildNote } = await import("../lib/model/note");
            const { serializeTurtle } = await import("../../docs/lib/model");
            return {
              body: await serializeTurtle(
                buildNote(resource, {
                  title: draft.title,
                  body: withoutRecordings(editor?.getHTML() ?? draft.body),
                  labels: draft.labels,
                  creator: session.webId,
                }),
              ),
              contentType: "text/turtle",
            };
          }}
        />
      )}
    </Dialog>
  );
}
