// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import type { StoredNote } from "../lib/model/store";
import { noteText } from "../lib/model/text";
import { captureTitle } from "../lib/ui/capture";
import { useNotesContext } from "./notes-context";

export type NoteMove = "archive" | "unarchive" | "trash" | "restore";
export interface MovedNote {
  before: StoredNote;
  after: StoredNote;
}

const inverse: Record<NoteMove, NoteMove> = {
  archive: "unarchive",
  unarchive: "archive",
  trash: "restore",
  restore: "trash",
};
const done: Record<NoteMove, (count: number, title: string) => string> = {
  archive: (count) => `${count === 1 ? "Note" : `${count} notes`} archived`,
  unarchive: (count) => `${count === 1 ? "Note" : `${count} notes`} moved out of Archive`,
  trash: (count, title) => (count === 1 ? `Deleted '${title}'` : `Deleted ${count} notes`),
  restore: (count) => `${count === 1 ? "Note" : `${count} notes`} restored`,
};

/** What to call a note in a message: its title, or else the start of its text. */
function noteName({ title, body }: StoredNote): string {
  const text = title || (noteText(body).split("\n")[0] as string);
  return captureTitle(text, 60) || "Untitled note";
}

/** Say what a move did, with an Undo that puts every note back where it was. */
export function useMoveWithUndo() {
  const { move, attempt, mutations, session } = useNotesContext();
  const announce = (moved: readonly MovedNote[], action: NoteMove) => {
    if (!moved.length || session.active?.() === false) return;
    toast.success(done[action](moved.length, noteName((moved[0] as MovedNote).before)), {
      action: {
        label: "Undo",
        onClick: () => {
          // A retry after a failure must not move the notes that already went back.
          const waiting = [...moved];
          let restored: StoredNote | undefined;
          attempt(async () => {
            while (waiting.length && session.active?.() !== false) {
              const { before, after } = waiting[0] as MovedNote;
              // Restoring the note and its reminder are two separate writes.
              // If the second fails, Retry still owes it on this exact version.
              restored ??= await move(after, inverse[action]);
              if (session.active?.() === false) return;
              if (action === "trash" && before.reminder && !restored.reminder)
                await mutations.save(restored, {
                  reminder: before.reminder,
                  repeat: before.repeat ?? null,
                });
              restored = undefined;
              waiting.shift();
            }
          }, "Couldn't undo this");
        },
      },
    });
  };
  return {
    announce,
    moveWithUndo: async (note: StoredNote, action: NoteMove) => {
      const after = await move(note, action);
      announce([{ before: note, after }], action);
      return after;
    },
  };
}
