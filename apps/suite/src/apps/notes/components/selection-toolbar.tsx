// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Toolbar,
  type ToolbarAction,
} from "@jeswr/suite-ui";
import { useLayoutEffect, useRef, useState } from "react";
import { bulkActionLabels, bulkNeedsConnection, notesBulkActions } from "../lib/bulk";
import type { StoredNote } from "../lib/model/store";
import { useNotesContext } from "../state/notes-context";
import type { useNotesSelection } from "../state/use-notes-selection";
import { ColourPicker, ConfirmDialog } from "./controls";

export function NotesSelectionToolbar({
  state,
  moveBy,
  onUnmountWithFocus,
}: {
  state: ReturnType<typeof useNotesSelection>;
  /**
   * Moves one card among its neighbours, where the list can be rearranged. Touch screens show no
   * actions on the cards themselves, so this is their way to do it.
   */
  moveBy?: ((url: string, step: 1 | -1) => void) | undefined;
  /** Called when the toolbar unmounts while focus is inside it, so the page can take focus. */
  onUnmountWithFocus?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const unmounted = useRef(onUnmountWithFocus);
  unmounted.current = onUnmountWithFocus;
  // A layout cleanup runs before the toolbar's nodes leave the document, so focus is still inside.
  useLayoutEffect(() => {
    const node = root.current;
    return () => {
      if (node?.contains(document.activeElement)) unmounted.current?.();
    };
  }, []);
  const { selected, selection, busy, run, online } = state;
  const { prefs, labels = [] } = useNotesContext();
  const colours = selected.map((note) => prefs.colours[note.url] ?? "default");
  const commonColour = colours.every((colour) => colour === colours[0]) ? colours[0] : undefined;
  const [picker, setPicker] = useState<"colour" | "labels">();
  const [label, setLabel] = useState("");
  const [deleting, setDeleting] = useState(false);
  const actions: ToolbarAction[] = [
    { id: "clear", label: "Clear selection", disabled: busy, onSelect: selection.clear },
    ...(state.all
      ? []
      : [{ id: "all", label: "Select all", disabled: busy, onSelect: state.selectAll }]),
    ...notesBulkActions(selected)
      .filter((type) => type !== "removeLabel")
      .map((type) => ({
        id: type,
        label: type === "addLabel" ? "Labels" : bulkActionLabels[type],
        disabled: busy || (!online && bulkNeedsConnection(type)),
        onSelect: () => {
          if (type === "colour") setPicker("colour");
          else if (type === "addLabel") setPicker("labels");
          else if (type === "deleteForever") setDeleting(true);
          else void run({ type });
        },
      })),
    ...(moveBy && selected.length === 1
      ? ([
          ["Move earlier", -1],
          ["Move later", 1],
        ] as const)
      : []
    ).map(([name, step]) => ({
      id: name,
      label: name,
      disabled: busy,
      onSelect: () => moveBy?.((selected[0] as StoredNote).url, step),
    })),
  ];
  return (
    <div className="notes-selection-heading" ref={root}>
      <h1 data-page-title="off">{selected.length} selected</h1>
      <Toolbar label="Selected notes" actions={actions} />
      {!online && (
        <p role="status">
          You're offline. Changes are saved on this device and made in your notes when you're back
          online. Deleting forever needs a connection.
        </p>
      )}
      {!notesBulkActions(selected).length && (
        <p role="status">Read-only or pending notes cannot be changed together.</p>
      )}
      {picker && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPicker(undefined);
          }}
        >
          <DialogContent className="notes-bulk-picker">
            <DialogTitle>
              {picker === "colour" ? "Colour selected notes" : "Label selected notes"}
            </DialogTitle>
            <DialogDescription>Apply to {selected.length} selected notes.</DialogDescription>
            {picker === "colour" ? (
              <ColourPicker
                value={commonColour}
                disabled={busy}
                onChange={(value) => {
                  setPicker(undefined);
                  void run({ type: "colour", value });
                }}
              />
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (label.trim()) {
                    setPicker(undefined);
                    void run({ type: "addLabel", label: label.trim() });
                  }
                }}
              >
                <Input
                  dir="auto"
                  aria-label="Label name"
                  list="notes-bulk-labels"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                />
                <datalist id="notes-bulk-labels">
                  {labels.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <Button type="submit" disabled={busy || !label.trim()}>
                  Add label
                </Button>
                <Button
                  type="button"
                  disabled={busy || !label.trim()}
                  onClick={() => {
                    setPicker(undefined);
                    void run({ type: "removeLabel", label: label.trim() });
                  }}
                >
                  Remove label
                </Button>
              </form>
            )}
          </DialogContent>
        </Dialog>
      )}
      {deleting && (
        <ConfirmDialog
          permanent
          title="Delete forever"
          description={`Permanently delete ${selected.length} selected notes? This cannot be undone.`}
          close={() => setDeleting(false)}
          confirm={() => run({ type: "deleteForever" })}
        />
      )}
    </div>
  );
}
