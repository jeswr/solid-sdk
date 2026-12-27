// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { isStarredName } from "../state/data";

/** Names a label for the contact being edited. Enter adds it, and leaves the form open. */
export function NewLabelField({ onAdd }: { onAdd(name: string): void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const add = () => {
    const label = name.trim();
    if (label && isStarredName(label)) {
      setError("Use the star on their card for this.");
      return;
    }
    if (label) onAdd(label);
    setName("");
  };
  return (
    <div className="con-field">
      <label htmlFor="con-new-label">New label</label>
      <div className="con-point-row">
        <Input
          dir="auto"
          id="con-new-label"
          ref={input}
          value={name}
          maxLength={80}
          autoComplete="off"
          placeholder="Family, Work…"
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || !name.trim()) return;
            event.preventDefault();
            add();
          }}
          // What is typed here counts when the form is saved straight away.
          onBlur={add}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "con-new-label-error" : undefined}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            add();
            input.current?.focus();
          }}
        >
          <Plus size={16} aria-hidden="true" />
          Add label
        </Button>
      </div>
      {error && (
        <p id="con-new-label-error" role="alert" className="con-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
