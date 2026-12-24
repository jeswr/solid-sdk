// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { ArrowLeft, ChevronDown, Ellipsis } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { BACKGROUNDS } from "../lib/palette";
import type { CanvasPreferences } from "../lib/preferences";
import type { SaveState } from "../state/autosave";
import { usePhone } from "./use-phone";

const SAVE_TEXT: Record<SaveState, string> = {
  saved: "Saved",
  pending: "Unsaved changes",
  saving: "Saving…",
  error: "Kept in this browser",
  conflict: "Changed in another tab",
};
export type ExportFormat = "excalidraw" | "svg" | "png";
const EXPORTS: readonly { format: ExportFormat; label: string }[] = [
  { format: "png", label: "Picture (PNG)" },
  { format: "svg", label: "Drawing (SVG)" },
  { format: "excalidraw", label: "Excalidraw file" },
];
function BoardTitle({
  title,
  onRename,
}: {
  title: string;
  onRename: ((title: string) => void) | undefined;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useLayoutEffect(() => {
    if (draft === null && back.current) button.current?.focus();
    back.current = false;
  }, [draft]);
  // Read when the header goes away with a name still being typed.
  const pending = useRef<() => void>(() => {});
  pending.current = () => {
    const next = draft?.trim();
    if (next && next !== title) onRename?.(next);
  };
  useLayoutEffect(() => () => pending.current(), []);
  if (draft === null)
    return (
      <h1 className="wb-title">
        <button
          ref={button}
          type="button"
          disabled={!onRename}
          title={onRename ? "Rename" : undefined}
          onClick={() => setDraft(title)}
        >
          {title}
        </button>
      </h1>
    );
  const finish = (save: boolean) => {
    if (save) pending.current();
    pending.current = () => {};
    setDraft(null);
  };
  return (
    <Input
      className="wb-title-input"
      aria-label="Board name"
      value={draft}
      maxLength={200}
      autoFocus
      onFocus={(event) => event.target.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !["Enter", "Escape"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        back.current = true;
        finish(event.key === "Enter");
      }}
    />
  );
}
/** The open board's name, whether it is saved, and what can be done with the whole board. */
export const EditorHeader = memo(function EditorHeader({
  title,
  status,
  preferences,
  background,
  onBack,
  onRename,
  onRetry,
  onExport,
  onImage,
  onPaste,
  onSelectAll,
  onPreferences,
  onBackground,
  onHelp,
}: {
  title: string;
  status: SaveState;
  preferences: CanvasPreferences;
  background: string;
  onBack: () => void;
  onRename: ((title: string) => void) | undefined;
  onRetry: () => void;
  onExport: (format: ExportFormat) => void;
  onImage: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onPreferences: (preferences: CanvasPreferences) => void;
  onBackground: (colour: string) => void;
  onHelp: () => void;
}) {
  const phone = usePhone();
  const exports = EXPORTS.map(({ format, label }) => (
    <DropdownMenuItem key={format} onSelect={() => onExport(format)}>
      {label}
    </DropdownMenuItem>
  ));
  return (
    <div className="wb-head" data-undo-scope="native">
      <IconButton label="All boards" variant="ghost" onClick={onBack}>
        <ArrowLeft size={19} aria-hidden="true" />
      </IconButton>
      <BoardTitle title={title} onRename={onRename} />
      <span role="status" className="wb-save" data-state={status}>
        {SAVE_TEXT[status]}
      </span>
      {status === "error" && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry save
        </Button>
      )}
      <span className="wb-space" />
      {!phone && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              Export
              <ChevronDown size={15} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{exports}</DropdownMenuContent>
        </DropdownMenu>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Board menu" variant="ghost">
            <Ellipsis size={19} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="wb-menu">
          {phone && (
            <>
              <DropdownMenuLabel>Export</DropdownMenuLabel>
              {exports}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={onImage}>Add an image…</DropdownMenuItem>
          <DropdownMenuItem onSelect={onPaste}>
            Paste shapes<DropdownMenuShortcut>Ctrl V</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSelectAll}>
            Select all<DropdownMenuShortcut>Ctrl A</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={preferences.grid}
            onCheckedChange={(grid) => onPreferences({ ...preferences, grid })}
          >
            Show dotted grid
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={preferences.snap}
            onCheckedChange={(snap) => onPreferences({ ...preferences, snap })}
          >
            Line up with other shapes
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Board colour</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={background} onValueChange={onBackground}>
            {BACKGROUNDS.map(({ name, hex }) => (
              <DropdownMenuRadioItem key={hex} value={hex}>
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onHelp}>
            Keyboard shortcuts<DropdownMenuShortcut>?</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});
