// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { linkPresentation } from "@jeswr/solid-publish";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  toast,
} from "@jeswr/suite-ui";
import { Placeholder } from "@tiptap/extensions";
import { NodeSelection } from "@tiptap/pm/state";
import { isInTable, selectedRect } from "@tiptap/pm/tables";
import {
  type Editor,
  EditorContent,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
} from "@tiptap/react";
import {
  Bold,
  ChevronDown,
  Code,
  CodeXml,
  Columns2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  RectangleHorizontal,
  Redo2,
  Rows2,
  Star,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useContext,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { shortcutKeys } from "../../slides/components/shortcut-keys";
import { afterBlock, changeColumns, columnsHere, insertColumns } from "../lib/body/columns";
import { insertPictures as insertInto, writeBelowPicture } from "../lib/body/insert";
import { looksLikeMarkdown, type OpenedBody, openBody } from "../lib/body/parse";
import { bodyExtensions, MAX_SIDE_BY_SIDE, Picture, writeByTable } from "../lib/body/schema";
import { closeBody } from "../lib/body/serialize";
import { isOwnPicture, ownPastedHtml, PICTURE_ACCEPT } from "../lib/pictures";
import { usePublish } from "../state/publish-context";
import { LinkForm, type Linking } from "./link-form";
import { usePictures } from "./private-pictures";

interface PictureTools {
  siteUrl: string;
  cover: string;
  setCover: (url: string) => void;
}
const Tools = createContext<PictureTools | null>(null);

/** The picture before this one, if that is what stands before it, and whether one follows beside. */
function neighbours(editor: Editor, getPos: NodeViewProps["getPos"]) {
  const at = getPos();
  if (at === undefined || at > editor.state.doc.content.size)
    return { after: false, before: false };
  const place = editor.state.doc.resolve(at);
  const next = place.parent.maybeChild(place.index() + 1);
  return {
    after: place.nodeBefore?.type.name === "picture",
    before: next?.type.name === "picture" && next.attrs.beside === true,
  };
}
function PictureView({
  editor,
  getPos,
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const { session } = usePublish();
  const { siteUrl, cover, setCover } = useContext(Tools) as PictureTools;
  const id = useId();
  const src = node.attrs.src as string;
  const own = isOwnPicture(src, siteUrl);
  const { loaded, failed } = usePictures(session, own ? [src] : []);
  const shown = loaded.get(src);
  const near = useEditorState({ editor, selector: () => neighbours(editor, getPos) });
  const beside = near.after && node.attrs.beside === true;
  return (
    <NodeViewWrapper
      className="pub-picture"
      data-selected={selected || undefined}
      data-row={beside || near.before || undefined}
    >
      <div className="pub-picture-frame" contentEditable={false} data-drag-handle="">
        {shown ? (
          // biome-ignore lint/performance/noImgElement: private bytes read as their owner
          <img src={shown} alt={node.attrs.alt} referrerPolicy="no-referrer" />
        ) : (
          <p role="status">
            {!own
              ? "Picture from another site. Its address is kept."
              : failed
                ? "This picture couldn't be loaded."
                : "Loading picture…"}
          </p>
        )}
        <div className="pub-picture-tools">
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={cover === src}
            title={cover === src ? "Cover picture" : "Use as cover"}
            onClick={() => setCover(cover === src ? "" : src)}
          >
            <Star size={14} aria-hidden="true" fill={cover === src ? "currentColor" : "none"} />
            <span className="pub-cover-words">
              {cover === src ? "Cover picture" : "Use as cover"}
            </span>
          </Button>
          {near.after && (
            <IconButton
              variant="secondary"
              size="icon-sm"
              label="Next to the picture before"
              aria-pressed={beside}
              onClick={() => updateAttributes({ beside: !beside })}
            >
              {beside ? (
                <Rows2 size={14} aria-hidden="true" />
              ) : (
                <Columns2 size={14} aria-hidden="true" />
              )}
            </IconButton>
          )}
          <IconButton
            variant="secondary"
            size="icon-sm"
            label="Remove picture"
            onClick={deleteNode}
          >
            <Trash2 size={14} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <div className="pub-picture-words" contentEditable={false}>
        <Label htmlFor={`${id}-alt`}>Description</Label>
        <Input
          id={`${id}-alt`}
          value={node.attrs.alt}
          maxLength={500}
          placeholder="What it shows, for people who can't see it"
          onChange={(event) => updateAttributes({ alt: event.target.value })}
        />
        <Label htmlFor={`${id}-caption`}>Caption</Label>
        <Input
          id={`${id}-caption`}
          value={node.attrs.title}
          maxLength={500}
          placeholder="Shown under the picture, if you like"
          onChange={(event) => updateAttributes({ title: event.target.value })}
        />
        {!own && (
          <p className="pub-muted">
            This picture is loaded from another website, which can see who opens your page.
          </p>
        )}
      </div>
    </NodeViewWrapper>
  );
}
const extensions = [
  ...bodyExtensions.map((extension) =>
    extension === Picture
      ? Picture.extend({ addNodeView: () => ReactNodeViewRenderer(PictureView) })
      : extension,
  ),
  Placeholder.configure({ placeholder: "Write something…" }),
];

export interface BodyEditorHandle {
  focus(): void;
}
export function BodyEditor({
  opened,
  siteUrl,
  cover,
  onCover,
  onChange,
  addPicture,
  theme,
  before,
  ref,
}: {
  /** The text as it was opened; blocks nobody touches keep its exact Markdown. */
  opened: OpenedBody;
  siteUrl: string;
  cover: string;
  onCover: (url: string) => void;
  onChange: (markdown: string) => void;
  /** Keep a picture and give its address. */
  addPicture: (file: File) => Promise<string>;
  theme: string;
  /** The title, between the toolbar and the text. */
  before: ReactNode;
  ref?: Ref<BodyEditorHandle>;
}) {
  const [adding, setAdding] = useState(0);
  const [linking, setLinking] = useState<Linking>(false);
  const latest = useRef({ onChange, addPicture });
  latest.current = { onChange, addPicture };
  const live = useRef<Editor | null>(null);
  async function insertPictures(files: readonly File[], at?: number) {
    const sources: string[] = [];
    setAdding((count) => count + files.length);
    for (const file of files) {
      try {
        sources.push(await latest.current.addPicture(file));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "That picture couldn't be added.", {
          id: "publish-picture",
        });
      } finally {
        setAdding((count) => count - 1);
      }
    }
    const editor = live.current;
    // Closed while they were on their way: they are kept, but there is nowhere to show them.
    if (sources.length && editor && !editor.isDestroyed) insertInto(editor, sources, at);
  }
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    content: {
      type: "doc",
      content: opened.content.length ? opened.content : [{ type: "paragraph" }],
    },
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "Text",
        "aria-multiline": "true",
        class: "pub-body",
        spellcheck: "true",
      },
      handleKeyDown: (_view, event) => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return false;
        event.preventDefault();
        if (live.current?.can().setMark("link")) setLinking("link");
        else toast.info("Put the cursor in ordinary text to add a link.");
        return true;
      },
      handleTextInput: (view, _from, _to, text) => {
        if (!(view.state.selection instanceof NodeSelection)) return false;
        writeBelowPicture(view);
        view.dispatch(view.state.tr.insertText(text).scrollIntoView());
        return true;
      },
      transformPastedHTML: (html) => {
        const { html: kept, dropped } = ownPastedHtml(html, siteUrl);
        if (dropped)
          toast.info(
            "Pictures from another website weren't pasted. Save them to this device, then add them.",
          );
        return kept;
      },
      handlePaste: (view, event) => {
        const files = picturesIn(event.clipboardData);
        const html = event.clipboardData?.getData("text/html");
        if (files.length && !html?.replace(/<[^>]*>/g, "").trim()) {
          void insertPictures(files);
          return true;
        }
        writeBelowPicture(view);
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const editor = live.current;
        if (
          !editor ||
          html ||
          !looksLikeMarkdown(text) ||
          editor.isActive("codeBlock") ||
          editor.isActive("source")
        )
          return false;
        const content = openBody(text).content;
        if (editor.isActive("table")) {
          // A cell holds only one paragraph. Keep the text and line breaks
          // of a pasted block together instead of splitting the table.
          const lines = text.replace(/\r\n?/g, "\n").split("\n");
          editor.commands.insertContent(
            lines.flatMap((line, index) => [
              ...(index ? [{ type: "hardBreak" }] : []),
              ...(line ? [{ type: "text", text: line }] : []),
            ]),
          );
        } else editor.commands.insertContent(content);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = picturesIn(event.dataTransfer);
        if (moved || !files.length) return false;
        event.preventDefault();
        const drop = view.posAtCoords({ left: event.clientX, top: event.clientY });
        void insertPictures(files, drop ? afterBlock(view.state.doc.resolve(drop.pos)) : undefined);
        return true;
      },
    },
    onCreate: ({ editor: made }) => {
      live.current = made;
    },
    onUpdate: ({ editor: changed }) =>
      latest.current.onChange(closeBody(changed.getJSON().content, opened)),
  });
  live.current = editor;
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        // The command alone waits a frame, and the first letter typed would miss the text.
        editor?.view.dom.focus();
        editor?.commands.focus("start");
      },
    }),
    [editor],
  );
  return (
    <Tools value={{ siteUrl, cover, setCover: onCover }}>
      {editor && (
        <EditorTools
          editor={editor}
          linking={linking}
          setLinking={setLinking}
          insertPictures={insertPictures}
        />
      )}
      <div className="pub-paper" data-theme={theme}>
        {before}
        <EditorContent editor={editor} className="pub-body-host" />
        <p className="pub-adding" role="status">
          {adding ? (adding === 1 ? "Adding a picture…" : `Adding ${adding} pictures…`) : ""}
        </p>
      </div>
    </Tools>
  );
}
const picturesIn = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

const STYLES = [
  ["Text", 0],
  ["Heading", 2],
  ["Subheading", 3],
] as const;
function EditorTools({
  editor,
  linking,
  setLinking,
  insertPictures,
}: {
  editor: Editor;
  linking: Linking;
  setLinking: (open: Linking) => void;
  insertPictures: (files: readonly File[]) => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive("heading") ? (e.getAttributes("heading").level > 2 ? 3 : 2) : 0,
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      link: e.isActive("link"),
      canLink: e.can().setMark("link"),
      button: linkPresentation(e.getAttributes("link").title).button,
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      code: e.isActive("code"),
      codeBlock: e.isActive("codeBlock"),
      table: e.isActive("table"),
      source:
        e.state.selection.$from.parent.type.name === "source" &&
        e.state.selection.$from.sameParent(e.state.selection.$to)
          ? e.state.selection.$from.parent.textContent
          : "",
      columns: columnsHere(e.state),
      undo: e.can().undo(),
      redo: e.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
  const legacy = useMemo(() => {
    if (!state.source.includes("|") || !state.columns) return;
    const { content } = openBody(state.source);
    if (content.length === 1 && content[0]?.type === "table") return content[0];
  }, [state.source, state.columns]);
  const tool = (
    label: string,
    icon: ReactNode,
    action: () => void,
    pressed?: boolean,
    disabled = false,
  ) => (
    <IconButton
      variant="ghost"
      size="icon-sm"
      label={label}
      disabled={disabled}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      // Keep the selection that the button is about to change.
      onMouseDown={(event) => event.preventDefault()}
      onClick={action}
    >
      {icon}
    </IconButton>
  );
  /** Left and right move along the toolbar, as screen readers expect of one. */
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    event.preventDefault();
    for (let i = 1; i <= buttons.length; i++) {
      const next = buttons[(at + step * i + buttons.length) % buttons.length];
      if (next && !next.matches(":disabled, [aria-disabled=true]")) {
        next.focus();
        break;
      }
    }
  }
  const size = { size: 17, "aria-hidden": true } as const;
  return (
    <Popover open={Boolean(linking)} onOpenChange={(open) => !open && setLinking(false)}>
      <PopoverAnchor asChild>
        <div
          className="pub-tools"
          role="toolbar"
          tabIndex={-1}
          aria-label="Formatting"
          onKeyDown={move}
        >
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="pub-style" disabled={state.table}>
                <span className="sr-only">Text style: </span>
                {STYLES.find(([, level]) => level === state.style)?.[0]}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => keepEditorFocus(editor, event)}
            >
              {STYLES.map(([name, level]) => (
                <DropdownMenuItem
                  key={name}
                  onSelect={() => {
                    if (level) editor.commands.setHeading({ level });
                    else editor.commands.setParagraph();
                    // Restore the selection in this event. The next key can arrive
                    // before a timer or the editor's deferred focus command runs.
                    editor.view.focus();
                  }}
                >
                  <span className="pub-style-name" data-level={level}>
                    {name}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {tool("Bold", <Bold {...size} />, () => run().toggleBold().run(), state.bold)}
          {tool("Italic", <Italic {...size} />, () => run().toggleItalic().run(), state.italic)}
          {tool(
            "Strikethrough",
            <Strikethrough {...size} />,
            () => run().toggleStrike().run(),
            state.strike,
          )}
          {tool(
            "Link",
            <Link2 {...size} />,
            () => setLinking("link"),
            state.link && !state.button,
            !state.canLink,
          )}
          {tool(
            "Button",
            <RectangleHorizontal {...size} />,
            () => setLinking("button"),
            state.button,
            !state.canLink,
          )}
          <span className="pub-tools-gap" />
          {tool(
            "Bulleted list",
            <List {...size} />,
            () => run().toggleBulletList().run(),
            state.bullets,
            state.table,
          )}
          {tool(
            "Numbered list",
            <ListOrdered {...size} />,
            () => run().toggleOrderedList().run(),
            state.numbers,
            state.table,
          )}
          {tool(
            "Quote",
            <Quote {...size} />,
            () => run().toggleBlockquote().run(),
            state.quote,
            state.table,
          )}
          {tool("Code", <Code {...size} />, () => run().toggleCode().run(), state.code)}
          {tool(
            "Code block",
            <CodeXml {...size} />,
            () => run().toggleCodeBlock().run(),
            state.codeBlock,
            state.table,
          )}
          <span className="pub-tools-gap" />
          {tool("Add picture", <ImagePlus {...size} />, () => file.current?.click())}
          {state.table ? (
            <TableMenu editor={editor} />
          ) : legacy ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const { $from } = editor.state.selection;
                editor.commands.insertContentAt(
                  { from: $from.before(), to: $from.after() },
                  legacy,
                );
                editor.view.focus();
              }}
            >
              <TableIcon {...size} /> Edit as table
            </Button>
          ) : (
            tool("Table", <TableIcon {...size} />, () => {
              // After the selected words rather than in their place.
              editor
                .chain()
                .setTextSelection(editor.state.selection.to)
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run();
              editor.view.focus();
            })
          )}
          {state.columns ? (
            <ColumnsMenu editor={editor} full={state.columns === MAX_SIDE_BY_SIDE} />
          ) : (
            tool("Columns", <Columns2 {...size} />, () => insertColumns(editor))
          )}
          {tool(
            "Divider",
            <Minus {...size} />,
            () => run().setHorizontalRule().run(),
            undefined,
            state.table,
          )}
          <span className="pub-tools-gap" />
          {tool("Undo", <Undo2 {...size} />, () => run().undo().run(), undefined, !state.undo)}
          {tool("Redo", <Redo2 {...size} />, () => run().redo().run(), undefined, !state.redo)}
          <input
            ref={file}
            type="file"
            hidden
            multiple
            accept={PICTURE_ACCEPT}
            aria-label="Choose pictures"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void insertPictures(files);
            }}
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="pub-link-form"
        aria-label="Link"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          setLinking(false);
          if (!editor.isDestroyed) editor.view.focus();
        }}
        onCloseAutoFocus={(event) => keepEditorFocus(editor, event)}
      >
        <LinkForm asButton={linking === "button"} editor={editor} close={() => setLinking(false)} />
      </PopoverContent>
    </Popover>
  );
}
/** A menu command put the caret back. Escape can still focus the button. */
function keepEditorFocus(editor: Editor, event: Event) {
  if (!editor.isDestroyed && editor.view.hasFocus()) event.preventDefault();
}
/** What can be done with the table the caret is in. */
function TableMenu({ editor }: { editor: Editor }) {
  // The table commands only check for a final row or column when
  // dispatched. Inspect the selected cells before offering deletion.
  const can = useEditorState({
    editor,
    selector: ({ editor: { state } }) => {
      if (!isInTable(state)) return { row: false, column: false };
      const { top, bottom, left, right, map } = selectedRect(state);
      return { row: bottom - top < map.height, column: right - left < map.width };
    },
  });
  const item = (label: string, action: () => boolean, keys?: string, disabled = false) => (
    <DropdownMenuItem
      disabled={disabled}
      aria-keyshortcuts={keys && `Control+${keys} Meta+${keys}`}
      onSelect={() => {
        action();
        editor.view.focus();
      }}
    >
      {label}
      {keys && (
        <DropdownMenuShortcut aria-hidden="true">
          {shortcutKeys(`Ctrl ${keys.replaceAll("+", " ")}`)}
        </DropdownMenuShortcut>
      )}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Change table">
          <TableIcon size={17} aria-hidden="true" />
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => keepEditorFocus(editor, event)}
      >
        {item("Add row above", () => editor.commands.addRowBefore())}
        {item("Add row below", () => editor.commands.addRowAfter())}
        {item("Add column before", () => editor.commands.addColumnBefore())}
        {item("Add column after", () => editor.commands.addColumnAfter())}
        <DropdownMenuSeparator />
        {item("Write above table", () => writeByTable(editor, true), "Shift+Enter")}
        {item("Write below table", () => writeByTable(editor, false), "Enter")}
        <DropdownMenuSeparator />
        {item("Delete row", () => editor.commands.deleteRow(), undefined, !can.row)}
        {item("Delete column", () => editor.commands.deleteColumn(), undefined, !can.column)}
        {item("Delete table", () => editor.commands.deleteTable())}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** What can be done with the columns the caret is in. */
function ColumnsMenu({ editor, full }: { editor: Editor; full: boolean }) {
  const item = (label: string, change: Parameters<typeof changeColumns>[1], disabled = false) => (
    <DropdownMenuItem disabled={disabled} onSelect={() => changeColumns(editor, change)}>
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Change columns">
          <Columns2 size={17} aria-hidden="true" />
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => keepEditorFocus(editor, event)}
      >
        {item("Add a column after this one", "add", full)}
        {item("Put everything in one column", "apart")}
        <DropdownMenuSeparator />
        {item("Delete this column", "remove")}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
