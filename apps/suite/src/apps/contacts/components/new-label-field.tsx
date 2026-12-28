// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useRef } from "react";

/** Names a label for the contact being edited. Enter adds it, and leaves the form open. */
export function NewLabelField({
  name,
  error,
  onChange,
  onAdd,
}: {
  name: string;
  error: string;
  onChange(name: string): void;
  onAdd(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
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
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || !name.trim()) return;
            event.preventDefault();
            onAdd();
          }}
          onBlur={onAdd}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "con-new-label-error" : undefined}
        />
        <Button
          type="button"
          variant="outline"
          // Leaving the field would add the label first, and move this button.
          onMouseDown={(event) => {
            if (event.button === 0 && name.trim()) event.preventDefault();
          }}
          onClick={() => {
            onAdd();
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
