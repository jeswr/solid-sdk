// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RecipeData, splitNotes } from "@jeswr/solid-recipe";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Textarea,
} from "@jeswr/suite-ui";
import { NotebookPen } from "lucide-react";
import { useEffect, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

export function NoteLines({ recipe }: { recipe: RecipeData }) {
  return splitNotes(recipe.instructions).notes.map((line, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: positions tell repeated lines apart
    <p key={index}>{line}</p>
  ));
}

/** "Add a note", which opens a box to write in. Used after cooking and on the recipe's page. */
export function NotesButton({
  recipe,
  disabled,
  onSave,
}: {
  recipe: RecipeData;
  disabled: boolean;
  onSave: (notes: string[]) => void;
}) {
  const [writing, setWriting] = useState(false);
  const has = splitNotes(recipe.instructions).notes.length > 0;
  return (
    <>
      <Button variant="outline" disabled={disabled} onClick={() => setWriting(true)}>
        <NotebookPen aria-hidden="true" />
        {has ? "Edit notes" : "Add a note"}
      </Button>
      {writing && (
        <NotesDialog
          recipe={recipe}
          disabled={disabled}
          onClose={() => setWriting(false)}
          onSave={onSave}
        />
      )}
    </>
  );
}
function NotesDialog({
  recipe,
  disabled,
  onClose,
  onSave,
}: {
  recipe: RecipeData;
  disabled: boolean;
  onClose: () => void;
  onSave: (notes: string[]) => void;
}) {
  const [before] = useState(() => splitNotes(recipe.instructions).notes.join("\n"));
  const [text, setText] = useState(before);
  const changed = text !== before;
  useEffect(() => {
    if (changed) return warnBeforeLeaving();
  }, [changed]);
  const discard = useDiscardQuestion(changed, "Discard this note?", onClose);
  const save = () => {
    if (changed)
      onSave(
        text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      );
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="recipes-dialog">
        <DialogHeader>
          <DialogTitle>Notes</DialogTitle>
          <DialogDescription>
            What to do differently next time, for “{recipe.name}”.
          </DialogDescription>
        </DialogHeader>
        <form
          className="recipes-import"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Textarea
            aria-label="Notes"
            rows={5}
            autoFocus
            value={text}
            placeholder="Less salt. Needs 10 minutes longer in our oven."
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !disabled) {
                event.preventDefault();
                save();
              }
            }}
          />
          <div className="recipes-form-footer">
            <Button variant="outline" onClick={discard.close}>
              Cancel
            </Button>
            <Button type="submit" disabled={disabled}>
              Save notes
            </Button>
          </div>
        </form>
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
