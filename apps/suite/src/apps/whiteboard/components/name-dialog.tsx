// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Dialog, DialogContent, DialogFooter, DialogTitle, Input } from "@jeswr/suite-ui";
import { useState } from "react";

/** Asks for a board's name, for a new board or a rename. */
export function NameDialog({
  heading,
  action,
  initial = "",
  onSave,
  onClose,
}: {
  heading: string;
  action: string;
  initial?: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{heading}</DialogTitle>
        <form
          className="wb-name-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            onSave(name.trim());
            onClose();
          }}
        >
          <label htmlFor="wb-name">Board name</label>
          <Input
            id="wb-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            placeholder="Team plan"
            autoFocus
            required
          />
          <DialogFooter>
            <Button type="submit">{action}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
