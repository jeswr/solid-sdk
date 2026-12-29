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
import { STARRED_LABEL } from "../state/data";

/** Names a new label, or renames one. Mount it to open it, so each use starts afresh. */
export function LabelDialog({
  title,
  initial = "",
  taken = [],
  onSave,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  initial?: string;
  /** Names of other labels, which can't be used again. */
  taken?: readonly string[];
  onSave(name: string): void;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  const field = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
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
            // Starred is a label too, which its own view and buttons look after.
            const same = [...taken, STARRED_LABEL].find(
              (label) => label.toLocaleLowerCase() === next.toLocaleLowerCase(),
            );
            if (same !== undefined) {
              setError(`You already have a label called ${same}.`);
              return;
            }
            onClose();
            if (next !== initial) onSave(next);
          }}
        >
          <label htmlFor={field}>Label name</label>
          <Input
            dir="auto"
            id={field}
            autoFocus
            autoComplete="off"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            maxLength={80}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${field}-error` : undefined}
          />
          {error && (
            <p id={`${field}-error`} className="con-field-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={!name.trim()}>
            Save label
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
