// AUTHORED-BY Codex
"use client";
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Popover,
  toast,
} from "@jeswr/suite-ui";
import type { MarkType } from "@tiptap/pm/model";
import { type Editor, getMarkRange } from "@tiptap/react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { chipHref, useChipSearch } from "@/components/chips";
import { suitePageFor } from "@/lib/pod-links";
import type { PodSession } from "@/lib/session/pod-session";
import { focusDocument } from "../editor/focus";
import { footnoteStorage, textWithoutSigns } from "../editor/footnotes";
import { normaliseImageLink } from "../editor/image-link";
import { useDocumentChanges } from "../hooks/use-editor-changes";
import { normaliseDestination } from "../lib/editor/destination";
import { footnoteId, signOf } from "../lib/editor/footnote-signs";
import { footnotesOf, withFootnotes } from "../lib/editor/footnotes";
import { wordCount } from "../lib/editor/logic";
import { DocsSelect } from "./docs-select";
import { SelectionAnchor } from "./editor-anchor";
import { EditorPopoverContent } from "./editor-popover-content";

/** The link round the caret. The sign of a footnote is none. */
function linkAround(editor: Editor) {
  const { $from } = editor.state.selection;
  const range = getMarkRange($from, editor.schema.marks.link as MarkType);
  if (!range) return undefined;
  const marks = editor.state.doc.nodeAt(range.from)?.marks;
  return signOf(marks) ? undefined : range;
}
/** The address of the selected link, when it is one that somebody gave. */
function linkAddress(editor: Editor): string {
  const { href } = editor.getAttributes("link");
  return footnoteId(href) ? "" : String(href ?? "");
}
export function LinkPopover({
  editor,
  session,
  close,
}: {
  editor: Editor;
  /** Whose items can be found by name, beside an address of any kind. */
  session?: PodSession;
  close: () => void;
}) {
  const image = editor.isActive("image");
  const imageLink = image ? editor.getAttributes("image").link : null;
  const [url, setUrl] = useState(String(imageLink?.href ?? linkAddress(editor)));
  const [error, setError] = useState(false);
  const id = useId();
  const empty = editor.state.selection.empty;
  // The whole link round the caret, whose words can be edited along with its address.
  const linked = !image && empty ? linkAround(editor) : undefined;
  const words = linked ? editor.state.doc.textBetween(linked.from, linked.to) : "";
  const [text, setText] = useState(words);
  const destination = normaliseDestination(url.trim());
  const search = useChipSearch(session);
  const [items, setItems] = useState<readonly ChipRef[]>([]);
  const [active, setActive] = useState(-1);
  const name = session && !destination ? url.trim() : "";
  useEffect(() => {
    setItems([]);
    setActive(-1);
    if (name.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      search(name, abort.signal).then(
        (found) => !abort.signal.aborted && setItems(found.slice(0, 5)),
        () => {},
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [name, search]);
  const linkItem = (item: ChipRef) => {
    // An item stands in the text under its own name; words that are there already keep theirs.
    const page = suitePageFor(item, session?.storageUrl ?? "") ?? chipHref(item);
    const href = new URL(page, window.location.origin).href;
    if (image)
      editor
        .chain()
        .focus()
        .updateAttributes("image", { link: normaliseImageLink({ ...imageLink, href }) })
        .run();
    else if (linked) editor.chain().focus().setTextSelection(linked).setLink({ href }).run();
    else if (!empty) editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    else if (!editor.schema.nodes.chip)
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: item.label,
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    else
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "chip", attrs: { iri: item.iri, kind: item.kind, label: item.label } },
          { type: "text", text: " " },
        ])
        .run();
    close();
  };
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <SelectionAnchor editor={editor} range={linked || undefined} />
      <EditorPopoverContent editor={editor} aria-label="Insert link">
        <form
          className="docs-form"
          onSubmit={(event) => {
            event.preventDefault();
            const picked = items[active];
            if (picked) return linkItem(picked);
            const href = destination;
            if (!href) {
              setError(true);
              return;
            }
            if (image)
              editor
                .chain()
                .focus()
                .updateAttributes("image", { link: normaliseImageLink({ ...imageLink, href }) })
                .run();
            else if (linked && (!text || text === words))
              editor.chain().focus().setTextSelection(linked).setLink({ href }).run();
            else if (empty)
              editor
                .chain()
                .focus()
                .insertContentAt(linked || editor.state.selection, {
                  type: "text",
                  // With no words of its own, a link shows its address.
                  text: text || url.trim(),
                  marks: [{ type: "link", attrs: { href, rel: "noopener noreferrer" } }],
                })
                .run();
            else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
            close();
          }}
        >
          <label htmlFor={`${id}-url`}>Link address</label>
          <Input
            id={`${id}-url`}
            type="text"
            inputMode="url"
            autoFocus
            value={url}
            aria-invalid={error}
            aria-describedby={error ? `${id}-error` : undefined}
            {...(session && {
              role: "combobox",
              "aria-autocomplete": "list" as const,
              "aria-expanded": !!items.length,
              "aria-controls": `${id}-items`,
              "aria-activedescendant": items[active] ? `${id}-item-${active}` : undefined,
              onKeyDown: (event: KeyboardEvent) => {
                const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (!step || !items.length) return;
                event.preventDefault();
                setActive((current) => Math.min(Math.max(current + step, 0), items.length - 1));
              },
            })}
            onChange={(event) => {
              setUrl(event.target.value);
              setError(false);
            }}
            placeholder={session ? "Address, or the name of an item" : "https://example.org"}
          />
          {!!items.length && (
            <div
              role="listbox"
              id={`${id}-items`}
              aria-label="Matching items"
              className="docs-link-items"
            >
              {items.map((item, index) => (
                <button
                  key={item.iri}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  id={`${id}-item-${index}`}
                  aria-selected={index === active}
                  onClick={() => linkItem(item)}
                >
                  <span>{item.label}</span> <small>{item.kind}</small>
                </button>
              ))}
            </div>
          )}
          {session && (
            <span role="status" className="sr-only">
              {items.length ? `${items.length} matching items` : ""}
            </span>
          )}
          {error && (
            <p id={`${id}-error`} role="alert">
              Enter an http, https or mailto link{items.length ? ", or choose an item" : ""}.
            </p>
          )}
          {empty && (
            <>
              <label htmlFor={`${id}-text`}>Text to display</label>
              <Input
                dir="auto"
                id={`${id}-text`}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </>
          )}
          <Button type="submit">Apply link</Button>
          {destination && (
            <Button asChild variant="outline">
              <a href={destination} target="_blank" rel="noopener noreferrer">
                Open link
              </a>
            </Button>
          )}
          {(imageLink || editor.isActive("link")) && (
            <Button
              variant="ghost"
              onClick={() => {
                if (image) editor.chain().focus().updateAttributes("image", { link: null }).run();
                else editor.chain().focus().extendMarkRange("link").unsetLink().run();
                close();
              }}
            >
              Remove link
            </Button>
          )}
        </form>
      </EditorPopoverContent>
    </Popover>
  );
}
/** The running count somebody asked to see while they type. */
export function WordPill({ editor, open }: { editor: Editor; open: () => void }) {
  useDocumentChanges(editor, 300);
  const { words } = wordCount(editor.getJSON());
  return (
    <Button className="docs-word-pill" variant="secondary" onClick={open}>
      {words} {words === 1 ? "word" : "words"}
    </Button>
  );
}
/** Counted apart, as the limits people write to rarely include them. */
function noteStatistics(editor: Editor): number | undefined {
  const { document } = footnoteStorage(editor);
  const notes = document && footnotesOf(withFootnotes(editor.getJSON(), document));
  const content = Object.values(notes ?? {}).flat();
  return content.length ? wordCount({ type: "doc", content }).words : undefined;
}
const COUNT_SCOPES = [
  { value: "document", label: "Whole document" },
  { value: "selection", label: "Selected text" },
];
export function CountPopover({
  editor,
  close,
  pinned,
  setPinned,
}: {
  editor: Editor;
  close: () => void;
  pinned: boolean;
  setPinned: (value: boolean) => void;
}) {
  useDocumentChanges(editor, 300);
  const outside = useRef(false);
  const [scope, setScope] = useState(editor.state.selection.empty ? "document" : "selection");
  let stats: ReturnType<typeof wordCount>;
  let inNotes: number | undefined;
  try {
    const { from, to } = editor.state.selection;
    const text = textWithoutSigns(editor, from, to);
    stats = wordCount(
      scope === "selection"
        ? {
            type: "doc",
            content: [
              { type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) },
            ],
          }
        : editor.getJSON(),
    );
    if (scope === "document") inNotes = noteStatistics(editor);
  } catch {
    toast.error("This document is too large to count.");
    return null;
  }
  return (
    <Dialog open modal={false} onOpenChange={(open) => !open && close()}>
      <DialogContent
        onInteractOutside={() => {
          outside.current = true;
        }}
        onEscapeKeyDown={() => {
          outside.current = false;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!outside.current) focusDocument(editor);
        }}
      >
        <DialogTitle>Word count</DialogTitle>
        <DialogDescription>Statistics for the document or selected text.</DialogDescription>
        {!editor.state.selection.empty && (
          <DocsSelect
            label="Count scope"
            value={scope}
            options={COUNT_SCOPES}
            change={(value) => setScope(value as typeof scope)}
          />
        )}
        <dl className="docs-statistics">
          <dt>Words</dt>
          <dd>{stats.words}</dd>
          {inNotes !== undefined && (
            <>
              <dt>Words in footnotes</dt>
              <dd>{inNotes}</dd>
            </>
          )}
          <dt>Characters</dt>
          <dd>{stats.characters}</dd>
          <dt>Characters without spaces</dt>
          <dd>{stats.charactersWithoutSpaces}</dd>
          <dt>Reading time</dt>
          <dd>{Math.ceil(stats.readingTimeMinutes)} min</dd>
        </dl>
        <label className="docs-checkbox">
          <input
            type="checkbox"
            checked={pinned}
            onChange={(event) => setPinned(event.target.checked)}
          />
          Show while typing
        </label>
      </DialogContent>
    </Dialog>
  );
}
