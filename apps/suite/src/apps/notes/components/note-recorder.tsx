// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { insertionAnchor } from "@/apps/docs/lib/editor/insertion-anchor";
import type { StoredNote } from "../lib/model/store";
import { captureTitle } from "../lib/ui/capture";
import { useNotesContext } from "../state/notes-context";
import { sharePictureOnceSaved } from "../state/share-pictures";
import { type Recorded, type RecordingControl, VoiceRecorderPanel } from "./voice-recorder";

export { type RecordingControl, useCanRecord } from "./voice-recorder";

/** Under the paragraph with the caret, or in its place when it is empty; never inside its words. */
export function insertRecording(editor: Editor, src: string, alt: string): boolean {
  const { $to } = editor.state.selection;
  const { parent, depth } = $to;
  const empty = depth === 1 && parent.isTextblock && !parent.content.size;
  const after = depth && parent.isTextblock ? $to.after() : $to.pos;
  return editor.commands.insertContentAt(empty ? { from: $to.before(), to: after } : after, {
    type: "image",
    attrs: { src, alt },
  });
}

/** Records into the open note. */
export function NoteRecorder({
  note,
  title,
  editor,
  control,
  disabled,
  announce,
  close,
}: {
  note: StoredNote;
  title: string;
  editor: Editor;
  control: RefObject<RecordingControl | null>;
  disabled: boolean;
  announce: (message: string) => void;
  close: () => void;
}) {
  const { store, session, create, pictures } = useNotesContext();
  const anchor = useRef<ReturnType<typeof insertionAnchor> | undefined>(undefined);
  useLayoutEffect(() => {
    const target = insertionAnchor(editor);
    anchor.current = target;
    return () => {
      anchor.current = undefined;
      target.release();
    };
  }, [editor]);
  const uploaded = useRef<string>(undefined);
  const separate = useRef<{ id: string; key: string; title: string }>(undefined);
  const clearSeparate = () => {
    if (separate.current) void pictures.tidy([separate.current.id]);
    separate.current = undefined;
    close();
  };
  const keep = async ({ file, label, id }: Recorded) => {
    const at = anchor.current;
    uploaded.current ??= await store.uploadImage(file, id);
    if (session.active?.() === false) return;
    const src = uploaded.current;
    if (!at || at !== anchor.current || editor.isDestroyed || !editor.isEditable)
      throw new Error("The note can't be changed now");
    at.insert(() => {
      if (!insertRecording(editor, src, label)) throw new Error("Couldn't insert the recording");
    });
    sharePictureOnceSaved(note.url, src, session);
    announce("Recording added to the note");
    clearSeparate();
    // On a phone the caret would bring up the keyboard.
    if (typeof matchMedia !== "function" || !matchMedia("(pointer: coarse)").matches)
      editor.commands.focus();
  };
  // createOnce uses both title and key for the address. Keep both on retry even
  // if the original note has been renamed. Reuse the local copy while it exists.
  const keepApart = async ({ file, label, id }: Recorded) => {
    const previous = separate.current;
    if (!previous || !(await pictures.read(id))) await pictures.keep(file, id);
    if (session.active?.() === false) return;
    const key = previous?.key ?? crypto.randomUUID();
    const about = title.trim();
    const name = previous?.title ?? (about ? captureTitle(`Recording for ${about}`) : "");
    separate.current = { id, key, title: name };
    await create(
      { title: name, body: "", labels: [] },
      false,
      "default",
      [{ id, alt: label, voice: true, ...(uploaded.current ? { src: uploaded.current } : {}) }],
      key,
    );
    if (session.active?.() === false) return;
    toast.success("The recording is a note of its own");
    close();
  };
  return (
    <VoiceRecorderPanel
      onKeep={keep}
      onKeepApart={keepApart}
      onClose={clearSeparate}
      control={control}
      disabled={disabled}
    />
  );
}
