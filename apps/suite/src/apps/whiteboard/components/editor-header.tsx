// AUTHORED-BY GPT-6.3 Astra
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
import { ArrowLeft, ChevronDown, Ellipsis, MessageSquare, Play, Share2 } from "lucide-react";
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
  onFind,
  onShow,
  onPrint,
  onCopyPicture,
  onOnlySelected,
  onShare,
  readOnly,
  canComment,
  selected,
  onlySelected,
  comments,
  listing,
  onListing,
  canVote,
  lastVote,
  onVote,
  onResult,
  hasVersions,
  onVersions,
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
  onFind: () => void;
  onShow: () => void;
  onPrint: () => void;
  onCopyPicture: () => void;
  onOnlySelected: (only: boolean) => void;
  /** Absent while the board has no address, or can't be shared from here. */
  onShare: (() => void) | undefined;
  readOnly: boolean;
  canComment: boolean;
  selected: boolean;
  onlySelected: boolean;
  /** How many comments are not resolved. */
  comments: number;
  listing: boolean;
  onListing: (listing: boolean) => void;
  canVote: boolean;
  /** The last vote that ended, if there has been one. */
  lastVote: string | undefined;
  onVote: () => void;
  onResult: (id: string) => void;
  hasVersions: boolean;
  onVersions: () => void;
}) {
  const phone = usePhone();
  const failed = status === "error" || status === "conflict";
  const [everFailed, setEverFailed] = useState(false);
  if (failed && !everFailed) setEverFailed(true);
  const trouble = failed ? SAVE_TEXT[status] : everFailed && status === "saved" ? "Saved" : "";
  const exports = (
    <>
      {selected && (
        <DropdownMenuCheckboxItem
          checked={onlySelected}
          onCheckedChange={onOnlySelected}
          // Stays open, as what to export comes next.
          onSelect={(event) => event.preventDefault()}
        >
          Only the selected shapes
        </DropdownMenuCheckboxItem>
      )}
      <DropdownMenuItem onSelect={onCopyPicture}>Copy as a picture</DropdownMenuItem>
      {EXPORTS.map(({ format, label }) => (
        <DropdownMenuItem key={format} onSelect={() => onExport(format)}>
          {label}
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem onSelect={onPrint}>Print…</DropdownMenuItem>
    </>
  );
  return (
    <div className="wb-head" data-undo-scope="native">
      <IconButton label="All boards" variant="ghost" onClick={onBack}>
        <ArrowLeft className="suite-rtl-mirror" size={19} aria-hidden="true" />
      </IconButton>
      <div className={readOnly ? "wb-read-title" : "wb-write-title"}>
        <BoardTitle title={title} onRename={onRename} />
        <span className="wb-save" data-state={readOnly ? "readonly" : status}>
          {readOnly ? (canComment ? "Can comment" : "View only") : SAVE_TEXT[status]}
        </span>
      </div>
      {/* Every pause saves, so only trouble is read out, and the end of it. */}
      <span role="status" className="wb-hidden">
        {trouble}
      </span>
      {status === "error" && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry save
        </Button>
      )}
      <span className="wb-space" />
      {!phone && (
        <IconButton label="Show the board, section by section" variant="ghost" onClick={onShow}>
          <Play size={18} aria-hidden="true" />
        </IconButton>
      )}
      {!phone && (
        <IconButton
          label={comments ? `Comments (${comments})` : "Comments"}
          aria-pressed={listing}
          variant="ghost"
          onClick={() => onListing(!listing)}
        >
          <MessageSquare size={18} aria-hidden="true" />
        </IconButton>
      )}
      {onShare && !phone && (
        <IconButton label="Share" variant="ghost" onClick={onShare}>
          <Share2 size={18} aria-hidden="true" />
        </IconButton>
      )}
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
              <DropdownMenuItem onSelect={() => onListing(true)}>
                {comments ? `Comments (${comments})` : "Comments"}
              </DropdownMenuItem>
              {onShare && <DropdownMenuItem onSelect={onShare}>Share…</DropdownMenuItem>}
              <DropdownMenuItem onSelect={onShow}>Show the board</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Export</DropdownMenuLabel>
              {exports}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={onFind}>
            Find on this board<DropdownMenuShortcut>Ctrl F</DropdownMenuShortcut>
          </DropdownMenuItem>
          {hasVersions && (
            <DropdownMenuItem onSelect={onVersions}>Version history…</DropdownMenuItem>
          )}
          {canVote && <DropdownMenuItem onSelect={onVote}>Start a vote…</DropdownMenuItem>}
          {lastVote && (
            <DropdownMenuItem onSelect={() => onResult(lastVote)}>
              Result of the last vote
            </DropdownMenuItem>
          )}
          {!readOnly && (
            <>
              <DropdownMenuItem onSelect={onImage}>Add an image…</DropdownMenuItem>
              <DropdownMenuItem onSelect={onPaste}>
                Paste shapes<DropdownMenuShortcut>Ctrl V</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onSelectAll}>
                Select all<DropdownMenuShortcut>Ctrl A</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          )}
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
          <DropdownMenuCheckboxItem
            checked={preferences.comments}
            onCheckedChange={(shown) => onPreferences({ ...preferences, comments: shown })}
          >
            Show comments
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={preferences.pen}
            onCheckedChange={(pen) => onPreferences({ ...preferences, pen })}
          >
            Draw with a pen only
          </DropdownMenuCheckboxItem>
          {!readOnly && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Board colour</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={background} onValueChange={onBackground}>
                {BACKGROUNDS.map(({ name, hex }) => (
                  <DropdownMenuRadioItem key={hex} value={hex}>
                    {name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onHelp}>
            Keyboard shortcuts<DropdownMenuShortcut>?</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});
