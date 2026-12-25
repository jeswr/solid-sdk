// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, formatBytes, IconButton } from "@jeswr/suite-ui";
import { FileText, Upload, X } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { type ChosenFiles, chooseFile, fileKinds, fileName, refusal } from "../lib/files";
import type { FieldDescriptor } from "../lib/questions";

/** Choose files, or drop them here. They stay on the device until the answer is sent. */
export function FileAnswer({
  field,
  value,
  chosen,
  change,
  id,
  labelId,
  describedBy,
  invalid,
  disabled,
}: {
  field: FieldDescriptor;
  value: string | string[] | undefined;
  chosen: ChosenFiles;
  change: (value: string[]) => void;
  id: string;
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const last = useRef<HTMLButtonElement>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const kind = field.files ?? "any";
  const most = field.maxCount ?? 1;
  const tokens = Array.isArray(value) ? value : [];
  const full = tokens.length >= most;
  const add = (files: readonly File[]) => {
    const problems: string[] = [];
    const next = [...tokens];
    for (const file of files) {
      const problem =
        refusal(kind, file) ??
        (next.length >= most
          ? `“${fileName(file.name)}” wasn't added: ${most === 1 ? "one file is" : `${most} files are`} the most.`
          : undefined);
      if (problem) problems.push(problem);
      else next.push(chooseFile(chosen, file));
    }
    setRefused(problems);
    if (next.length === tokens.length) return;
    change(next);
    // The button is switched off now, and would take the keyboard's place on the page with it.
    if (next.length >= most) requestAnimationFrame(() => last.current?.focus());
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!disabled) add([...event.dataTransfer.files]);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra; the button does the same
    <div
      className="fm-files"
      data-over={over || undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <input
        ref={picker}
        type="file"
        hidden
        data-testid={`files-${field.key}`}
        multiple={most > 1}
        accept={fileKinds[kind].accept}
        onChange={(event) => {
          add([...(event.target.files ?? [])]);
          // Choosing the same file again, after removing it, has to count as a change.
          event.target.value = "";
        }}
      />
      {tokens.length > 0 && (
        <ul aria-label="Files to send">
          {tokens.map((token, index) => {
            const file = chosen.get(token);
            const name = fileName(file?.name ?? "");
            return (
              <li key={token}>
                <FileText aria-hidden="true" size={18} />
                <span className="fm-file-name">
                  <bdi>{name}</bdi> <span className="fm-muted">{formatBytes(file?.size ?? 0)}</span>
                </span>
                <IconButton
                  ref={index === tokens.length - 1 ? last : undefined}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  label={`Remove ${name}`}
                  disabled={disabled}
                  onClick={() => {
                    chosen.delete(token);
                    change(tokens.filter((one) => one !== token));
                    requestAnimationFrame(() => button.current?.focus());
                  }}
                >
                  <X />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      <div className="fm-actions">
        <Button
          ref={button}
          id={id}
          type="button"
          variant="outline"
          disabled={disabled || full}
          aria-labelledby={`${labelId} ${id}`}
          aria-describedby={[describedBy, `${id}-limits`].filter(Boolean).join(" ")}
          aria-invalid={invalid}
          onClick={() => picker.current?.click()}
        >
          <Upload aria-hidden="true" />{" "}
          {tokens.length ? "Add another file" : most === 1 ? "Choose a file" : "Choose files"}
        </Button>
        <span id={`${id}-limits`} className="fm-muted">
          {[
            fileKinds[kind].name,
            most === 1 ? "one file" : `up to ${most} files`,
            most === 1 ? "10 MB at most" : "10 MB at most each",
          ].join(", ")}
        </span>
      </div>
      <div role="alert">
        {refused.map((problem) => (
          <p key={problem} className="fm-problem">
            {problem}
          </p>
        ))}
      </div>
    </div>
  );
}
