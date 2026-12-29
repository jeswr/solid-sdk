// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck, Slide } from "@jeswr/solid-slides";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Separator,
} from "@jeswr/suite-ui";
import { type Editor, useEditorState } from "@tiptap/react";
import {
  Bold,
  ChartColumn,
  ChevronDown,
  ImagePlus,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  type LucideIcon,
  MoreHorizontal,
  Palette,
  Plus,
  Redo2,
  Strikethrough,
  Table2,
  Type,
  Undo2,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { deckPalette } from "../lib/design";
import type { Shape } from "../lib/objects";
import {
  insertTable,
  linkAddress,
  setLink,
  setTextStyle,
  TABLE_ACTIONS,
  TEXT_STYLES,
  type TextStyle,
  textStyle,
} from "../lib/text/formatting";
import { AnimateTool } from "./animate-tool";
import { type SlideActions, slidesLabel } from "./filmstrip";
import { ObjectTools, ShapeTool } from "./object-tools";
import { shortcutKeys } from "./shortcut-keys";
import {
  AccentChoices,
  FontChoices,
  LayoutChoices,
  type LookChange,
  ThemeChoices,
  TransitionChoice,
} from "./slide-choices";
import type { ObjectEditing } from "./use-objects";

/** Pressing a toolbar button leaves the cursor where it is in the text. */
const keepCursor = (event: { preventDefault: () => void }) => event.preventDefault();

function Tool({
  label,
  icon: Icon,
  keys,
  active,
  disabled,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  keys?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      label={keys ? `${label} (${shortcutKeys(keys)})` : label}
      variant="ghost"
      size="icon-sm"
      {...(active === undefined ? {} : { "aria-pressed": active })}
      disabled={!!disabled}
      onMouseDown={keepCursor}
      onClick={onClick}
    >
      <Icon aria-hidden="true" size={18} />
    </IconButton>
  );
}
function Choices({
  label,
  icon: Icon,
  disabled,
  open,
  setOpen,
  children,
  compact,
  wide,
}: {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
  compact?: boolean;
  wide?: boolean;
}) {
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="sld-tool" disabled={!!disabled}>
          {compact ? <span className="sr-only">{label}</span> : null}
          <Icon aria-hidden="true" size={18} />
          {compact ? null : <span className="sld-tool-label">{label}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="sld-popover"
        data-wide={wide || undefined}
        aria-label={label}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
function LinkForm({ editor, done }: { editor: Editor; done: () => void }) {
  const id = useId();
  const [value, setValue] = useState(() => String(editor.getAttributes("link").href ?? ""));
  const [wrong, setWrong] = useState(false);
  const linked = editor.isActive("link");
  return (
    <form
      className="sld-link-form"
      onSubmit={(event) => {
        event.preventDefault();
        const address = linkAddress(value);
        if (!address) {
          setWrong(true);
          return;
        }
        setLink(editor, address, value.trim());
        done();
      }}
    >
      <Label htmlFor={id}>Link to</Label>
      <Input
        id={id}
        autoFocus
        inputMode="url"
        placeholder="example.org"
        value={value}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? `${id}-wrong` : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setWrong(false);
        }}
      />
      {wrong && (
        <p id={`${id}-wrong`} role="alert">
          Enter a web address or an email address.
        </p>
      )}
      <div>
        {linked && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
              done();
            }}
          >
            Remove link
          </Button>
        )}
        <Button type="submit" size="sm">
          {linked ? "Change link" : "Add link"}
        </Button>
      </div>
    </form>
  );
}
const NOTHING = {
  style: "paragraph" as TextStyle,
  bold: false,
  italic: false,
  strike: false,
  link: false,
  bullets: false,
  numbers: false,
  table: false,
};
/** Adds a table, and changes the one the cursor is in. */
function TableTool({
  editor,
  onTable,
}: {
  editor: Editor | null;
  onTable: (() => void) | undefined;
}) {
  const inside =
    useEditorState({
      editor,
      selector: ({ editor }) => !!editor && !editor.isDestroyed && editor.isActive("table"),
    }) ?? false;
  const face = (
    <>
      <Table2 aria-hidden="true" size={18} />
      <span className="sld-tool-label">Table</span>
    </>
  );
  if (!inside || !editor)
    return (
      <Button
        variant="ghost"
        size="sm"
        className="sld-tool"
        disabled={!editor && !onTable}
        onMouseDown={keepCursor}
        onClick={() => (editor ? insertTable(editor) : onTable?.())}
      >
        {face}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="sld-tool" data-active="">
          {face}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor.commands.focus();
        }}
      >
        {TABLE_ACTIONS.map(([label, run]) => (
          <DropdownMenuItem key={label} onSelect={() => run(editor)}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function TextTools({
  editor,
  linking,
  setLinking,
}: {
  editor: Editor | null;
  linking: boolean;
  setLinking: (open: boolean) => void;
}) {
  const state =
    useEditorState({
      editor,
      selector: ({ editor }) =>
        editor && !editor.isDestroyed
          ? {
              style: textStyle(editor),
              bold: editor.isActive("bold"),
              italic: editor.isActive("italic"),
              strike: editor.isActive("strike"),
              link: editor.isActive("link"),
              bullets: editor.isActive("bulletList"),
              numbers: editor.isActive("orderedList"),
              table: editor.isActive("table"),
            }
          : NOTHING,
    }) ?? NOTHING;
  const off = !editor;
  // A cell holds lines of text: no headings, lists or quotes.
  const lines = off || state.table;
  const run =
    (command: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => () =>
      editor && command(editor.chain().focus()).run();
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="sld-tool sld-style" disabled={lines}>
            <span className="sr-only">Text style: </span>
            {TEXT_STYLES[state.style]}
            <ChevronDown aria-hidden="true" size={14} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor?.commands.focus();
          }}
        >
          <DropdownMenuRadioGroup
            value={state.style}
            onValueChange={(style) => editor && setTextStyle(editor, style as TextStyle)}
          >
            {Object.entries(TEXT_STYLES).map(([style, name]) => (
              <DropdownMenuRadioItem key={style} value={style} data-sld-style={style}>
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tool
        label="Bold"
        keys="Ctrl B"
        icon={Bold}
        active={state.bold}
        disabled={off}
        onClick={run((chain) => chain.toggleBold())}
      />
      <Tool
        label="Italic"
        keys="Ctrl I"
        icon={Italic}
        active={state.italic}
        disabled={off}
        onClick={run((chain) => chain.toggleItalic())}
      />
      <Tool
        label="Strikethrough"
        keys="Ctrl Shift S"
        icon={Strikethrough}
        active={state.strike}
        disabled={off}
        onClick={run((chain) => chain.toggleStrike())}
      />
      <Popover open={linking && !off} onOpenChange={setLinking}>
        <PopoverTrigger asChild>
          <IconButton
            label={`Link (${shortcutKeys("Ctrl K")})`}
            variant="ghost"
            size="icon-sm"
            aria-pressed={state.link}
            disabled={off}
          >
            <Link2 aria-hidden="true" size={18} />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Link"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor?.commands.focus();
          }}
        >
          {editor && <LinkForm editor={editor} done={() => setLinking(false)} />}
        </PopoverContent>
      </Popover>
      <Tool
        label="Bulleted list"
        keys="Ctrl Shift 8"
        icon={List}
        active={state.bullets}
        disabled={lines}
        onClick={run((chain) => chain.toggleBulletList())}
      />
      <Tool
        label="Numbered list"
        keys="Ctrl Shift 7"
        icon={ListOrdered}
        active={state.numbers}
        disabled={lines}
        onClick={run((chain) => chain.toggleOrderedList())}
      />
    </>
  );
}

export function EditorToolbar({
  deck,
  slide,
  editor,
  canUndo,
  canRedo,
  linking,
  setLinking,
  onStep,
  onNewSlide,
  onLayout,
  onLook,
  onAspectRatio,
  onUploadPicture,
  onLinkPicture,
  onMarkdown,
  actions,
  picked,
  onTextBox,
  onTable,
  onChart,
  onShape,
  onPointByPoint,
  editing,
  describing,
  setDescribing,
  onReplacePicture,
  onCropPicture,
}: {
  deck: Deck;
  slide: Slide | undefined;
  editor: Editor | null;
  canUndo: boolean;
  canRedo: boolean;
  linking: boolean;
  setLinking: (open: boolean) => void;
  onStep: (direction: "undo" | "redo") => void;
  onNewSlide: (layout?: Slide["layout"]) => void;
  onLayout: (layout: Slide["layout"]) => void;
  onLook: (change: LookChange) => void;
  onAspectRatio: (ratio: Deck["aspectRatio"]) => void;
  onUploadPicture: () => void;
  onLinkPicture: () => void;
  onMarkdown: () => void;
  actions: SlideActions;
  /** Every slide chosen in the strip, which the slide options apply to. */
  picked: ReadonlySet<string>;
  onTextBox: () => void;
  onTable: () => void;
  onChart: (() => void) | undefined;
  onShape: (shape: Shape) => void;
  /** Whether the slide's text comes in one point at a time when presenting. */
  onPointByPoint: (on: boolean) => void;
  /** What is chosen on the slide; the toolbar's tools are for that. */
  editing: ObjectEditing;
  describing: boolean;
  setDescribing: (open: boolean) => void;
  onReplacePicture: () => void;
  /** Absent for a picture that can't be cropped here. */
  onCropPicture: (() => void) | undefined;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const some = editing.chosen.length > 0;
  const target = `${!!editing.writing}:${editing.chosen.map(({ id }) => id).join()}`;
  // On a phone the tools for what is chosen come first in a row that may have been scrolled on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for each new choice.
  useEffect(() => {
    if (some && bar.current) bar.current.scrollLeft = 0;
  }, [some, target]);
  const [open, setOpen] = useState<"new" | "layout" | "theme" | "animate">();
  const toggle = (name: NonNullable<typeof open>) => (next: boolean) =>
    setOpen(next ? name : undefined);
  const id = useId();
  // A menu gives the focus back to its button before a dialog or file picker takes it.
  const later = useRef<(() => void) | undefined>(undefined);
  const afterMenu = () => {
    const run = later.current;
    later.current = undefined;
    run?.();
  };
  return (
    <div ref={bar} className="sld-toolbar" role="toolbar" aria-label="Editing">
      <Tool
        label="Undo"
        keys="Ctrl Z"
        icon={Undo2}
        disabled={!canUndo}
        onClick={() => onStep("undo")}
      />
      <Tool
        label="Redo"
        keys="Ctrl Shift Z"
        icon={Redo2}
        disabled={!canRedo}
        onClick={() => onStep("redo")}
      />
      <Separator orientation="vertical" className="sld-divide" />
      <div className="sld-split">
        <Button
          variant="ghost"
          size="sm"
          className="sld-tool"
          aria-label="New slide"
          onClick={() => onNewSlide()}
        >
          <Plus aria-hidden="true" size={18} />
          <span className="sld-tool-label">New slide</span>
        </Button>
        <Choices
          label="New slide with a layout"
          icon={ChevronDown}
          compact
          open={open === "new"}
          setOpen={toggle("new")}
        >
          <LayoutChoices
            label="Layout for the new slide"
            onChoose={(layout) => {
              setOpen(undefined);
              onNewSlide(layout);
            }}
          />
        </Choices>
      </div>
      <Choices
        label="Layout"
        icon={LayoutTemplate}
        disabled={!slide}
        open={open === "layout"}
        setOpen={toggle("layout")}
      >
        <LayoutChoices
          label="Slide layout"
          value={slide?.layout}
          onChoose={(layout) => {
            onLayout(layout);
            setOpen(undefined);
          }}
        />
      </Choices>
      <Choices label="Theme" wide icon={Palette} open={open === "theme"} setOpen={toggle("theme")}>
        <ThemeChoices deck={deck} onLook={onLook} />
        <FontChoices deck={deck} onLook={onLook} />
        <AccentChoices deck={deck} onLook={onLook} />
        <TransitionChoice value={deck.transition} onLook={onLook} />
        <fieldset className="sld-ratio">
          <legend>Slide shape</legend>
          <RadioGroup
            value={deck.aspectRatio}
            onValueChange={(ratio) => onAspectRatio(ratio as Deck["aspectRatio"])}
          >
            {(["16:9", "4:3"] as const).map((ratio) => (
              <div key={ratio}>
                <RadioGroupItem id={`${id}-${ratio}`} value={ratio} />
                <Label htmlFor={`${id}-${ratio}`}>
                  {ratio === "16:9" ? "Widescreen (16:9)" : "Standard (4:3)"}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
      </Choices>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="sld-tool">
            <ImagePlus aria-hidden="true" size={18} />
            <span className="sld-tool-label">Picture</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={afterMenu}>
          <DropdownMenuItem
            onSelect={() => {
              later.current = onUploadPicture;
            }}
          >
            Choose a picture
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              later.current = onLinkPicture;
            }}
          >
            Use a picture's web address
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="sm"
        className="sld-tool"
        disabled={!slide}
        onMouseDown={keepCursor}
        onClick={onTextBox}
      >
        <Type aria-hidden="true" size={18} />
        <span className="sld-tool-label">Text box</span>
      </Button>
      <ShapeTool disabled={!slide} onChoose={onShape} />
      <AnimateTool
        slide={slide}
        editing={editing}
        open={open === "animate"}
        setOpen={toggle("animate")}
        onPointByPoint={onPointByPoint}
      />
      {!some && <TableTool editor={editor} onTable={slide ? onTable : undefined} />}
      {onChart && (
        <Button
          variant="ghost"
          size="sm"
          className="sld-tool"
          aria-label="Chart from Sheets"
          onClick={onChart}
        >
          <ChartColumn aria-hidden="true" size={18} />
          <span className="sld-tool-label">Chart</span>
        </Button>
      )}
      <Separator orientation="vertical" className="sld-divide" />
      {some ? (
        <div className="sld-object-tools">
          {editing.writing && <TableTool editor={editor} onTable={undefined} />}
          <ObjectTools
            editing={editing}
            palette={deckPalette(deck)}
            describing={describing}
            setDescribing={setDescribing}
            onReplace={onReplacePicture}
            onCrop={onCropPicture}
          />
          {editing.writing && (
            <TextTools editor={editor} linking={linking} setLinking={setLinking} />
          )}
        </div>
      ) : (
        <TextTools editor={editor} linking={linking} setLinking={setLinking} />
      )}
      <Separator orientation="vertical" className="sld-divide" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Slide options" variant="ghost" size="icon-sm" disabled={!slide}>
            <MoreHorizontal aria-hidden="true" size={18} />
          </IconButton>
        </DropdownMenuTrigger>
        {slide && (
          <DropdownMenuContent align="end" onCloseAutoFocus={afterMenu}>
            {deck.slides.length > 1 && (
              <DropdownMenuItem onSelect={() => actions.pickSeveral(true)}>
                Choose several slides
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => actions.duplicate(slide.id)}>
              {slidesLabel(picked.size, "Duplicate slide", (many) => `Duplicate ${many} slides`)}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={picked.has(deck.slides[0]?.id as string)}
              onSelect={() => actions.nudge(slide.id, -1)}
            >
              Move earlier
              <DropdownMenuShortcut>{shortcutKeys("Alt ↑")}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={picked.has(deck.slides.at(-1)?.id as string)}
              onSelect={() => actions.nudge(slide.id, 1)}
            >
              Move later
              <DropdownMenuShortcut>{shortcutKeys("Alt ↓")}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={slide.hidden ?? false}
              onCheckedChange={(checked) => actions.skip(slide.id, checked === true)}
            >
              Skip when presenting
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem
              onSelect={() => {
                later.current = onMarkdown;
              }}
            >
              Edit as Markdown
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(slide.id)}>
              {slidesLabel(picked.size, "Delete slide", (many) => `Delete ${many} slides`)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </div>
  );
}
