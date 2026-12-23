// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { useId, useState } from "react";

/** Names a new label, or renames one. Mount it to open it, so each use starts afresh. */
export function LabelDialog({
  title,
  initial = "",
  onSave,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  initial?: string;
  onSave(name: string): void;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  const field = useId();
  const [name, setName] = useState(initial);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Labels group contacts, such as Family or Work.</DialogDescription>
        <form
          className="con-label-form"
          onSubmit={(event) => {
            event.preventDefault();
            // Portalled, but still inside its opener's React tree.
            event.stopPropagation();
            const next = name.trim();
            if (!next) return;
            onClose();
            if (next !== initial) onSave(next);
          }}
        >
          <label htmlFor={field}>Label name</label>
          <Input
            id={field}
            autoFocus
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            required
          />
          <Button type="submit" disabled={!name.trim()}>
            Save label
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
