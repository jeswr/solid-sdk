// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { MAX_NOTE_LENGTH, type RecipeRecord } from "@jeswr/solid-recipe";
import { Button, Textarea, toast } from "@jeswr/suite-ui";
import { Pencil, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { afterSaving, parseNoteDraft, tidyNote } from "../lib/note-draft";
import {
  noteKey,
  onlyInTab,
  readDevice,
  removeDevice,
  useKept,
  writeDevice,
} from "../state/device";
import { useRecipes } from "../state/recipes-context";

const TEMPORARY = "Your note is only in this tab. Save it before closing or reloading.";

/**
 * The notes of a recipe and what is being typed into them, on its page and in cook mode. What was
 * typed is kept on this device until it is saved or given up. Leaving the recipe or cook mode
 * saves it, unless the notes changed somewhere else meanwhile: then the person decides.
 */
export function useNotes(
  { url, data: { note: saved } }: RecipeRecord,
  { offline, cooking }: { offline: boolean; cooking: boolean },
) {
  const { actions, session, pending } = useRecipes();
  const key = noteKey(session.webId, url);
  const draft = useKept(key, parseNoteDraft);
  /** Just as it was typed: a draft without a change isn't kept. */
  const [typed, setTyped] = useState("");
  const theirs = tidyNote(saved);
  const mine = draft ? tidyNote(draft.text) : theirs;
  const dirty = mine !== theirs;
  const temporary = !!draft && onlyInTab(key);
  /** The recipe already shows the pending change. Keep the draft until it is confirmed. */
  const [sent, setSent] = useState<{ note: string | undefined }>();
  const sending = useRef(sent);
  const conflict = dirty && tidyNote(draft?.from) !== theirs && !(sent && sent.note === theirs);

  const send = (from: string | undefined) =>
    new Promise<boolean>((resolve) => {
      const now = { note: mine };
      sending.current = now;
      setSent(now);
      const end = (done: boolean) => {
        if (sending.current === now) sending.current = undefined;
        setSent(sending.current);
        resolve(done);
      };
      actions.note(url, mine, {
        from,
        // Also after Recipes has closed, or the draft would wait here for ever.
        onStored: () => {
          const left = afterSaving(parseNoteDraft(readDevice(key)), mine);
          if (left) writeDevice(key, left);
          else removeDevice(key);
        },
        onSaved: () => end(true),
        onFailed: () => end(false),
      });
    });
  /** Saves it if that is safe. Resolves to whether nothing went wrong. */
  const leave = async (closing: boolean) => {
    const going = sending.current;
    if (!dirty || (going && going.note === mine)) return true;
    if (!offline && !conflict) return send(going ? going.note : draft?.from);
    if (closing)
      toast.info(
        temporary
          ? TEMPORARY
          : conflict
            ? "Your note isn't saved, because the recipe's notes changed somewhere else. Open the recipe to choose what to keep."
            : "Your note is kept on this device. Open the recipe when you're online to save it.",
        // Back can restore the note and its Save button while this is still on screen.
        { position: "top-center" },
      );
    return true;
  };
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    if (dirty) return warnBeforeLeaving();
  }, [dirty]);
  // Saved by an earlier try whose answer didn't arrive, or written the same somewhere else.
  const settled = !!draft && !dirty && !pending;
  useEffect(() => {
    if (settled) removeDevice(key);
  }, [settled, key]);
  // Layout effects, so that the recipe box is still open to save it.
  useLayoutEffect(() => {
    if (cooking) return () => void latest.current(false);
  }, [cooking]);
  useLayoutEffect(() => () => void latest.current(true), []);

  return {
    /** What is in the box. */
    text: tidyNote(typed) === mine ? typed : ((draft ? draft.text : saved) ?? ""),
    dirty,
    temporary,
    saving: !!sent,
    /** What someone else, or another device, wrote since this was begun. */
    conflict: conflict ? { theirs } : undefined,
    write(text: string) {
      const from = draft ? draft.from : saved;
      setTyped(text);
      if (tidyNote(text) === tidyNote(from)) removeDevice(key);
      else writeDevice(key, { from, text });
    },
    /** Over whatever is on the screen as the saved notes. Resolves to whether it is saved. */
    save: async () => !dirty || send(saved),
    finish: () => leave(false),
    drop: () => removeDevice(key),
    keepBoth: () => writeDevice(key, { from: saved, text: `${theirs ?? ""}\n\n${mine ?? ""}` }),
  };
}
export type Notes = ReturnType<typeof useNotes>;

/** Both versions, when the notes changed somewhere else while someone was typing. */
function OtherNotes({ notes: { conflict, drop, keepBoth, text } }: { notes: Notes }) {
  if (!conflict) return null;
  const { theirs } = conflict;
  return (
    <div className="recipes-other-note">
      <p role="status">
        {theirs
          ? "These notes were changed somewhere else while you were writing. They now say:"
          : "These notes were deleted somewhere else while you were writing."}
      </p>
      {theirs && <p className="recipes-note">{theirs}</p>}
      <div className="recipes-actions">
        {theirs && theirs.length + text.length < MAX_NOTE_LENGTH && (
          <Button variant="outline" onClick={keepBoth}>
            Keep both
          </Button>
        )}
        <Button variant="outline" onClick={drop}>
          {theirs ? "Use these instead" : "Delete mine too"}
        </Button>
      </div>
    </div>
  );
}

export function RecipeNotes({
  note,
  notes,
  disabled,
  shared,
  cooking,
}: {
  note: string | undefined;
  notes: Notes;
  disabled: boolean;
  /** Other people can open the recipe. */
  shared: boolean;
  /** Cook mode is over the page, with the same notes at its end. */
  cooking: boolean;
}) {
  const [editing, setEditing] = useState(false);
  // What wasn't saved last time is there to go on with.
  const open = !cooking && (editing || notes.dirty);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setEditing(false);
    // The box and its buttons go, and the focus with them.
    setTimeout(() => button.current?.focus());
  };
  return (
    <section
      className={`recipes-notes${note ? "" : " recipes-no-print"}`}
      aria-labelledby="recipe-notes-heading"
    >
      <h2 id="recipe-notes-heading">
        Notes
        {note && !open && (
          <Button
            ref={button}
            variant="ghost"
            className="recipes-no-print"
            aria-label="Edit notes"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden="true" />
            Edit
          </Button>
        )}
      </h2>
      {open ? (
        <NoteEditor
          notes={notes}
          begun={editing}
          disabled={disabled}
          shared={shared}
          onClose={close}
        />
      ) : note ? (
        <p dir="auto" className="recipes-note">
          {note}
        </p>
      ) : (
        <Button
          ref={button}
          variant="ghost"
          className="recipes-add-note"
          disabled={disabled}
          onClick={() => setEditing(true)}
        >
          <Plus aria-hidden="true" />
          Add a note
        </Button>
      )}
    </section>
  );
}

function NoteEditor({
  notes,
  begun,
  disabled,
  shared,
  onClose,
}: {
  notes: Notes;
  /** The person opened it. Otherwise it holds what they hadn't saved before. */
  begun: boolean;
  disabled: boolean;
  shared: boolean;
  onClose: () => void;
}) {
  const save = async () => {
    if (await notes.save()) onClose();
  };
  return (
    <div className="recipes-note-editor recipes-no-print">
      <Textarea
        dir="auto"
        aria-labelledby="recipe-notes-heading"
        rows={4}
        autoFocus={begun}
        maxLength={MAX_NOTE_LENGTH}
        placeholder="What you changed, or want to remember for next time"
        value={notes.text}
        onChange={(event) => notes.write(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !disabled) void save();
          if (event.key === "Escape" && !notes.dirty) onClose();
        }}
      />
      {shared && (
        <p className="recipes-muted">You've shared this recipe, so people can read its notes.</p>
      )}
      {notes.temporary ? (
        <p className="recipes-muted" role="status">
          {TEMPORARY}
        </p>
      ) : (
        notes.dirty &&
        (disabled || !begun) && (
          <p className="recipes-muted" role="status">
            {disabled
              ? "You're offline. This stays on this device until you can save it."
              : "You haven't saved this yet. It's only on this device."}
          </p>
        )
      )}
      <OtherNotes notes={notes} />
      <div className="recipes-actions">
        <Button disabled={disabled || notes.saving} onClick={() => void save()}>
          {notes.saving ? "Saving…" : notes.conflict?.theirs ? "Replace with mine" : "Save"}
        </Button>
        {!notes.conflict && (
          <Button
            variant="outline"
            onClick={() => {
              notes.drop();
              onClose();
            }}
          >
            {begun ? "Cancel" : "Discard"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** At the end of cooking, when there is something to remember. */
export function CookNote({
  notes,
  offline,
  disabled,
}: {
  notes: Notes;
  offline: boolean;
  /** The recipe itself is still being saved. */
  disabled: boolean;
}) {
  return (
    <div className="recipes-cook-note">
      <label htmlFor="cook-note">Anything to remember for next time?</label>
      <Textarea
        dir="auto"
        id="cook-note"
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        disabled={disabled}
        aria-describedby="cook-note-hint"
        value={notes.text}
        onChange={(event) => notes.write(event.target.value)}
      />
      <p id="cook-note-hint" className="recipes-muted">
        {notes.temporary
          ? TEMPORARY
          : offline
            ? "You're offline. This stays on this device until you can save it."
            : "Finish cooking to save this in the recipe's notes."}
      </p>
      <OtherNotes notes={notes} />
    </div>
  );
}
