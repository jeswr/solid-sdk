// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
/** The menus and toolbar buttons for what is chosen on the slide. */
import { EXTRA_ACCENTS, type Palette, type SlideObject } from "@jeswr/solid-slides";
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
} from "@jeswr/suite-ui";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  ChevronDown,
  Crop as CropIcon,
  Group,
  Layers,
  ListChecks,
  LogOut,
  type LucideIcon,
  MessageSquareText,
  PaintBucket,
  PenLine,
  Replace,
  Shapes,
  Trash2,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import {
  type Alignment,
  holdsText,
  isLine,
  isTextBox,
  knownColour,
  type Layer,
  SHAPES,
  type Shape,
  TEXT_SIZES,
  THEME_COLOURS,
  type ThemeColour,
  textSizeOf,
} from "../lib/objects";
import { shortcutKeys } from "./shortcut-keys";
import { ShapeArt } from "./slide-objects";
import type { ObjectEditing } from "./use-objects";

/** Pressing a toolbar button leaves the focus on the slide. */
const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const LAYERS: readonly [Layer, string, string][] = [
  ["front", "Bring to front", "Ctrl Shift ↑"],
  ["forward", "Bring forward", "Ctrl ↑"],
  ["backward", "Send backward", "Ctrl ↓"],
  ["back", "Send to back", "Ctrl Shift ↓"],
];
const ALIGNMENTS: readonly [Alignment, string][] = [
  ["left", "Left"],
  ["center", "Centre"],
  ["right", "Right"],
  ["top", "Top"],
  ["middle", "Middle"],
  ["bottom", "Bottom"],
];
type Entry = { label: string; keys?: string; run: () => void; destructive?: boolean };
function grouping(editing: ObjectEditing, member = editing.chosen[0]?.id): Entry[] {
  const entries: Entry[] = [];
  if (editing.units.length > 1)
    entries.push({ label: "Group", keys: "Ctrl G", run: editing.group });
  if (editing.chosen.some((object) => object.group !== undefined))
    entries.push({ label: "Ungroup", keys: "Ctrl Shift G", run: editing.ungroup });
  if (editing.inside !== undefined)
    entries.push({ label: "Leave group", keys: "Esc", run: editing.leave });
  else if (editing.units.length === 1 && member !== undefined && editing.names.has(member))
    entries.push({ label: "Edit group", keys: "Enter", run: () => editing.enter(member) });
  return entries;
}
/** What the Arrange menu and the right-click menu hold, in groups. */
function arrangement(editing: ObjectEditing): { name?: string; entries: Entry[] }[] {
  const several = editing.units.length > 1;
  return [
    {
      entries: LAYERS.map(([to, label, keys]) => ({ label, keys, run: () => editing.layer(to) })),
    },
    {
      name: several ? "Line up with each other" : "Line up on the slide",
      entries: ALIGNMENTS.map(([to, label]) => ({ label, run: () => editing.align(to) })),
    },
    ...(editing.units.length > 2
      ? [
          {
            entries: [
              { label: "Space evenly across", run: () => editing.distribute("x") },
              { label: "Space evenly down", run: () => editing.distribute("y") },
            ],
          },
        ]
      : []),
  ];
}
export function ObjectMenu({
  editing,
  disabled,
  member,
  onDescribe,
  children,
}: {
  editing: ObjectEditing;
  disabled: boolean;
  member: string;
  onDescribe: () => void;
  children: ReactNode;
}) {
  const { chosen } = editing;
  const [only] = chosen;
  const ids = chosen.map(({ id }) => id);
  const [layers, places] = arrangement(editing);
  const groups = grouping(editing, member);
  const copy = (how: "copy" | "cut") => () => {
    editing.focus(only?.id);
    // Lets the menu close and the focus return first.
    setTimeout(() => document.execCommand(how));
  };
  const item = ({ label, keys, run, destructive }: Entry) => (
    <ContextMenuItem
      key={label}
      {...(destructive ? { variant: "destructive" } : {})}
      onSelect={run}
    >
      {label}
      {keys && <ContextMenuShortcut>{shortcutKeys(keys)}</ContextMenuShortcut>}
    </ContextMenuItem>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={disabled}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {chosen.length === 1 &&
          only &&
          holdsText(only) &&
          item({ label: "Edit text", keys: "Enter", run: () => editing.write(only.id) })}
        {item({ label: "Cut", keys: "Ctrl X", run: copy("cut") })}
        {item({ label: "Copy", keys: "Ctrl C", run: copy("copy") })}
        {item({ label: "Duplicate", keys: "Ctrl D", run: () => void editing.duplicate() })}
        <ContextMenuSeparator />
        {groups.map(item)}
        {groups.length > 0 && <ContextMenuSeparator />}
        {layers?.entries.map(item)}
        <ContextMenuSeparator />
        {places?.entries
          .filter(({ label }) => label === "Centre" || label === "Middle")
          .map(({ label, run }) =>
            item({
              label:
                editing.units.length > 1
                  ? label === "Centre"
                    ? "Align centres horizontally"
                    : "Align centres vertically"
                  : label === "Centre"
                    ? "Centre across the slide"
                    : "Centre down the slide",
              run,
            }),
          )}
        {chosen.length === 1 && item({ label: "Description", run: onDescribe })}
        <ContextMenuSeparator />
        {item({
          label: "Delete",
          keys: "Del",
          run: () => editing.remove(ids),
          destructive: true,
        })}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function moveWithin(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 5, ArrowLeft: -1, ArrowUp: -5 }[event.key];
  if (!step) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  const next = buttons.indexOf(document.activeElement as HTMLButtonElement) + step;
  event.preventDefault();
  buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
}
const EXTRA_NAMES = ["Purple", "Green", "Orange", "Red", "Teal"] as const;
function ColourTool({
  label,
  icon: Icon,
  value,
  none,
  palette,
  onChoose,
}: {
  label: string;
  icon: LucideIcon;
  value: string | undefined;
  /** What leaving the colour out is called, where that is a choice. */
  none?: string;
  palette: Palette;
  onChoose: (colour: string | undefined) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const known = knownColour(value);
  const colours: [value: string, name: string, shade: string][] = [
    ...(Object.keys(THEME_COLOURS) as ThemeColour[]).map((name): [string, string, string] => [
      name,
      THEME_COLOURS[name],
      palette[name],
    ]),
    ...EXTRA_ACCENTS.map((shade, at): [string, string, string] => [
      shade,
      EXTRA_NAMES[at] as string,
      shade,
    ]),
  ];
  const shade = known?.startsWith("#") ? known : known && palette[known as ThemeColour];
  const choose = (colour: string | undefined) => {
    onChoose(colour);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label={label} variant="ghost" size="icon-sm" onMouseDown={keepFocus}>
          <span className="sld-colour" data-none={shade ? undefined : ""} style={{ color: shade }}>
            <Icon aria-hidden="true" size={16} />
          </span>
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="sld-colours" aria-label={label}>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser. */}
        <div role="group" aria-label="Colours" onKeyDown={moveWithin}>
          {colours.map(([colour, name, shade]) => (
            <button
              key={colour}
              type="button"
              className="sld-swatch"
              aria-label={name}
              title={name}
              aria-pressed={known === colour}
              style={{ background: shade }}
              onClick={() => choose(colour)}
            />
          ))}
        </div>
        <div className="sld-colour-more">
          {none && (
            <Button variant="ghost" size="sm" onClick={() => choose(undefined)}>
              {none}
            </Button>
          )}
          <Label htmlFor={id}>Other colour</Label>
          <input
            id={id}
            type="color"
            value={shade ?? palette.ink}
            onChange={(event) => onChoose(event.target.value)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
function DescribeForm({ object, onSave }: { object: SlideObject; onSave: (alt: string) => void }) {
  const id = useId();
  const [value, setValue] = useState(object.alt ?? "");
  return (
    <form
      className="sld-describe"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(value.trim());
      }}
    >
      <Label htmlFor={id}>{object.image ? "Picture description" : "Description"}</Label>
      <Textarea
        id={id}
        rows={3}
        autoFocus
        value={value}
        placeholder="Describe it for people who can't see it"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSave(value.trim());
        }}
      />
      <Button type="submit" size="sm">
        Save description
      </Button>
    </form>
  );
}
const WIDTHS = [1, 2, 3, 5, 8, 12] as const;

/** Toolbar buttons for the chosen objects, or for the box someone is writing in. */
export function ObjectTools({
  editing,
  palette,
  describing,
  setDescribing,
  onReplace,
  onCrop,
}: {
  editing: ObjectEditing;
  palette: Palette;
  describing: boolean;
  setDescribing: (open: boolean) => void;
  onReplace: () => void;
  onCrop: (() => void) | undefined;
}) {
  const { chosen, writing } = editing;
  const [only] = chosen;
  if (!only) return null;
  const ids = chosen.map(({ id }) => id);
  const patch = (to: Partial<Record<keyof SlideObject, unknown>>) =>
    editing.change(ids, to as Partial<SlideObject>);
  const words = chosen.filter(holdsText);
  const shapes = chosen.filter((object) => !object.image && !isLine(object));
  const drawn = chosen.filter((object) => !object.image);
  const [text] = words;
  const align = text?.textAlign ?? "start";
  const back = (event: Event) => {
    event.preventDefault();
    if (!writing) editing.focus(only.id);
  };
  const Align = { center: AlignCenter, end: AlignRight }[align] ?? AlignLeft;
  return (
    <>
      {!writing && (
        <>
          {editing.inside !== undefined ? (
            <Button
              variant="ghost"
              size="sm"
              className="sld-tool"
              onMouseDown={keepFocus}
              onClick={editing.leave}
            >
              <LogOut aria-hidden="true" size={18} />
              Leave group
            </Button>
          ) : (
            editing.objects.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                className="sld-tool"
                aria-pressed={editing.picking}
                onMouseDown={keepFocus}
                title="Choose several objects"
                onClick={editing.pickSeveral}
              >
                <ListChecks aria-hidden="true" size={18} />
                {editing.picking ? (
                  `Done (${chosen.length})`
                ) : (
                  <span className="sld-tool-label">Choose several objects</span>
                )}
              </Button>
            )
          )}
          {editing.units.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="sld-tool"
              onMouseDown={keepFocus}
              onClick={editing.group}
            >
              <Group aria-hidden="true" size={18} />
              Group
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="sld-tool" title="Arrange">
                <Layers aria-hidden="true" size={18} />
                <span className="sld-tool-label">Arrange</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={back}>
              {grouping(editing).map(({ label, keys, run }) => (
                <DropdownMenuItem key={label} onSelect={run}>
                  {label}
                  {keys && <DropdownMenuShortcut>{shortcutKeys(keys)}</DropdownMenuShortcut>}
                </DropdownMenuItem>
              ))}
              {grouping(editing).length > 0 && <DropdownMenuSeparator />}
              {arrangement(editing).map(({ name, entries }, at) => (
                <div key={entries[0]?.label}>
                  {at > 0 && <DropdownMenuSeparator />}
                  {name && <DropdownMenuLabel>{name}</DropdownMenuLabel>}
                  {entries.map(({ label, keys, run }) => (
                    <DropdownMenuItem key={label} onSelect={run}>
                      {label}
                      {keys && <DropdownMenuShortcut>{shortcutKeys(keys)}</DropdownMenuShortcut>}
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void editing.duplicate()}>
                Duplicate
                <DropdownMenuShortcut>{shortcutKeys("Ctrl D")}</DropdownMenuShortcut>
              </DropdownMenuItem>
              {drawn.length < chosen.length ||
              !drawn.every(isLine) ||
              editing.units.some((unit) => unit.length > 1) ? (
                <DropdownMenuItem onSelect={editing.turn}>Turn by 90°</DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {shapes.length > 0 && !writing && (
        <ColourTool
          label="Fill colour"
          icon={PaintBucket}
          value={shapes[0]?.fill}
          none="No fill"
          palette={palette}
          onChoose={(fill) => patch({ fill })}
        />
      )}
      {drawn.length > 0 && !writing && (
        <>
          <ColourTool
            label={drawn.every(isLine) ? "Line colour" : "Border colour"}
            icon={PenLine}
            value={drawn[0]?.stroke ?? (drawn.every(isLine) ? "ink" : undefined)}
            {...(drawn.every(isLine) ? {} : { none: "No border" })}
            palette={palette}
            onChoose={(stroke) => patch({ stroke })}
          />
          {drawn.some((object) => object.stroke || isLine(object)) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="sld-tool">
                  <span className="sr-only">Line thickness: </span>
                  {drawn[0]?.strokeWidth ?? 3}
                  <ChevronDown aria-hidden="true" size={14} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" onCloseAutoFocus={back}>
                <DropdownMenuRadioGroup
                  value={String(drawn[0]?.strokeWidth ?? 3)}
                  onValueChange={(value) => patch({ strokeWidth: Number(value) })}
                >
                  {WIDTHS.map((width) => (
                    <DropdownMenuRadioItem key={width} value={String(width)}>
                      {width}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      )}
      {text && (
        <>
          <ColourTool
            label={writing ? "Box text colour" : "Text colour"}
            icon={Baseline}
            value={text.textColour ?? "ink"}
            palette={palette}
            onChoose={(textColour) => patch({ textColour })}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="sld-tool">
                <span className="sr-only">Text size: </span>
                {textSizeOf(text)}
                <ChevronDown aria-hidden="true" size={14} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={back}>
              <DropdownMenuRadioGroup
                value={String(textSizeOf(text))}
                onValueChange={(value) => patch({ textSize: Number(value) })}
              >
                {TEXT_SIZES.map((size) => (
                  <DropdownMenuRadioItem key={size} value={String(size)}>
                    {size}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Align text" variant="ghost" size="icon-sm">
                <Align aria-hidden="true" size={18} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={back}>
              <DropdownMenuRadioGroup
                value={align}
                onValueChange={(textAlign) => patch({ textAlign })}
              >
                <DropdownMenuRadioItem value="start">Left</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="center">Centre</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="end">Right</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {!writing && (
        <>
          {chosen.length === 1 && !isTextBox(only) && (
            <Popover open={describing} onOpenChange={setDescribing}>
              <PopoverTrigger asChild>
                <IconButton
                  label="Description"
                  variant="ghost"
                  size="icon-sm"
                  aria-pressed={!!only.alt}
                >
                  <MessageSquareText aria-hidden="true" size={18} />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent align="start" aria-label="Description" onCloseAutoFocus={back}>
                <DescribeForm
                  key={only.id}
                  object={only}
                  onSave={(alt) => {
                    patch({ alt: alt || undefined });
                    setDescribing(false);
                  }}
                />
              </PopoverContent>
            </Popover>
          )}
          {chosen.length === 1 && only.image && (
            <IconButton
              label="Replace picture"
              variant="ghost"
              size="icon-sm"
              onMouseDown={keepFocus}
              onClick={onReplace}
            >
              <Replace aria-hidden="true" size={18} />
            </IconButton>
          )}
          {onCrop && (
            <IconButton
              label="Crop picture"
              variant="ghost"
              size="icon-sm"
              onMouseDown={keepFocus}
              onClick={onCrop}
            >
              <CropIcon aria-hidden="true" size={18} />
            </IconButton>
          )}
          <IconButton
            label={`Delete (${shortcutKeys("Del")})`}
            variant="ghost"
            size="icon-sm"
            onMouseDown={keepFocus}
            onClick={() => editing.remove(ids)}
          >
            <Trash2 aria-hidden="true" size={18} />
          </IconButton>
        </>
      )}
    </>
  );
}

/** Shapes to choose from, by what they look like. */
export function ShapeTool({
  disabled,
  onChoose,
}: {
  disabled: boolean;
  onChoose: (shape: Shape) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="sld-tool" title="Shape" disabled={disabled}>
          <Shapes aria-hidden="true" size={18} />
          <span className="sld-tool-label">Shape</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="sld-shapes"
        aria-label="Shape"
        // The new shape has taken the focus.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser. */}
        <div role="group" aria-label="Shapes" onKeyDown={moveWithin}>
          {(Object.keys(SHAPES) as Shape[]).map((shape) => (
            <button
              key={shape}
              type="button"
              aria-label={SHAPES[shape].label}
              title={SHAPES[shape].label}
              onClick={() => {
                setOpen(false);
                onChoose(shape);
              }}
            >
              <ShapeArt
                object={{
                  id: shape,
                  x: 0,
                  y: 0,
                  width: 28,
                  height: shape === "block-arrow" ? 22 : 24,
                  shape,
                  strokeWidth: 2,
                  stroke: "ink",
                  // Lines go up, as an arrow usually does.
                  ...(shape === "line" || shape === "arrow" ? { flip: "vertical" } : {}),
                }}
              />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
