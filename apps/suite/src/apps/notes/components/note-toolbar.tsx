// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Brush,
  Camera,
  Heading,
  ImagePlus,
  Images,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  Mic,
  MoreHorizontal,
  Pencil,
  Redo2,
  Strikethrough,
  Trash2,
  Undo2,
} from "lucide-react";
import { Fragment, type KeyboardEvent, useEffect, useReducer, useState } from "react";
import { useHorizontalStep } from "@/lib/horizontal-step";
import { stepTask } from "../editor/checklist";
import { isRecording } from "../lib/recordings";
import { useMedia, usePhoneLayout } from "./use-note-images";

interface Tool {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  /** Shown as a button where there is little room; the rest go to the menu there. */
  first?: boolean;
  active?: boolean;
  disabled?: boolean;
}

function moveFocus(event: KeyboardEvent<HTMLElement>, horizontal: number) {
  if (!horizontal && event.key !== "Home" && event.key !== "End") return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  let at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  const by = horizontal || (event.key === "End" ? -1 : 1);
  if (event.key === "Home") at = -1;
  if (event.key === "End") at = buttons.length;
  for (let step = 0; step < buttons.length; step++) {
    at = (at + by + buttons.length) % buttons.length;
    const target = buttons[at];
    if (target && !target.disabled && target.getAttribute("aria-disabled") !== "true")
      return target.focus();
  }
}

/** Formatting for the open note: one row of icons, with the rest in a menu. */
export function NoteToolbar({
  editor,
  onImage,
  onPictures,
  onCamera,
  onImageAlt,
  onDraw,
  onChangeDrawing,
  onRecord,
  onLink,
  announce,
}: {
  editor: Editor;
  /** Absent where pictures can't be added. */
  onImage?: () => void;
  onPictures?: (() => void) | undefined;
  /** Takes a photo, on a phone or tablet. */
  onCamera?: () => void;
  onImageAlt?: () => void;
  onDraw?: () => void;
  /** Present while the picture that is selected is a drawing. */
  onChangeDrawing?: (() => void) | undefined;
  /** Absent where nothing can be recorded. */
  onRecord?: (() => void) | undefined;
  onLink: () => void;
  announce: (message: string) => void;
}) {
  const narrow = usePhoneLayout();
  const compact = useMedia("(max-width: 349px)");
  const horizontal = useHorizontalStep();
  // A computer's file dialog has no camera to open.
  const handheld = useMedia("(pointer: coarse)");
  const [entry, setEntry] = useState("checklist");
  // Buttons follow the caret and undo history, which change without the note's text changing.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    editor.on("transaction", redraw);
    return () => {
      editor.off("transaction", redraw);
    };
  }, [editor]);
  const chain = () => editor.chain().focus();
  const step = (direction: Parameters<typeof stepTask>[1]) => () => {
    const message = stepTask(editor, direction);
    if (message) announce(message);
    editor.commands.focus();
  };
  const inChecklist = editor.isActive("taskItem");
  const groups: Tool[][] = [
    [
      {
        id: "checklist",
        label: "Checklist",
        icon: ListTodo,
        first: true,
        active: editor.isActive("taskList"),
        run: () => chain().toggleTaskList().run(),
      },
      {
        id: "bullets",
        label: "Bullet list",
        icon: List,
        first: !onDraw && !onRecord,
        active: editor.isActive("bulletList"),
        run: () => chain().toggleBulletList().run(),
      },
      {
        id: "numbers",
        label: "Numbered list",
        icon: ListOrdered,
        active: editor.isActive("orderedList"),
        run: () => chain().toggleOrderedList().run(),
      },
    ],
    [
      {
        id: "bold",
        label: "Bold",
        icon: Bold,
        first: !compact || !onRecord,
        active: editor.isActive("bold"),
        run: () => chain().toggleBold().run(),
      },
      {
        id: "italic",
        label: "Italic",
        icon: Italic,
        active: editor.isActive("italic"),
        run: () => chain().toggleItalic().run(),
      },
      {
        id: "strike",
        label: "Strikethrough",
        icon: Strikethrough,
        active: editor.isActive("strike"),
        run: () => chain().toggleStrike().run(),
      },
      {
        id: "heading",
        label: "Heading",
        icon: Heading,
        first: !onDraw && !onRecord,
        active: editor.isActive("heading"),
        run: () => chain().toggleHeading({ level: 2 }).run(),
      },
    ],
    [
      ...(onImage
        ? [
            {
              id: "image",
              label: "Add image",
              icon: ImagePlus,
              first: true,
              run: onImage,
            },
          ]
        : []),
      ...(onPictures
        ? [{ id: "pictures", label: "Photos or Drive", icon: Images, run: onPictures }]
        : []),
      ...(onCamera && handheld
        ? [{ id: "camera", label: "Take a photo", icon: Camera, first: true, run: onCamera }]
        : []),
      ...(onDraw ? [{ id: "draw", label: "Draw", icon: Brush, first: true, run: onDraw }] : []),
      ...(onRecord
        ? [{ id: "record", label: "Record", icon: Mic, first: true, run: onRecord }]
        : []),
      {
        id: "link",
        label: "Link",
        icon: LinkIcon,
        active: editor.isActive("link"),
        run: onLink,
      },
    ],
    [
      {
        id: "undo",
        label: "Undo",
        icon: Undo2,
        disabled: !editor.can().undo(),
        run: () => chain().undo().run(),
      },
      {
        id: "redo",
        label: "Redo",
        icon: Redo2,
        disabled: !editor.can().redo(),
        run: () => chain().redo().run(),
      },
    ],
  ];
  // These only make sense for what is selected, so they appear with it.
  const sound = isRecording(String(editor.getAttributes("image").src ?? ""));
  const imageTools: Tool[] = editor.isActive("image")
    ? [
        ...(onChangeDrawing
          ? [{ id: "drawing", label: "Change drawing", icon: Brush, run: onChangeDrawing }]
          : []),
        ...(onImageAlt && !sound
          ? [{ id: "image-alt", label: "Edit alt text", icon: Pencil, run: onImageAlt }]
          : []),
        {
          id: "image-remove",
          label: sound ? "Remove recording" : "Remove image",
          icon: Trash2,
          run: () => chain().deleteSelection().run(),
        },
      ]
    : [];
  const itemTools: Tool[] = inChecklist
    ? [
        { id: "item-up", label: "Move item up", icon: ArrowUp, run: step("up") },
        { id: "item-down", label: "Move item down", icon: ArrowDown, run: step("down") },
        { id: "item-in", label: "Indent item", icon: IndentIncrease, run: step("indent") },
        { id: "item-out", label: "Outdent item", icon: IndentDecrease, run: step("outdent") },
      ]
    : [];
  const row = [...groups, ...(narrow ? [] : [imageTools])]
    .map((tools) => tools.filter((tool) => !narrow || tool.first))
    .filter((tools) => tools.length);
  const menu = narrow
    ? [...imageTools, ...itemTools, ...groups.flat().filter((tool) => !tool.first)]
    : itemTools;
  // Keep a tab stop when Record disappears, the menu closes or a phone turns sideways.
  const inRow = row.some((group) => group.some((tool) => tool.id === entry && !tool.disabled));
  const tabStop = inRow || (entry === "more" && menu.length) ? entry : "checklist";
  return (
    <div
      className="notes-toolbar"
      role="toolbar"
      aria-label="Note formatting"
      onKeyDown={(event) => moveFocus(event, horizontal(event.key))}
    >
      {row.map((tools, index) => (
        <Fragment key={tools[0]?.id}>
          {index > 0 && !narrow && <span className="notes-toolbar-gap" aria-hidden="true" />}
          {tools.map(({ id, label, icon: Icon, active, disabled, run }) => (
            <IconButton
              key={id}
              label={label}
              variant="ghost"
              tabIndex={id === tabStop ? 0 : -1}
              onFocus={() => setEntry(id)}
              aria-pressed={active}
              disabled={disabled ?? false}
              // Keep the caret, and a phone's keyboard, where they are.
              onMouseDown={(event) => event.preventDefault()}
              onClick={run}
            >
              <Icon size={18} aria-hidden="true" />
            </IconButton>
          ))}
        </Fragment>
      ))}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton
            label="More formatting"
            variant="ghost"
            tabIndex={tabStop === "more" ? 0 : -1}
            onFocus={() => setEntry("more")}
            disabled={!menu.length}
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          // The chosen tool already put focus back in the text.
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {menu.map(({ id, label, icon: Icon, disabled, run }) => (
            <DropdownMenuItem key={id} disabled={disabled ?? false} onSelect={run}>
              <Icon aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
