// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Kbd,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@jeswr/suite-ui";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Baseline,
  Bold,
  ChartColumn,
  ChevronDown,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  EllipsisVertical,
  FoldVertical,
  Funnel,
  Grid2x2,
  Italic,
  Link as LinkIcon,
  type LucideIcon,
  MessageSquarePlus,
  Minus,
  PaintBucket,
  PaintRoller,
  Percent,
  Plus,
  Printer,
  Redo2,
  Scissors,
  Sigma,
  Strikethrough,
  TableCellsMerge,
  Underline as UnderlineIcon,
  Undo2,
  WrapText,
} from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLook } from "../hooks/use-look";
import { ROTATIONS, TOTALS, ZOOMS } from "../lib/command-menus";
import type { SheetEngine } from "../lib/contract";
import type { CellLook } from "../lib/engine/bar";
import type { SheetAction } from "../lib/engine/commands";
import { formatName, numberFormats } from "../lib/engine/number-formats";
import { ariaKeys, COMMENT_KEYS, keyText, onMac } from "../lib/shortcuts";
import { BorderPanel, ColourPanel, pickColour } from "./format-panels";

const FONTS = [
  "Arial",
  "Calibri",
  "Cambria",
  "Courier New",
  "Georgia",
  "Helvetica",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
];

/** A tilted letter: lucide's own turning arrows read as undo. */
const RotateText = () => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m4 13 9-8 2 12M7 10.500l7.500 1.500M9 21l11-8M20 17v-4h-4" />
  </svg>
);

interface ToolProps extends Omit<ComponentProps<"button">, "children"> {
  label: string;
  icon: ReactNode;
  keys?: string | undefined;
  /** In the list of what did not fit, where the name is written out. */
  labelled: boolean;
  menu?: boolean;
  off?: boolean | undefined;
  /** Why it is off, for a button that says so when pressed. */
  reason?: string | undefined;
  /** What the cell has now, in place of an icon. */
  shows?: string | undefined;
}

/**
 * One button. It stays focusable while it can't be used, so that undoing to the first change does
 * not throw the keyboard out of the toolbar.
 */
function Tool({
  label,
  icon,
  keys,
  labelled,
  menu,
  off,
  reason,
  shows,
  className = "",
  onClick,
  onPointerDown,
  onKeyDown,
  ...props
}: ToolProps) {
  const mac = onMac();
  const button = (
    <button
      type="button"
      className={`sht-tool ${className}`}
      aria-label={shows ? `${label}: ${shows}` : label}
      aria-disabled={off || undefined}
      aria-description={off ? reason : undefined}
      aria-keyshortcuts={keys && ariaKeys(keys, mac)}
      data-tool=""
      // The cells keep the keyboard, so that typing goes on after a press.
      onMouseDown={(event) => event.preventDefault()}
      {...props}
      onClick={off ? (reason ? () => toast(reason) : undefined) : onClick}
      onPointerDown={off ? (event) => event.preventDefault() : onPointerDown}
      onKeyDown={
        off
          ? (event) => {
              if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown")
                event.preventDefault();
            }
          : onKeyDown
      }
    >
      {(!shows || labelled) && icon}
      {shows && !labelled && <span className="sht-tool-value">{shows}</span>}
      {labelled && <span className="sht-tool-name">{shows ? `${label}: ${shows}` : label}</span>}
      {menu && <ChevronDown aria-hidden="true" className="sht-tool-arrow" />}
    </button>
  );
  if (labelled) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>
        {label}
        {keys && (
          <>
            {" "}
            <Kbd>{keyText(keys, mac)}</Kbd>
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

const drawn = (Icon: LucideIcon) => <Icon size={18} aria-hidden="true" />;

type Run = (run: () => unknown) => void;

/** A button that opens a list. What is chosen runs once the cells have the keyboard back. */
function Choices({
  engine,
  list,
  ...tool
}: {
  engine: SheetEngine | null;
  list: (choose: (run: () => unknown) => () => void) => ReactNode;
} & ToolProps) {
  const chosen = useRef<() => unknown>(undefined);
  const [open, setOpen] = useState(false);
  const finger = useRef(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        asChild
        // It opens as it is pressed, and a finger may be there to swipe the bar.
        onPointerDown={(event) => {
          finger.current = event.pointerType === "touch" || event.pointerType === "pen";
          if (finger.current) event.preventDefault();
        }}
        onClick={() => {
          if (finger.current) setOpen(true);
          finger.current = false;
        }}
      >
        <Tool {...tool} menu />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="sht-menu sht-tool-list"
        onCloseAutoFocus={(event) => {
          const run = chosen.current;
          chosen.current = undefined;
          if (!run) return;
          event.preventDefault();
          engine?.focus?.();
          void run();
        }}
      >
        {list((run) => () => {
          chosen.current = run;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A button that opens a panel. */
function Panel({
  engine,
  panel,
  ...tool
}: {
  engine: SheetEngine | null;
  panel: (close: Run) => ReactNode;
} & ToolProps) {
  const [open, setOpen] = useState(false);
  const chosen = useRef<() => unknown>(undefined);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Tool {...tool} menu />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="sht-tool-panel"
        aria-label={tool.label}
        onCloseAutoFocus={(event) => {
          const run = chosen.current;
          chosen.current = undefined;
          if (!run) return;
          event.preventDefault();
          engine?.focus?.();
          void run();
        }}
      >
        {panel((run) => {
          chosen.current = run;
          setOpen(false);
        })}
      </PopoverContent>
    </Popover>
  );
}

function FontSize({
  engine,
  look,
  off,
  labelled,
}: {
  engine: SheetEngine | null;
  look: CellLook | undefined;
  off: boolean;
  labelled: boolean;
}) {
  const size = look?.size ?? 11;
  const [draft, setDraft] = useState(String(size));
  useEffect(() => setDraft(String(size)), [size]);
  const set = (next: number) => {
    if (next >= 1 && next !== size) void engine?.change?.({ kind: "fontSize", size: next });
    else setDraft(String(size));
  };
  const step = (label: string, icon: LucideIcon, action: SheetAction, keys: string) => (
    <Tool
      label={label}
      icon={drawn(icon)}
      keys={keys}
      labelled={false}
      off={off}
      className="sht-tool-step"
      data-keeps-typing=""
      onClick={() => void engine?.run?.(action)}
    />
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: tools, not form fields
    <div role="group" aria-label="Font size" className="sht-font-size">
      {labelled && <span className="sht-tool-name">Font size</span>}
      {step("Smaller text", Minus, "smallerText", "Mod+Shift+,")}
      <input
        data-tool=""
        aria-label="Font size"
        inputMode="numeric"
        autoComplete="off"
        value={draft}
        disabled={off}
        onChange={(event) => setDraft(event.target.value.replace(/\D/g, ""))}
        onFocus={(event) => event.target.select()}
        onBlur={() => setDraft(String(size))}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            set(Number(draft));
            engine?.focus?.();
          } else if (event.key === "Escape") engine?.focus?.();
          else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            set(size + (event.key === "ArrowUp" ? 1 : -1));
          }
        }}
      />
      {step("Bigger text", Plus, "biggerText", "Mod+Shift+.")}
    </div>
  );
}

interface Tooling {
  id: string;
  /** Room it takes on a computer, in pixels. */
  width: number;
  /** A line is drawn between tools of different groups. */
  group: string;
  /** Works in a view-only spreadsheet too. */
  reads?: boolean;
  /** Its place on a phone, most used first. */
  phone: number;
  draw: (labelled: boolean, act: Run) => ReactNode;
}

export interface SheetToolbarProps {
  engine: SheetEngine | null;
  /** Editing is held for a moment, or for good. */
  locked: boolean;
  /** For good: only what a reader can use is shown. */
  viewOnly: boolean;
  /** A phone: one bar to scroll sideways. */
  phone: boolean;
  /** File, Print. The button is there only when this is. */
  print?: (() => void) | undefined;
  comment?: (() => void) | undefined;
  /** Why nobody can comment now. */
  commentOff?: string | undefined;
  chart?: (() => void) | undefined;
}

const MORE = 40;
const LINE = 9;

function fitting(tools: Tooling[], width: number) {
  let used = 0;
  const ends = tools.map((tool, index) => {
    used += tool.width + (index > 0 && tools[index - 1]?.group !== tool.group ? LINE : 0);
    return used;
  });
  if (used <= width) return tools;
  return tools.slice(0, ends.filter((end) => end <= width - MORE - LINE).length);
}

/** What a person reaches for most, for a computer and a phone. The menus hold everything. */
export function SheetToolbar({
  engine,
  locked,
  viewOnly,
  phone,
  print,
  comment,
  commentOff,
  chart,
}: SheetToolbarProps) {
  const look = useLook(engine);
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [more, setMore] = useState(false);
  const filtered = look?.filtered ?? false;
  const formats = numberFormats();
  const off = locked || !engine;
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  const active = useRef<HTMLElement>(undefined);
  const tools = () => [...(bar.current?.querySelectorAll<HTMLElement>("[data-tool]") ?? [])];
  const settle = (target?: HTMLElement) => {
    const all = tools();
    if (target) active.current = target;
    const stop = active.current && all.includes(active.current) ? active.current : all[0];
    for (const tool of all) tool.tabIndex = tool === stop ? 0 : -1;
  };
  useLayoutEffect(() => settle());
  const rove = (event: KeyboardEvent) => {
    const from = event.target as HTMLElement;
    if (!from.matches("[data-tool]")) return;
    if (from instanceof HTMLInputElement && from.selectionStart !== from.selectionEnd) {
      // The arrows first leave the number's own selection.
      if (event.key === "Home" || event.key === "End") return;
    }
    const all = tools();
    const at = all.indexOf(from);
    // In More tools, which is elsewhere on the page.
    if (at < 0) return;
    const rtl = getComputedStyle(from).direction === "rtl" ? -1 : 1;
    const next =
      event.key === "ArrowRight"
        ? all[at + rtl]
        : event.key === "ArrowLeft"
          ? all[at - rtl]
          : event.key === "Home"
            ? all[0]
            : event.key === "End"
              ? all.at(-1)
              : undefined;
    if (event.key === "Escape") engine?.focus?.();
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  /** More tools is a column. Up and down pass the box for a number, where they change the number. */
  const climb = (event: KeyboardEvent) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>("button[data-tool]")];
    const at = all.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const places: Record<string, HTMLElement | undefined> = {
      ArrowDown: all[at + 1],
      ArrowUp: all[at - 1],
      Home: all[0],
      End: all.at(-1),
    };
    const next = places[event.key];
    if (!next) return;
    event.preventDefault();
    // Down would open the list of a button that has one.
    event.stopPropagation();
    next.focus();
  };

  const run = (action: SheetAction) => () => engine?.run?.(action);
  /** A button that is pressed while the cell has this look. */
  const toggle = (
    id: string,
    label: string,
    icon: LucideIcon,
    action: SheetAction,
    keys: string | undefined,
    on: boolean | undefined,
    place: Pick<Tooling, "group" | "phone">,
  ): Tooling => ({
    id,
    width: 34,
    ...place,
    draw: (labelled, act) => (
      <Tool
        label={label}
        icon={drawn(icon)}
        keys={keys}
        labelled={labelled}
        off={off}
        aria-pressed={on ?? false}
        // These work on the letters selected while a cell is being typed in.
        data-keeps-typing=""
        onClick={() => act(run(action))}
      />
    ),
  });
  const press = (
    id: string,
    label: string,
    icon: ReactNode,
    act: () => unknown,
    rest: Pick<Tooling, "group" | "phone"> & {
      keys?: string;
      off?: boolean;
      reason?: string | undefined;
      reads?: boolean;
      on?: boolean;
      keeps?: boolean;
      twice?: () => unknown;
    },
  ): Tooling => ({
    id,
    width: 34,
    group: rest.group,
    phone: rest.phone,
    ...(rest.reads && { reads: true }),
    draw: (labelled, todo) => (
      <Tool
        label={label}
        icon={icon}
        keys={rest.keys}
        labelled={labelled}
        off={rest.off ?? off}
        reason={rest.reason}
        {...(rest.on !== undefined && { "aria-pressed": rest.on })}
        {...(rest.keeps && { "data-keeps-typing": "" })}
        onClick={() => todo(act)}
        {...(rest.twice && { onDoubleClick: () => void rest.twice?.() })}
      />
    ),
  });
  const list = (
    id: string,
    label: string,
    icon: ReactNode,
    items: (choose: (run: () => unknown) => () => void) => ReactNode,
    rest: Pick<Tooling, "group" | "phone"> & {
      width?: number;
      shows?: string;
      reads?: boolean;
      className?: string;
    },
  ): Tooling => ({
    id,
    width: rest.width ?? 46,
    group: rest.group,
    phone: rest.phone,
    ...(rest.reads && { reads: true }),
    draw: (labelled) => (
      <Choices
        engine={engine}
        label={label}
        icon={icon}
        labelled={labelled}
        off={rest.reads ? !engine : off}
        shows={rest.shows}
        className={rest.className}
        list={items}
      />
    ),
  });
  const colour = (
    id: "textColour" | "fillColour",
    label: string,
    icon: LucideIcon,
    none: string,
    value: string | undefined,
    place: number,
  ): Tooling => ({
    id,
    width: 46,
    group: "text",
    phone: place,
    draw: (labelled) => (
      <Panel
        engine={engine}
        label={label}
        icon={
          <span
            className="sht-tool-colour"
            style={{ "--picked": value ?? "transparent" } as CSSProperties}
          >
            {drawn(icon)}
          </span>
        }
        labelled={labelled}
        off={off}
        panel={(close) => (
          <ColourPanel
            value={value}
            none={none}
            pick={(next) => close(() => pickColour(engine, id, next))}
          />
        )}
      />
    ),
  });
  const Aligned = { left: AlignLeft, centre: AlignCenter, right: AlignRight };
  const Upright = { top: ArrowUpToLine, middle: FoldVertical, bottom: ArrowDownToLine };
  const Wrapped = { overflow: ArrowRightToLine, wrap: WrapText, clip: Scissors };
  const chosenList = (
    value: string,
    options: { value: string; label: string; icon?: LucideIcon; run: () => unknown }[],
  ) =>
    function items(choose: (run: () => unknown) => () => void) {
      return (
        <DropdownMenuRadioGroup value={value}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              onSelect={choose(option.run)}
            >
              {option.icon && drawn(option.icon)}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      );
    };
  const font = look?.font ?? "Arial";
  const vertical = look?.vertical ?? "bottom";
  const wrap = look?.wrap ?? "overflow";
  const turned = look?.degrees ?? 0;

  const all: Tooling[] = [
    press("undo", "Undo", drawn(Undo2), run("undo"), {
      group: "history",
      phone: 0,
      keys: "Mod+Z",
      off: off || !look?.canUndo,
      keeps: true,
    }),
    press("redo", "Redo", drawn(Redo2), run("redo"), {
      group: "history",
      phone: 1,
      keys: "Mod+Y",
      off: off || !look?.canRedo,
      keeps: true,
    }),
    ...(print
      ? [
          press("print", "Print", drawn(Printer), print, {
            group: "history",
            phone: 90,
            keys: "Mod+P",
            off: !engine,
            reads: true,
          }),
        ]
      : []),
    press("paint", "Copy formatting to other cells", drawn(PaintRoller), run("paintFormat"), {
      group: "history",
      phone: 24,
      off: off || !look?.canPaint,
      on: look !== undefined && look.painting !== "off",
      twice: run("keepPaintingFormat"),
    }),
    list(
      "zoom",
      "Zoom",
      null,
      chosenList(
        String(look?.zoom ?? 100),
        ZOOMS.map((zoom) => ({
          value: String(zoom),
          label: `${zoom}%`,
          run: () => engine?.setZoom?.(zoom / 100),
        })),
      ),
      { group: "zoom", phone: 25, width: 72, shows: `${look?.zoom ?? 100}%`, reads: true },
    ),
    press(
      "currency",
      `Show as ${formats.currency.name.toLowerCase()}`,
      <span className="sht-tool-sign">{/\((.*)\)/.exec(formats.currency.name)?.[1]}</span>,
      () => engine?.setNumberFormat?.(formats.currency.pattern),
      { group: "number", phone: 13, keys: "Ctrl+Shift+4" },
    ),
    press(
      "percent",
      "Show as a percentage",
      drawn(Percent),
      () => engine?.setNumberFormat?.(formats.percent),
      { group: "number", phone: 14, keys: "Ctrl+Shift+5" },
    ),
    press("fewer", "Fewer decimal places", drawn(DecimalsArrowLeft), run("fewerDecimals"), {
      group: "number",
      phone: 15,
    }),
    press("decimals", "More decimal places", drawn(DecimalsArrowRight), run("moreDecimals"), {
      group: "number",
      phone: 16,
    }),
    list(
      "format",
      "Number format",
      <span className="sht-tool-sign">123</span>,
      (choose) => (
        <>
          <DropdownMenuRadioGroup value={look?.pattern ?? ""}>
            {formats.list.map((group, index) => (
              <Fragment key={group[0]?.name}>
                {index > 0 && <DropdownMenuSeparator />}
                {group.map(({ name, pattern, example }) => (
                  <DropdownMenuRadioItem
                    key={name}
                    value={pattern}
                    aria-label={name}
                    onSelect={choose(() => engine?.setNumberFormat?.(pattern))}
                  >
                    {name}
                    <span className="sht-example" aria-hidden="true">
                      {example}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </Fragment>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={choose(run("numberFormats"))}>
            More number formats…
          </DropdownMenuItem>
        </>
      ),
      {
        group: "number",
        phone: 8,
        width: 116,
        shows: formatName(formats, look?.pattern ?? ""),
        className: "sht-tool-format",
      },
    ),
    list(
      "font",
      "Font",
      <span className="sht-tool-sign">Aa</span>,
      (choose) => (
        <DropdownMenuRadioGroup value={font}>
          {[...new Set([font, ...FONTS])].sort().map((name) => (
            <DropdownMenuRadioItem
              key={name}
              value={name}
              style={{ fontFamily: `"${name}"` }}
              onSelect={choose(() => engine?.change?.({ kind: "font", name }))}
            >
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      ),
      { group: "font", phone: 17, width: 116, shows: font, className: "sht-tool-font" },
    ),
    {
      id: "size",
      width: 104,
      group: "size",
      phone: 9,
      draw: (labelled) => <FontSize engine={engine} look={look} off={off} labelled={labelled} />,
    },
    toggle("bold", "Bold", Bold, "bold", "Mod+B", look?.bold, { group: "text", phone: 2 }),
    toggle("italic", "Italic", Italic, "italic", "Mod+I", look?.italic, {
      group: "text",
      phone: 3,
    }),
    toggle("underline", "Underline", UnderlineIcon, "underline", "Mod+U", look?.underline, {
      group: "text",
      phone: 18,
    }),
    toggle(
      "strikethrough",
      "Strikethrough",
      Strikethrough,
      "strikethrough",
      "Mod+Shift+X",
      look?.strikethrough,
      { group: "text", phone: 19 },
    ),
    colour("textColour", "Text colour", Baseline, "Automatic", look?.textColour, 4),
    colour("fillColour", "Fill colour", PaintBucket, "No fill", look?.fillColour, 5),
    {
      id: "borders",
      width: 46,
      group: "cells",
      phone: 10,
      draw: (labelled) => (
        <Panel
          engine={engine}
          label="Borders"
          icon={drawn(Grid2x2)}
          labelled={labelled}
          off={off}
          panel={() => <BorderPanel engine={engine} />}
        />
      ),
    },
    list(
      "merge",
      "Merge cells",
      drawn(TableCellsMerge),
      (choose) => (
        <>
          <DropdownMenuItem onSelect={choose(run("merge"))}>Merge all</DropdownMenuItem>
          <DropdownMenuItem onSelect={choose(run("mergeAcross"))}>Merge each row</DropdownMenuItem>
          <DropdownMenuItem onSelect={choose(run("mergeDown"))}>Merge each column</DropdownMenuItem>
          <DropdownMenuItem disabled={!look?.merged} onSelect={choose(run("unmerge"))}>
            Unmerge
          </DropdownMenuItem>
        </>
      ),
      { group: "cells", phone: 12 },
    ),
    list(
      "align",
      "Align",
      // A cell with no side of its own puts numbers right and text left.
      drawn(look?.align ? Aligned[look.align] : AlignJustify),
      chosenList(look?.align ?? "", [
        { value: "left", label: "Left", icon: AlignLeft, run: run("alignLeft") },
        { value: "centre", label: "Centre", icon: AlignCenter, run: run("alignCentre") },
        { value: "right", label: "Right", icon: AlignRight, run: run("alignRight") },
      ]),
      { group: "align", phone: 6 },
    ),
    list(
      "vertical",
      "Align up or down",
      drawn(Upright[vertical]),
      chosenList(vertical, [
        { value: "top", label: "Top", icon: ArrowUpToLine, run: run("alignTop") },
        { value: "middle", label: "Middle", icon: FoldVertical, run: run("alignMiddle") },
        { value: "bottom", label: "Bottom", icon: ArrowDownToLine, run: run("alignBottom") },
      ]),
      { group: "align", phone: 7 },
    ),
    list(
      "wrap",
      "Text that doesn't fit",
      drawn(Wrapped[wrap]),
      chosenList(wrap, [
        { value: "overflow", label: "Overflow", icon: ArrowRightToLine, run: run("overflowText") },
        { value: "wrap", label: "Wrap", icon: WrapText, run: run("wrapText") },
        { value: "clip", label: "Clip", icon: Scissors, run: run("clipText") },
      ]),
      { group: "align", phone: 11 },
    ),
    list(
      "rotate",
      "Rotate text",
      <RotateText />,
      chosenList(
        String(turned),
        ROTATIONS.map(({ label, degrees }) => ({
          value: String(degrees ?? "stacked"),
          label,
          run:
            degrees === undefined
              ? run("stackText")
              : () => engine?.change?.({ kind: "rotate", degrees }),
        })),
      ),
      { group: "align", phone: 26 },
    ),
    press("link", "Insert link", drawn(LinkIcon), () => engine?.editLink?.(), {
      group: "insert",
      phone: 20,
      keys: "Mod+K",
    }),
    ...(comment
      ? [
          press("comment", "Add comment", drawn(MessageSquarePlus), comment, {
            group: "insert",
            phone: 21,
            reads: true,
            off: !engine || commentOff !== undefined,
            reason: commentOff,
            keys: COMMENT_KEYS,
          }),
        ]
      : []),
    ...(chart
      ? [
          press("chart", "Insert chart", drawn(ChartColumn), chart, {
            group: "insert",
            phone: 22,
          }),
        ]
      : []),
    press(
      "filter",
      filtered ? "Remove filter" : "Create a filter",
      drawn(Funnel),
      () => engine?.toggleFilter?.(),
      {
        group: "insert",
        phone: 23,
        off: !engine,
        reads: true,
        on: filtered,
      },
    ),
    list(
      "functions",
      "Functions",
      drawn(Sigma),
      (choose) => (
        <>
          {TOTALS.map(({ label, action }) => (
            <DropdownMenuItem key={action} onSelect={choose(run(action))}>
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={choose(run("moreFunctions"))}>
            More functions…
          </DropdownMenuItem>
        </>
      ),
      { group: "insert", phone: 13.5 },
    ),
  ];
  const offered = all.filter((tool) => !viewOnly || tool.reads);
  if (phone) offered.sort((a, b) => a.phone - b.phone);
  let shown = offered;
  if (!phone && width > 0) {
    // Allow for the bar's padding on both sides. On a tablet keep Bold and Italic
    // within reach while typing. Number format still offers currency and percent.
    const room = width - 16;
    shown = fitting(offered, room);
    if (!viewOnly && !shown.some((tool) => tool.id === "italic"))
      shown = fitting(
        offered.filter(
          (tool) => tool.group !== "zoom" && (tool.group !== "number" || tool.id === "format"),
        ),
        room,
      );
  }
  const now: Run = (todo) => void todo();
  const chosen = useRef<() => unknown>(undefined);
  const later: Run = (todo) => {
    chosen.current = todo;
    setMore(false);
  };
  return (
    <TooltipProvider delayDuration={400}>
      <div
        ref={bar}
        role="toolbar"
        aria-label="Formatting"
        aria-orientation="horizontal"
        className="sht-toolbar"
        data-phone={phone || undefined}
        onKeyDown={rove}
        onFocus={(event) => {
          if ((event.target as HTMLElement).matches("[data-tool]"))
            settle(event.target as HTMLElement);
        }}
      >
        {shown.map((tool, index) => (
          <Fragment key={tool.id}>
            {!phone && index > 0 && shown[index - 1]?.group !== tool.group && (
              <span className="sht-tool-line" aria-hidden="true" />
            )}
            {tool.draw(false, now)}
          </Fragment>
        ))}
        {shown.length < offered.length && (
          <Popover open={more} onOpenChange={setMore}>
            <PopoverTrigger asChild>
              <Tool
                label="More tools"
                icon={drawn(EllipsisVertical)}
                labelled={false}
                className="sht-tool-more"
              />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              collisionPadding={8}
              className="sht-more-tools"
              aria-label="More tools"
              onKeyDownCapture={climb}
              onCloseAutoFocus={(event) => {
                const todo = chosen.current;
                chosen.current = undefined;
                if (!todo) return;
                event.preventDefault();
                engine?.focus?.();
                void todo();
              }}
            >
              {offered
                .filter((tool) => !shown.includes(tool))
                .map((tool) => (
                  <Fragment key={tool.id}>{tool.draw(true, later)}</Fragment>
                ))}
            </PopoverContent>
          </Popover>
        )}
      </div>
    </TooltipProvider>
  );
}
