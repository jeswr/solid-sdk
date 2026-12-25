// AUTHORED-BY Claude Opus 5.6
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
  Camera,
  Heading,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  MoreHorizontal,
  Pencil,
  PenLine,
  Redo2,
  Strikethrough,
  Trash2,
  Undo2,
} from "lucide-react";
import { Fragment, type KeyboardEvent, useEffect, useReducer, useState } from "react";
import { stepTask } from "../editor/checklist";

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

/** Whether the window is a phone's, where the toolbar has room for a handful of buttons. */
export const useNarrowWindow = () => useMedia("(max-width: 639px)");

function useMedia(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
  const at = buttons.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (at + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  for (const button of buttons) button.tabIndex = -1;
  const target = buttons[next] as HTMLElement;
  target.tabIndex = 0;
  target.focus();
}

/** Formatting for the open note: one row of icons, with the rest in a menu. */
export function NoteToolbar({
  editor,
  onImage,
  onCamera,
  onImageAlt,
  onDraw,
  onChangeDrawing,
  onLink,
  announce,
}: {
  editor: Editor;
  /** Absent where pictures can't be added. */
  onImage?: () => void;
  /** Takes a photo, on a phone or tablet. */
  onCamera?: () => void;
  onImageAlt?: () => void;
  onDraw?: () => void;
  /** Present while the picture that is selected is a drawing. */
  onChangeDrawing?: (() => void) | undefined;
  onLink: () => void;
  announce: (message: string) => void;
}) {
  const narrow = useNarrowWindow();
  // A computer's file dialog has no camera to open.
  const handheld = useMedia("(pointer: coarse)");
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
        first: true,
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
        first: true,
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
        first: true,
        active: editor.isActive("heading"),
        run: () => chain().toggleHeading({ level: 2 }).run(),
      },
    ],
    [
      ...(onImage
        ? [{ id: "image", label: "Add image", icon: ImagePlus, first: true, run: onImage }]
        : []),
      ...(onCamera && handheld
        ? [{ id: "camera", label: "Take a photo", icon: Camera, first: true, run: onCamera }]
        : []),
      ...(onDraw ? [{ id: "draw", label: "Draw", icon: PenLine, first: true, run: onDraw }] : []),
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
  const imageTools: Tool[] = editor.isActive("image")
    ? [
        ...(onChangeDrawing
          ? [{ id: "drawing", label: "Change drawing", icon: PenLine, run: onChangeDrawing }]
          : []),
        ...(onImageAlt
          ? [{ id: "image-alt", label: "Edit alt text", icon: Pencil, run: onImageAlt }]
          : []),
        {
          id: "image-remove",
          label: "Remove image",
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
  let serial = 0;
  return (
    <div
      className="notes-toolbar"
      role="toolbar"
      aria-label="Note formatting"
      onKeyDown={moveFocus}
    >
      {row.map((tools, index) => (
        <Fragment key={tools[0]?.id}>
          {index > 0 && !narrow && <span className="notes-toolbar-gap" aria-hidden="true" />}
          {tools.map(({ id, label, icon: Icon, active, disabled, run }) => (
            <IconButton
              key={id}
              label={label}
              variant="ghost"
              tabIndex={serial++ === 0 ? 0 : -1}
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
          <IconButton label="More formatting" variant="ghost" tabIndex={-1} disabled={!menu.length}>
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
