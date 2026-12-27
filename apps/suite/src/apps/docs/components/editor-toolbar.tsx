// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Kbd,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import {
  AlignLeft,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  ListFilter,
  MessageSquarePlus,
  MoreHorizontal,
  Palette,
  Printer,
  Table2,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useHorizontalStep } from "@/lib/horizontal-step";
import type { EditorAction } from "../editor/actions";
import { focusDocument } from "../editor/focus";
import { indentDocument } from "../editor/formatting";
import { keyboardLabel } from "../lib/editor/logic";
import { FONT_FAMILIES } from "../lib/editor/styles";
import { DocsSelect } from "./docs-select";
import { SpacingItems, ZOOMS } from "./editor-menubar";
import { ColourPopover, FontSelect, FontSizeControl } from "./formatting-controls";
import { tableCommands } from "./table-actions";

// What stays on the bar when it is too narrow for everything, first to last.
const PRIORITY = [
  "Undo",
  "Paragraph style",
  "Table",
  "Bold",
  "Italic",
  "Checklist",
  "Bulleted list",
  "Redo",
  "Underline",
  "Link",
  "Add comment",
  "Numbered list",
  "Insert image",
  "Font size",
  "Font family",
  "Text colour",
  "Highlight colour",
  "Text alignment",
  "Line and paragraph spacing",
  "Decrease indent",
  "Increase indent",
  "Clear formatting",
  "Zoom",
  "Print",
];
const DIVIDER = 13;
/** Already offered by the style list or the menus, so More does not repeat them. */
const ELSEWHERE = new Set([
  "Normal text",
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Quote",
  "Code block",
  "Highlight",
  "Find and replace",
  "Word count",
]);

export function ToolButton({
  action,
  mac,
  disabled = false,
}: {
  action: EditorAction;
  mac: boolean;
  disabled?: boolean;
}) {
  const Icon = action.icon;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={action.label}
            aria-pressed={action.active}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={action.run}
          >
            <Icon aria-hidden="true" size={18} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {action.label}
          {action.keys && (
            <>
              {" "}
              <Kbd>{keyboardLabel(action.keys, mac)}</Kbd>
            </>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
/** Stays focusable while it is unavailable, so the reason can be read out. */
export function CommentButton({
  label,
  run,
  reason,
}: {
  label: string;
  run: () => void;
  reason: string | undefined;
}) {
  const id = useId();
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-disabled={!!reason}
            aria-describedby={reason ? id : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!reason) run();
            }}
          >
            <MessageSquarePlus aria-hidden="true" size={18} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{reason ? `${label}. ${reason}` : label}</TooltipContent>
      </Tooltip>
      {reason && (
        <span id={id} className="su-sr-only">
          {reason}
        </span>
      )}
    </TooltipProvider>
  );
}
const BLOCK_STYLES = [
  { value: "paragraph", label: "Normal text" },
  { value: "h1", label: "Heading 1", style: { fontSize: 22, fontWeight: 600 } },
  { value: "h2", label: "Heading 2", style: { fontSize: 18, fontWeight: 600 } },
  { value: "h3", label: "Heading 3", style: { fontSize: 15, fontWeight: 600 } },
  { value: "quote", label: "Quote", style: { fontStyle: "italic" } },
  { value: "code", label: "Code block", style: { fontFamily: "var(--font-mono)" } },
];
export function blockStyle(editor: Editor): string {
  if (editor.isActive("heading")) return `h${editor.getAttributes("heading").level}`;
  if (editor.isActive("blockquote")) return "quote";
  return editor.isActive("codeBlock") ? "code" : "paragraph";
}
export function BlockSelect({ editor, label = "Block type" }: { editor: Editor; label?: string }) {
  return (
    <DocsSelect
      label={label}
      className="docs-style-select"
      value={blockStyle(editor)}
      options={BLOCK_STYLES}
      change={(value) => {
        const c = editor.chain();
        if (value === "paragraph") c.setParagraph().run();
        else if (value === "quote") c.toggleBlockquote().run();
        else if (value === "code") c.toggleCodeBlock().run();
        else c.toggleHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 }).run();
      }}
      done={() => focusDocument(editor)}
    />
  );
}
export function EditorToolbar({
  editor,
  actions,
  mac,
  online,
  zoom = 100,
  setZoom = () => {},
  print = () => {},
  comment,
  modeControl,
}: {
  editor: Editor;
  actions: EditorAction[];
  mac: boolean;
  online: boolean;
  zoom?: number;
  setZoom?: (value: number) => void;
  print?: () => void;
  comment?: { run: () => void; reason: string | undefined };
  modeControl?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLElement | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const [width, setWidth] = useState(0);
  const horizontal = useHorizontalStep();
  const compact = width < 600;
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(!!window.matchMedia?.("(pointer: coarse)").matches), []);
  const [colour, setColour] = useState<"color" | "backgroundColor" | null>(null);
  const colourAnchor = useRef<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const choose = (run: () => void) => () => {
    pending.current = run;
  };
  const afterClose = (event: Event) => {
    const run = pending.current;
    if (run) {
      event.preventDefault();
      pending.current = null;
      run();
    }
  };
  const controls = () =>
    Array.from(ref.current?.querySelectorAll<HTMLElement>("button,select,input") ?? []).filter(
      (control) => !control.matches(":disabled"),
    );
  const rove = (target: HTMLElement) => {
    active.current = target;
    for (const control of controls()) control.tabIndex = control === target ? 0 : -1;
  };
  useLayoutEffect(() => {
    const available = controls();
    const target =
      active.current && available.includes(active.current) ? active.current : available[0];
    if (target) rove(target);
  });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const menuAction = (action: EditorAction) => (
    <DropdownMenuItem
      key={action.label}
      disabled={!online && action.label === "Insert image"}
      textValue={action.label}
      onSelect={choose(() => {
        action.run();
        if (
          !action.opensControl &&
          !document.querySelector('[role="dialog"], [role="alertdialog"]')
        )
          editor.commands.focus();
      })}
    >
      {action.label}
      {action.keys && (
        <>
          {" "}
          <Kbd>{keyboardLabel(action.keys, mac)}</Kbd>
        </>
      )}
    </DropdownMenuItem>
  );
  const dropdown = (label: string, icon: typeof AlignLeft, items: ReactNode) => {
    const Icon = icon;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" size="icon-sm" label={label}>
            <Icon aria-hidden="true" size={18} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="docs-editor-menu" onCloseAutoFocus={afterClose}>
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };
  const align = actions.filter((action) =>
    ["Align left", "Align centre", "Align right", "Justify"].includes(action.label),
  );
  const groups: {
    label: string;
    /** Controls in one section sit together; a line separates it from the next. */
    section: string;
    width: number;
    control: ReactNode;
    overflow: ReactNode;
  }[] = [];
  const addAction = (section: string, label: string) => {
    const action = actions.find((action) => action.label === label);
    if (action)
      groups.push({
        label,
        section,
        width: 34,
        control: (
          <ToolButton action={action} mac={mac} disabled={!online && label === "Insert image"} />
        ),
        overflow: menuAction(action),
      });
  };
  addAction("history", "Undo");
  addAction("history", "Redo");
  groups.push({
    label: "Print",
    section: "history",
    width: 34,
    control: (
      <IconButton variant="ghost" size="icon-sm" label="Print" onClick={print}>
        <Printer aria-hidden="true" size={18} />
      </IconButton>
    ),
    overflow: <DropdownMenuItem onSelect={choose(print)}>Print</DropdownMenuItem>,
  });
  groups.push({
    label: "Zoom",
    section: "zoom",
    width: 80,
    control: (
      <DocsSelect
        label="Zoom"
        className="docs-zoom-select"
        value={String(zoom)}
        options={ZOOMS.map((value) => ({ value: String(value), label: `${value}%` }))}
        change={(value) => setZoom(Number(value))}
        done={() => focusDocument(editor)}
      />
    ),
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Zoom</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          {ZOOMS.map((value) => (
            <DropdownMenuItem key={value} onSelect={choose(() => setZoom(value))}>
              {value}%
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  groups.push({
    label: "Paragraph style",
    section: "style",
    width: compact ? 88 : 126,
    control: <BlockSelect editor={editor} />,
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Paragraph style</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          {actions
            .filter((action) =>
              [
                "Normal text",
                "Heading 1",
                "Heading 2",
                "Heading 3",
                "Quote",
                "Code block",
              ].includes(action.label),
            )
            .map(menuAction)}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  groups.push({
    label: "Font family",
    section: "font",
    width: 134,
    control: <FontSelect editor={editor} />,
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Font family</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          {FONT_FAMILIES.map((font) => (
            <DropdownMenuItem
              key={font.value}
              onSelect={choose(() => {
                editor.chain().focus().setFontFamily(font.value).run();
              })}
            >
              {font.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  groups.push({
    label: "Font size",
    section: "size",
    width: touch ? 134 : 114,
    control: <FontSizeControl editor={editor} />,
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Font size</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          <div className="docs-size-menu">
            <FontSizeControl editor={editor} />
          </div>
          {[8, 10, 11, 12, 14, 18, 24, 36, 48, 72, 96].map((value) => (
            <DropdownMenuItem
              key={value}
              onSelect={choose(() => {
                editor.chain().focus().setFontSize(`${value}pt`).run();
              })}
            >
              {value} pt
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  for (const label of ["Bold", "Italic", "Underline"]) addAction("text", label);
  for (const [kind, label, Icon] of [
    ["color", "Text colour", Palette],
    ["backgroundColor", "Highlight colour", Highlighter],
  ] as const)
    groups.push({
      label,
      section: "text",
      width: 34,
      control: (
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={label}
          aria-haspopup="dialog"
          aria-expanded={colour === kind}
          onClick={(event) => {
            colourAnchor.current = event.currentTarget;
            setColour(kind);
          }}
        >
          <Icon aria-hidden="true" size={18} />
        </IconButton>
      ),
      overflow: (
        <DropdownMenuItem
          onSelect={choose(() => {
            colourAnchor.current = moreRef.current;
            setColour(kind);
          })}
        >
          {label}
        </DropdownMenuItem>
      ),
    });
  if (editor.isActive("table")) {
    const items = tableCommands(editor).map(([label, run, disabled = false]) => (
      <DropdownMenuItem key={label} disabled={disabled} onSelect={choose(run)}>
        {label}
      </DropdownMenuItem>
    ));
    groups.push({
      label: "Table",
      section: "table",
      width: 34,
      control: dropdown("Table", Table2, items),
      overflow: (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Table</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="docs-editor-menu">{items}</DropdownMenuSubContent>
        </DropdownMenuSub>
      ),
    });
  }
  addAction("insert", "Link");
  if (comment)
    groups.push({
      label: "Add comment",
      section: "insert",
      width: 34,
      control: <CommentButton label="Add comment" {...comment} />,
      overflow: (
        <DropdownMenuItem disabled={!!comment.reason} onSelect={choose(comment.run)}>
          Add comment
        </DropdownMenuItem>
      ),
    });
  addAction("insert", "Insert image");
  groups.push({
    label: "Text alignment",
    section: "paragraph",
    width: 34,
    control: dropdown("Text alignment", AlignLeft, align.map(menuAction)),
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Text alignment</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          {align.map(menuAction)}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  groups.push({
    label: "Line and paragraph spacing",
    section: "paragraph",
    width: 34,
    control: dropdown(
      "Line and paragraph spacing",
      ListFilter,
      <SpacingItems editor={editor} choose={choose} />,
    ),
    overflow: (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Line and paragraph spacing</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="docs-editor-menu">
          <SpacingItems editor={editor} choose={choose} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ),
  });
  for (const label of ["Checklist", "Bulleted list", "Numbered list"]) addAction("lists", label);
  for (const [label, direction, Icon] of [
    ["Decrease indent", -1, IndentDecrease],
    ["Increase indent", 1, IndentIncrease],
  ] as const) {
    const run = () => {
      indentDocument(editor, direction);
    };
    groups.push({
      label,
      section: "lists",
      width: 34,
      control: (
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={run}
        >
          <Icon aria-hidden="true" size={18} />
        </IconButton>
      ),
      overflow: <DropdownMenuItem onSelect={choose(run)}>{label}</DropdownMenuItem>,
    });
  }
  addAction("clear", "Clear formatting");
  // Controls keep their order on the bar and leave for More from the end of PRIORITY.
  const button = touch ? 40 : 34;
  const size = (group: (typeof groups)[number]) => (group.width === 34 ? button : group.width);
  const ranked = groups.toSorted((a, b) => PRIORITY.indexOf(a.label) - PRIORITY.indexOf(b.label));
  const shown = new Set<string>();
  let used = button + (modeControl ? (compact ? button : 134) : 0);
  for (const group of ranked) {
    const divider =
      compact || ranked.some((other) => shown.has(other.label) && other.section === group.section)
        ? 0
        : DIVIDER;
    used += size(group) + divider;
    // Undo and the paragraph style stay whatever the width.
    if (used > width && shown.size >= 2) break;
    shown.add(group.label);
  }
  const visible = groups.filter((group) => shown.has(group.label));
  const hidden = groups.filter((group) => !shown.has(group.label));
  return (
    <div
      ref={ref}
      className="docs-toolbar"
      role="toolbar"
      aria-label="Formatting"
      onFocusCapture={(event) => {
        const control = (event.target as HTMLElement).closest<HTMLElement>("button,select,input");
        if (control && controls().includes(control)) rove(control);
      }}
      onKeyDown={(event) => {
        if (
          !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        const available = controls();
        const index = available.indexOf(event.target as HTMLElement);
        if (index < 0) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? available.length - 1
              : (index + horizontal(event.key) + available.length) % available.length;
        const target = available[next];
        if (target) {
          rove(target);
          target.focus();
        }
      }}
    >
      {visible.map((group, index) => (
        <div
          className="docs-toolbar-control"
          data-section-start={
            (index > 0 && visible[index - 1]?.section !== group.section) || undefined
          }
          key={group.label}
        >
          {group.control}
        </div>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" size="icon-sm" label="More formatting" ref={moreRef}>
            <MoreHorizontal aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={compact ? "start" : "end"}
          className="docs-more-menu docs-editor-menu"
          onCloseAutoFocus={afterClose}
        >
          <DropdownMenuLabel>More</DropdownMenuLabel>
          {hidden.map((group) => (
            <div key={group.label}>{group.overflow}</div>
          ))}
          <DropdownMenuSeparator />
          {actions
            .filter(
              (action) =>
                !ELSEWHERE.has(action.label) &&
                !align.includes(action) &&
                !groups.some((group) => group.label === action.label),
            )
            .map(menuAction)}
          {editor.isActive("image") && (
            <>
              <DropdownMenuSeparator />
              {[25, 50, 75, 100].map((value) => (
                <DropdownMenuItem
                  key={value}
                  onSelect={choose(() => {
                    editor
                      .chain()
                      .focus()
                      .updateAttributes("image", {
                        width: Math.round((editor.view.dom.clientWidth * value) / 100),
                      })
                      .run();
                  })}
                >
                  Image width {value}%
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                onSelect={choose(() => {
                  editor.chain().focus().deleteSelection().run();
                })}
              >
                Remove image
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {modeControl}
      {colour && (
        <ColourPopover
          editor={editor}
          kind={colour}
          anchor={colourAnchor}
          close={() => setColour(null)}
        />
      )}
    </div>
  );
}
