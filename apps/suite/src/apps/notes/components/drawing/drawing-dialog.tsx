// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { SCENE_HIGHLIGHTS, SCENE_PALETTE } from "@jeswr/excalidraw-scene";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
  ToggleGroup,
  ToggleGroupItem,
} from "@jeswr/suite-ui";
import { Eraser, Hand, Highlighter, Pen, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { drawn, redone, startHistory, undone } from "../../lib/drawing/history";
import { type Drawing, paperOf } from "../../lib/drawing/strokes";
import { accessDenied } from "../../lib/model/errors";
import { downloadBlob, useSavingAccount } from "../../lib/ui/download";
import { drawingFile } from "./paint";
import { type Brush, DrawingSurface } from "./surface";

/** What a drawing nobody described is called. */
export const UNDESCRIBED = "Drawing";
const TOOLS = [
  { id: "pen", label: "Pen", icon: Pen },
  { id: "marker", label: "Marker", icon: Highlighter },
  { id: "eraser", label: "Eraser", icon: Eraser },
] as const;
const COLOURS = { pen: SCENE_PALETTE, marker: SCENE_HIGHLIGHTS };
const WIDTHS = {
  pen: [0.75, 1.5, 3],
  marker: [3, 5, 9],
};
const WIDTH_NAMES = ["Thin", "Medium", "Thick"];
/** As tall as they look in the row. */
const DOTS = [4, 8, 14];

/** The drawing surface. Give it a drawing to change that one. */
export function DrawingDialog({
  drawing,
  alt = "",
  onSave,
  onClose,
}: {
  drawing?: Drawing | undefined;
  alt?: string | undefined;
  /** The picture, unless only its description changed. A rejection keeps the drawing open. */
  onSave: (file: File | undefined, alt: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const id = useId();
  const account = useSavingAccount();
  const [first] = useState(() => drawing?.strokes ?? []);
  const [history, setHistory] = useState(() => startHistory(first));
  const [paper, setPaper] = useState(() => drawing && paperOf(drawing));
  const [described] = useState(alt === UNDESCRIBED ? "" : alt);
  const [description, setDescription] = useState(described);
  const [tool, setTool] = useState<Brush["tool"]>("pen");
  /** The eraser keeps showing the colours of what was used before it. */
  const [ink, setInk] = useState<"pen" | "marker">("pen");
  const [colours, setColours] = useState<Record<"pen" | "marker", string>>({
    pen: COLOURS.pen[0].hex,
    marker: COLOURS.marker[0].hex,
  });
  const [widths, setWidths] = useState({ pen: 1, marker: 1 });
  const [pen, setPen] = useState(false);
  const [fingers, setFingers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; file?: File | undefined }>();
  const [asking, setAsking] = useState(false);
  const [said, say] = useState("");
  const strokes = history.now;
  const changed = strokes !== first;
  const unsaved = changed || description.trim() !== described.trim();
  const close = () => {
    if (!unsaved) onClose();
    else setAsking((open) => !open);
  };
  const copy = problem?.file;
  useEffect(() => (unsaved ? warnBeforeLeaving() : undefined), [unsaved]);
  const step = (move: typeof undone, message: string) => {
    if (busy || move(history) === history) return;
    setHistory(move);
    setProblem(undefined);
    say(message);
  };
  const save = async () => {
    if (busy || !strokes.length || !paper) return;
    if (!unsaved && drawing) return onClose();
    setBusy(true);
    setProblem(undefined);
    // Keep the editable PNG available for download or retry if only the upload failed.
    let file = copy;
    try {
      if (changed && !file) file = await drawingFile({ ...paper, strokes });
      await onSave(file, description.trim() || UNDESCRIBED);
      onClose();
    } catch (error) {
      setProblem({
        message: accessDenied(error)
          ? "You don't have access. Your drawing is still here."
          : "Couldn't save your drawing. It’s still here. Try again.",
        file,
      });
      setBusy(false);
    }
  };
  const count = `${strokes.length} ${strokes.length === 1 ? "stroke" : "strokes"}`;
  return (
    <Dialog
      open
      backLayer
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="notes-drawing"
        data-undo-scope="native"
        showCloseButton={false}
        // A hand that slips off the paper must not close it.
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          // The first tool: a description field would bring up a phone's keyboard over the paper.
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
            ?.focus();
        }}
        onKeyDown={(event) => {
          if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
          // In the description, it takes back what was typed there.
          if (event.target instanceof HTMLInputElement) return;
          const key = event.key.toLowerCase();
          const again = key === "y" || (key === "z" && event.shiftKey);
          if (!again && key !== "z") return;
          event.preventDefault();
          if (again) step(redone, "Put back");
          else step(undone, "Undone");
        }}
      >
        <div className="notes-drawing-bar">
          <Button variant="ghost" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <DialogTitle>{drawing ? "Change drawing" : "New drawing"}</DialogTitle>
          <IconButton
            label="Undo"
            variant="ghost"
            disabled={busy || !history.past.length}
            onClick={() => step(undone, "Undone")}
          >
            <Undo2 size={18} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Redo"
            variant="ghost"
            disabled={busy || !history.future.length}
            onClick={() => step(redone, "Put back")}
          >
            <Redo2 size={18} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Clear the drawing"
            variant="ghost"
            disabled={busy || !strokes.length}
            onClick={() => {
              setHistory(drawn(history, []));
              setProblem(undefined);
              say("Cleared. Undo brings it back.");
            }}
          >
            <Trash2 size={18} aria-hidden="true" />
          </IconButton>
          <Button
            disabled={busy || !strokes.length || !paper}
            onMouseDown={(event) => {
              // Keep the button in place while the phone keyboard is open.
              if (document.documentElement.hasAttribute("data-phone-keyboard"))
                event.preventDefault();
            }}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Done"}
          </Button>
        </div>
        <DialogDescription className="sr-only">
          The paper needs a finger, a pen or a mouse. Without one, you can undo, redo, clear and
          describe the drawing here, or write in the note instead.
        </DialogDescription>
        <DrawingSurface
          strokes={strokes}
          paper={paper}
          brush={{ tool, colour: colours[ink], width: WIDTHS[ink][widths[ink]] as number }}
          label={`Paper, ${strokes.length ? count : "empty"}`}
          disabled={busy}
          fingers={fingers}
          onPaper={(size) => setPaper((known) => known ?? size)}
          onPen={() => {
            if (pen) return;
            setPen(true);
            setFingers(false);
          }}
          onFull={() =>
            setProblem({ message: "This drawing is full. Save it, and go on in another one." })
          }
          onDrawn={(next, erased) => {
            setHistory(drawn(history, next));
            setProblem(undefined);
            if (erased) say("Erased");
          }}
        />
        <p className="sr-only" aria-live="polite">
          {said}
        </p>
        {problem && (
          <div role="alert">
            {problem.message}{" "}
            {copy && (
              <Button variant="outline" onClick={() => downloadBlob(copy.name, copy, account)}>
                Save drawing as a file
              </Button>
            )}
          </div>
        )}
        <div className="notes-drawing-tools">
          <ToggleGroup
            type="single"
            aria-label="Tool"
            value={tool}
            disabled={busy}
            onValueChange={(value) => {
              if (!value) return;
              setTool(value as Brush["tool"]);
              if (value !== "eraser") setInk(value as typeof ink);
            }}
          >
            {TOOLS.map(({ id, label, icon: Icon }) => (
              <ToggleGroupItem key={id} value={id} aria-label={label} title={label}>
                <Icon aria-hidden="true" />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup
            type="single"
            aria-label="Width"
            value={String(widths[ink])}
            disabled={busy || tool === "eraser"}
            onValueChange={(value) => {
              if (value) setWidths({ ...widths, [ink]: Number(value) });
            }}
          >
            {WIDTH_NAMES.map((name, index) => (
              <ToggleGroupItem key={name} value={String(index)} aria-label={name} title={name}>
                <span
                  aria-hidden="true"
                  className="notes-drawing-dot"
                  style={{ width: DOTS[index], height: DOTS[index] }}
                />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup
            type="single"
            aria-label="Colour"
            value={colours[ink]}
            disabled={busy || tool === "eraser"}
            onValueChange={(value) => {
              if (value) setColours({ ...colours, [ink]: value });
            }}
          >
            {COLOURS[ink].map(({ name, hex }) => (
              <ToggleGroupItem key={hex} value={hex} aria-label={name} title={name}>
                <span
                  aria-hidden="true"
                  className="notes-drawing-colour"
                  style={{ background: hex }}
                />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {pen && (
            <Button
              variant="outline"
              size="sm"
              aria-pressed={fingers}
              disabled={busy}
              onClick={() => setFingers(!fingers)}
            >
              <Hand size={16} aria-hidden="true" />
              Draw with fingers
            </Button>
          )}
        </div>
        <label className="notes-drawing-description" htmlFor={id}>
          Describe it for people who can't see it
          <Input
            id={id}
            disabled={busy}
            maxLength={1000}
            placeholder="A map to the cabin"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {drawing ? "Discard your changes to this drawing?" : "Discard this drawing?"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {drawing && "The original drawing will stay in your note. "}
                Discarding your changes can't be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onClose}>
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
