// AUTHORED-BY GPT-6.3 Astra
"use client";
import { contrast, inkOnHighlight, isColour, TEXT_COLOURS } from "@jeswr/solid-slides";
import {
  Button,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { Check, Highlighter, PaintbrushVertical, RemoveFormatting, Type } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

type Kind = "textColour" | "highlight";
const COLUMNS = 6;
const SHADES = Object.entries(TEXT_COLOURS);

/** Keep the colour choices a single tab stop. */
function move(event: KeyboardEvent<HTMLDivElement>) {
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  const to: Record<string, number> = {
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    ArrowUp: current - COLUMNS,
    ArrowDown: current + COLUMNS,
    Home: 0,
    End: buttons.length - 1,
  };
  const next = to[event.key];
  if (next === undefined) return;
  event.preventDefault();
  buttons[next]?.focus();
}

function Choices({
  ink,
  highlight,
  kind,
  paper,
  choose,
}: {
  ink: string | undefined;
  highlight: string | undefined;
  kind: Kind;
  paper: string;
  choose: (colour?: string) => void;
}) {
  const background = kind === "highlight";
  const current = background ? highlight : ink;
  const value = current?.toLowerCase();
  const start =
    isColour(value) && SHADES.some(([, hex]) => hex === value)
      ? value
      : background
        ? TEXT_COLOURS.Yellow
        : TEXT_COLOURS.Blue;
  const [focus, setFocus] = useState(start);
  const [custom, setCustom] = useState(isColour(value) ? value : start);
  const [preview, setPreview] = useState<string | undefined>();
  const hex = custom.startsWith("#") ? custom : `#${custom}`;
  const shade = preview ?? hex;
  const words = background ? ink : shade;
  const ground = background ? shade : (highlight ?? paper);
  const faint = isColour(words) && isColour(ground) && contrast(words, ground) < 4.5;
  const hint = useId();
  return (
    <>
      <div className="sld-ink-heading">
        <strong>{background ? "Highlight colour" : "Text colour"}</strong>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={!current}
          onClick={() => choose()}
        >
          <RemoveFormatting aria-hidden="true" size={16} />
          {background ? "No highlight" : "Automatic"}
        </Button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: the group lays out colour buttons as a grid. */}
      <div
        role="group"
        aria-label="Colours"
        className="sld-inks"
        onKeyDown={move}
        onMouseLeave={() => setPreview(undefined)}
        onBlur={() => setPreview(undefined)}
      >
        {SHADES.map(([name, colour]) => (
          <button
            key={colour}
            type="button"
            aria-label={name}
            title={name}
            tabIndex={focus === colour ? 0 : -1}
            aria-pressed={value === colour}
            className="sld-swatch"
            style={{ backgroundColor: colour, color: inkOnHighlight(colour) }}
            onFocus={() => {
              setFocus(colour);
              setPreview(colour);
            }}
            onMouseEnter={() => setPreview(colour)}
            onClick={() => choose(colour)}
          >
            {value === colour && <Check aria-hidden="true" size={18} />}
          </button>
        ))}
      </div>
      <form
        className="sld-ink-custom"
        onSubmit={(event) => {
          event.preventDefault();
          if (isColour(hex)) choose(hex.toLowerCase());
        }}
      >
        <label className="sld-ink-picker">
          <PaintbrushVertical aria-hidden="true" size={17} />
          <span style={{ backgroundColor: isColour(hex) ? hex : undefined }} />
          <input
            type="color"
            aria-label="Choose a custom colour"
            value={isColour(hex) ? hex : start}
            onChange={(event) => setCustom(event.target.value)}
          />
        </label>
        <Input
          aria-label="Hex colour"
          aria-invalid={!isColour(hex)}
          aria-describedby={hint}
          spellCheck={false}
          autoComplete="off"
          value={custom}
          onChange={(event) => setCustom(event.target.value.trim())}
        />
        <Button type="submit" size="sm" disabled={!isColour(hex)}>
          Use colour
        </Button>
      </form>
      <p className="sld-ink-note" id={hint} role="status">
        {!isColour(hex)
          ? `Use six digits, such as ${TEXT_COLOURS.Blue}.`
          : faint
            ? "Low contrast. Try another shade."
            : (SHADES.find(([, hex]) => hex === shade)?.[0] ?? "Custom colour")}
      </p>
    </>
  );
}

export function TextColourTool({
  editor,
  kind,
  ink,
  highlight,
  paper,
}: {
  editor: Editor | null;
  kind: Kind;
  ink: string | undefined;
  highlight: string | undefined;
  paper: string;
}) {
  const [opened, setOpened] = useState<Editor | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const back = useRef(true);
  const background = kind === "highlight";
  const Icon = background ? Highlighter : Type;
  const title = background ? "Highlight colour" : "Text colour";
  const value = background ? highlight : ink;
  const description = useId();
  const choose = (colour?: string) => {
    if (!editor || editor.isDestroyed) return;
    const chain = editor.chain().setMeta("sld-step", true);
    if (colour) chain.setMark(kind, { colour });
    else chain.unsetMark(kind);
    chain.run();
    // Return the selection during the click. The next keystroke can arrive before
    // the popover's deferred focus restoration, particularly on a fast keyboard.
    back.current = false;
    setOpened(null);
    editor.view.focus();
  };
  return (
    <Popover
      open={!!editor && opened === editor}
      onOpenChange={(open) => setOpened(open ? editor : null)}
    >
      <PopoverTrigger asChild>
        <IconButton
          label={title}
          variant="ghost"
          size="icon-sm"
          disabled={!editor}
          data-sld-ink={kind}
          aria-keyshortcuts={background ? undefined : "Alt+F10"}
          aria-describedby={description}
          onMouseDown={(event) => event.preventDefault()}
        >
          <span
            className="sld-colour"
            style={{ color: isColour(value) ? value : undefined }}
            data-none={!value || undefined}
            data-mixed={value === "mixed" || undefined}
          >
            <Icon size={16} aria-hidden="true" />
          </span>
          <span id={description} className="sr-only">
            {value === "mixed"
              ? "Mixed colours"
              : (SHADES.find(([, hex]) => hex === value)?.[0] ??
                value ??
                (background ? "No highlight" : "Automatic"))}
          </span>
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        className="sld-ink-popover"
        aria-label={title}
        collisionPadding={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          back.current = true;
          panel.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
        }}
        onInteractOutside={() => {
          back.current = false;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (back.current && editor && !editor.isDestroyed) editor.view.focus();
        }}
      >
        <Choices ink={ink} highlight={highlight} paper={paper} kind={kind} choose={choose} />
      </PopoverContent>
    </Popover>
  );
}
