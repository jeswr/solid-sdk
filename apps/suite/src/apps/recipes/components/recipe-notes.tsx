// AUTHORED-BY Claude Opus 5.6
"use client";
import { MAX_NOTE_LENGTH, type RecipeRecord } from "@jeswr/solid-recipe";
import { Button, Textarea } from "@jeswr/suite-ui";
import { Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useRecipes } from "../state/recipes-context";

const tidy = (text: string) => text.replace(/\r\n?/g, "\n").trim() || undefined;

/** Saves a recipe's notes. Resolves to whether they were saved; a failure has been said by then. */
export function useSaveNote(url: string) {
  const { actions } = useRecipes();
  return useCallback(
    (text: string) =>
      new Promise<boolean>((resolve) => {
        actions.note(
          url,
          tidy(text),
          () => resolve(true),
          () => resolve(false),
        );
      }),
    [actions, url],
  );
}

/**
 * Notes being written. What was typed is kept until it is saved or given up: leaving the recipe
 * saves it, and a save that fails leaves it here.
 */
export function useNoteDraft(
  saved: string | undefined,
  /** Absent when there is nothing to write. */
  onSave: ((text: string) => Promise<boolean>) | undefined,
) {
  const [text, setText] = useState(saved ?? "");
  const [saving, setSaving] = useState(false);
  const note = tidy(text);
  const dirty = note !== saved;
  /** What is already on its way to the pod, or was given up. */
  const settled = useRef<{ note: string | undefined }>(undefined);
  const latest = useRef({ text, dirty, onSave });
  latest.current = { text, dirty, onSave };
  useEffect(() => {
    if (dirty) return warnBeforeLeaving();
  }, [dirty]);
  // A layout effect, so that the recipe box is still open to save it.
  useLayoutEffect(
    () => () => {
      const { text, dirty, onSave } = latest.current;
      const done = settled.current && settled.current.note === tidy(text);
      if (dirty && !done) void onSave?.(text);
    },
    [],
  );
  return {
    text,
    setText,
    saving,
    dirty,
    /** Resolves to whether there is nothing left to save. */
    async save(): Promise<boolean> {
      if (!dirty || !onSave) return true;
      settled.current = { note };
      setSaving(true);
      const done = await onSave(text);
      if (!done) settled.current = undefined;
      setSaving(false);
      return done;
    },
    drop() {
      settled.current = { note };
    },
  };
}

export function RecipeNotes({
  record,
  disabled,
  shared,
}: {
  record: RecipeRecord;
  disabled: boolean;
  /** Other people can open the recipe. */
  shared: boolean;
}) {
  const { note } = record.data;
  const [editing, setEditing] = useState(false);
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
        {note && !editing && (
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
      {editing ? (
        <NoteEditor record={record} disabled={disabled} shared={shared} onClose={close} />
      ) : note ? (
        <p className="recipes-note">{note}</p>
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
  record,
  disabled,
  shared,
  onClose,
}: {
  record: RecipeRecord;
  disabled: boolean;
  shared: boolean;
  onClose: () => void;
}) {
  const [saved] = useState(record.data.note);
  const draft = useNoteDraft(saved, useSaveNote(record.url));
  const save = async () => {
    if (await draft.save()) onClose();
  };
  return (
    <div className="recipes-note-editor recipes-no-print">
      <Textarea
        aria-labelledby="recipe-notes-heading"
        rows={4}
        autoFocus
        maxLength={MAX_NOTE_LENGTH}
        placeholder="What you changed, or want to remember for next time"
        value={draft.text}
        onChange={(event) => draft.setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !disabled) void save();
          if (event.key === "Escape" && !draft.dirty) onClose();
        }}
      />
      {shared && (
        <p className="recipes-muted">You've shared this recipe, so people can read its notes.</p>
      )}
      {disabled && draft.dirty && (
        <p className="recipes-muted" role="status">
          You're offline. Keep this open and reconnect to save.
        </p>
      )}
      <div className="recipes-actions">
        <Button disabled={disabled || draft.saving} onClick={() => void save()}>
          {draft.saving ? "Saving…" : "Save"}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            draft.drop();
            onClose();
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** At the end of cooking, when there is something to remember. */
export function CookNote({
  draft,
  disabled,
}: {
  draft: ReturnType<typeof useNoteDraft>;
  disabled: boolean;
}) {
  return (
    <div className="recipes-cook-note">
      <label htmlFor="cook-note">Anything to remember for next time?</label>
      <Textarea
        id="cook-note"
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        disabled={disabled}
        aria-describedby="cook-note-hint"
        value={draft.text}
        onChange={(event) => draft.setText(event.target.value)}
      />
      <p id="cook-note-hint" className="recipes-muted">
        {disabled ? "Notes can be saved when you're online." : "Kept in the recipe's notes."}
      </p>
    </div>
  );
}
