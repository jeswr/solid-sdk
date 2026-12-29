// AUTHORED-BY Claude Opus 5.6
"use client";
import { FileUp } from "lucide-react";
import { useId, useState } from "react";

/** One place to drop a file or choose it: a single control for pointer, touch and keyboard. */
export function DropFile({
  title,
  hint,
  accept,
  disabled = false,
  onFiles,
}: {
  title: string;
  hint?: string;
  accept?: string;
  disabled?: boolean;
  onFiles: (files: readonly File[]) => void;
}) {
  const id = useId();
  const [dragging, setDragging] = useState(false);
  return (
    <label
      className="hm-connect-drop"
      htmlFor={id}
      data-dragging={dragging || undefined}
      aria-disabled={disabled || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(!disabled);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const files = [...event.dataTransfer.files];
        if (files.length && !disabled) onFiles(files);
      }}
    >
      <FileUp aria-hidden="true" size={24} />
      <span className="hm-connect-drop-title">{title}</span>
      <span className="hm-connect-button" data-drop-button="">
        Choose a file
      </span>
      {hint && <span className="hm-connect-drop-hint">{hint}</span>}
      <input
        className="hm-connect-sr-only"
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Choosing the same file again must count as a new choice.
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}
