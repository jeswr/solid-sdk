// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
import {
  type ChainedCommands,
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
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useContext,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { afterBlock, changeColumns, columnsHere, insertColumns } from "../lib/body/columns";
import { insertPictures as insertInto, writeBelowPicture } from "../lib/body/insert";
import { typedLink } from "../lib/body/links";
import { looksLikeMarkdown, type OpenedBody, openBody } from "../lib/body/parse";
import { bodyExtensions, MAX_SIDE_BY_SIDE, Picture } from "../lib/body/schema";
import { closeBody } from "../lib/body/serialize";
import { isOwnPicture, ownPastedHtml, PICTURE_ACCEPT } from "../lib/pictures";
import { usePublish } from "../state/publish-context";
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
  const shown = own ? loaded.get(src) : src;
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
          <p role="status">{failed ? "This picture couldn't be loaded." : "Loading picture…"}</p>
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
  const [linking, setLinking] = useState(false);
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
        setLinking(true);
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
        if (html || !looksLikeMarkdown(text) || live.current?.isActive("codeBlock")) return false;
        live.current?.commands.insertContent(openBody(text).content);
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
  linking: boolean;
  setLinking: (open: boolean) => void;
  insertPictures: (files: readonly File[]) => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const styleChosen = useRef(false);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive("heading") ? (e.getAttributes("heading").level > 2 ? 3 : 2) : 0,
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      link: e.isActive("link"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      code: e.isActive("code"),
      codeBlock: e.isActive("codeBlock"),
      table: e.isActive("table"),
      columns: columnsHere(e.state),
      undo: e.can().undo(),
      redo: e.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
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
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  }
  const size = { size: 17, "aria-hidden": true } as const;
  return (
    <Popover open={linking} onOpenChange={setLinking}>
      <PopoverAnchor asChild>
        <div
          className="pub-tools"
          role="toolbar"
          tabIndex={-1}
          aria-label="Formatting"
          onKeyDown={move}
        >
          <DropdownMenu open={styleOpen} onOpenChange={setStyleOpen}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="pub-style">
                <span className="sr-only">Text style: </span>
                {STYLES.find(([, level]) => level === state.style)?.[0]}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => {
                if (styleChosen.current) event.preventDefault();
                styleChosen.current = false;
              }}
            >
              {STYLES.map(([name, level]) => (
                <DropdownMenuItem
                  key={name}
                  onSelect={() => {
                    styleChosen.current = true;
                    // The page is inert until the menu portal unmounts. Close it completely
                    // before returning the selection, in the same turn as the choice.
                    flushSync(() => setStyleOpen(false));
                    if (level) editor.commands.setHeading({ level });
                    else editor.commands.setParagraph();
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
          {tool("Link", <Link2 {...size} />, () => setLinking(true), state.link)}
          <span className="pub-tools-gap" />
          {tool(
            "Bulleted list",
            <List {...size} />,
            () => run().toggleBulletList().run(),
            state.bullets,
          )}
          {tool(
            "Numbered list",
            <ListOrdered {...size} />,
            () => run().toggleOrderedList().run(),
            state.numbers,
          )}
          {tool("Quote", <Quote {...size} />, () => run().toggleBlockquote().run(), state.quote)}
          {tool("Code", <Code {...size} />, () => run().toggleCode().run(), state.code)}
          {tool(
            "Code block",
            <CodeXml {...size} />,
            () => run().toggleCodeBlock().run(),
            state.codeBlock,
          )}
          <span className="pub-tools-gap" />
          {tool("Add picture", <ImagePlus {...size} />, () => file.current?.click())}
          {state.table ? (
            <TableMenu run={run} />
          ) : (
            tool(
              state.columns ? "Tables need the full width, outside columns" : "Table",
              <TableIcon {...size} />,
              () =>
                // After the selected words rather than in their place.
                run()
                  .setTextSelection(editor.state.selection.to)
                  .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                  .run(),
              undefined,
              Boolean(state.columns),
            )
          )}
          {state.columns ? (
            <ColumnsMenu editor={editor} full={state.columns === MAX_SIDE_BY_SIDE} />
          ) : (
            tool("Columns", <Columns2 {...size} />, () => insertColumns(editor))
          )}
          {tool("Divider", <Minus {...size} />, () => run().setHorizontalRule().run())}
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
      <PopoverContent align="start" className="pub-link-form" aria-label="Link">
        <LinkForm editor={editor} close={() => setLinking(false)} />
      </PopoverContent>
    </Popover>
  );
}
/** What can be done with the table the caret is in. */
function TableMenu({ run }: { run: () => ChainedCommands }) {
  const item = (label: string, action: (chain: ChainedCommands) => ChainedCommands) => (
    // After the menu has given focus back.
    <DropdownMenuItem onSelect={() => setTimeout(() => action(run()).run())}>
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Change table">
          <TableIcon size={17} aria-hidden="true" />
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
        {item("Add row above", (chain) => chain.addRowBefore())}
        {item("Add row below", (chain) => chain.addRowAfter())}
        {item("Add column before", (chain) => chain.addColumnBefore())}
        {item("Add column after", (chain) => chain.addColumnAfter())}
        <DropdownMenuSeparator />
        {item("Delete row", (chain) => chain.deleteRow())}
        {item("Delete column", (chain) => chain.deleteColumn())}
        {item("Delete table", (chain) => chain.deleteTable())}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** What can be done with the columns the caret is in. */
function ColumnsMenu({ editor, full }: { editor: Editor; full: boolean }) {
  const item = (label: string, change: Parameters<typeof changeColumns>[1], disabled = false) => (
    // After the menu has given focus back.
    <DropdownMenuItem
      disabled={disabled}
      onSelect={() => setTimeout(() => changeColumns(editor, change))}
    >
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Change columns">
          <Columns2 size={17} aria-hidden="true" />
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
        {item("Add a column after this one", "add", full)}
        {item("Put everything in one column", "apart")}
        <DropdownMenuSeparator />
        {item("Delete this column", "remove")}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function LinkForm({ editor, close }: { editor: Editor; close: () => void }) {
  const id = useId();
  const current = editor.getAttributes("link").href as string | undefined;
  const [value, setValue] = useState(current ?? "");
  const [error, setError] = useState("");
  function apply(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const href = typedLink(value);
    if (!href) {
      setError("Enter a web address, such as example.org, or an email address.");
      return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !current)
      chain
        .insertContent({
          type: "text",
          text: value.trim(),
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    else chain.extendMarkRange("link").setLink({ href }).run();
    close();
  }
  return (
    <form onSubmit={apply}>
      <Label htmlFor={id}>Link to</Label>
      <Input
        id={id}
        value={value}
        inputMode="url"
        autoComplete="off"
        placeholder="example.org"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setError("");
        }}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="pub-error">
          {error}
        </p>
      )}
      <div className="pub-actions">
        {current && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
              close();
            }}
          >
            Remove link
          </Button>
        )}
        <Button type="submit" size="sm">
          {current ? "Change link" : "Add link"}
        </Button>
      </div>
    </form>
  );
}
