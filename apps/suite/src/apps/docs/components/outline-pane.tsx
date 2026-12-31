// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
"use client";
import { Button, Dialog, DialogContent, DialogTitle, IconButton, Input } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type Ref,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHorizontalStep } from "@/lib/horizontal-step";
import { focusDocument } from "../editor/focus";
import { goToHeading } from "../editor/headings";
import { goToPage, type OutlineRow, outlineRows } from "../editor/outline";
import { useOutline } from "../hooks/use-outline";

interface OutlineProps {
  editor: Editor | null;
  close: () => void;
  pages?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/** On a phone the outline has its own focus scope. Move the caret only
 * after the sheet has let go of focus and the text is available again. */
export function OutlineDialog({ open, ...props }: OutlineProps & { open: boolean }) {
  const jump = useRef<(() => void) | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) props.close();
      }}
    >
      <DialogContent
        className="docs-outline-dialog"
        aria-describedby={undefined}
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.value)
            event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (jump.current) jump.current();
          else if (props.editor) focusDocument(props.editor, { scrollIntoView: false });
          jump.current = null;
        }}
      >
        <OutlinePane
          {...props}
          picked={(go) => {
            jump.current = go;
            props.close();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function OutlinePane({
  editor,
  close,
  pages = false,
  inputRef,
  picked,
}: OutlineProps & { picked?: (go: () => void) => void }) {
  const { headings, active, numbers } = useOutline(editor, pages);
  const step = useHorizontalStep();
  const listId = useId();
  const nav = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(new Map<number, string>());
  const [tab, setTab] = useState<number>();
  const filter = query.trim();
  const page = numbers && /^\d+$/.test(filter) ? Number(filter) : 0;
  const canGo = page > 0 && !!numbers && page <= numbers.total;
  const tree = useMemo(() => outlineRows(headings, filter), [headings, filter]);
  const closed = (row: OutlineRow) => !filter && folded.get(row.index) === row.text;
  const visible: OutlineRow[] = [];
  const collect = (rows: OutlineRow[]) => {
    for (const row of rows) {
      visible.push(row);
      if (!closed(row)) collect(row.children);
    }
  };
  collect(tree);
  // If the current paragraph is inside a folded section, mark that section.
  const current = visible.findLast((row) => (filter ? row.index === active : row.index <= active));
  const entry = visible.find((row) => row.index === tab) ?? current ?? visible[0];

  useLayoutEffect(() => {
    const list = nav.current;
    if (!list) return;
    if (filter) {
      list.scrollTop = 0;
      return;
    }
    // Never pull the list out from under someone browsing it with the keys.
    if (list.contains(document.activeElement) || !current) return;
    const button = list.querySelector('[aria-current="location"]');
    if (!button) return;
    const box = button.getBoundingClientRect();
    const area = list.getBoundingClientRect();
    if (box.top < area.top || box.bottom > area.bottom)
      list.scrollTop += box.top - area.top - Math.max(0, (area.height - box.height) / 2);
  }, [current, filter]);

  const toggle = (row: OutlineRow) => {
    setFolded((before) => {
      const next = new Map(before);
      if (next.get(row.index) === row.text) next.delete(row.index);
      else next.set(row.index, row.text);
      return next;
    });
  };
  const move = (go: (editor: Editor) => void) => {
    if (!editor) return;
    setQuery("");
    setTab(undefined);
    const jump = () => {
      if (!editor.isDestroyed) go(editor);
    };
    if (picked) picked(jump);
    else jump();
  };
  const choose = (row: OutlineRow) => {
    // Expose the chosen heading after a search, keeping other folds intact.
    if (filter && folded.size) {
      const next = new Map(folded);
      let level = row.level;
      for (const heading of headings.toReversed()) {
        if (heading.index < row.index && heading.level < level) {
          next.delete(heading.index);
          level = heading.level;
        }
      }
      setFolded(next);
    }
    move((editor) => goToHeading(editor, row.index));
  };
  const leave = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (query) {
      setQuery("");
      nav.current?.parentElement?.querySelector("input")?.focus();
    } else if (picked) close();
    else if (editor) focusDocument(editor, { scrollIntoView: false });
  };
  const focus = (index: number | undefined) => {
    const target = nav.current?.querySelector<HTMLButtonElement>(`[data-heading="${index}"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  };
  const keys = (event: KeyboardEvent, row: OutlineRow) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") return leave(event);
    const at = visible.indexOf(row);
    const direction = step(event.key);
    if (event.key === "ArrowDown") focus(visible[at + 1]?.index);
    else if (event.key === "ArrowUp") focus(visible[at - 1]?.index);
    else if (event.key === "Home") focus(visible[0]?.index);
    else if (event.key === "End") focus(visible.at(-1)?.index);
    else if (direction === 1 && row.children.length) {
      if (closed(row)) toggle(row);
      else focus(row.children[0]?.index);
    } else if (direction === -1) {
      if (row.children.length && !closed(row)) toggle(row);
      else focus(row.parent);
    } else return;
    event.preventDefault();
  };

  const renderRow = (row: OutlineRow): ReactElement => {
    const { text, index, level } = row;
    const sheet = numbers?.byHeading.get(index);
    const folded = closed(row);
    const id = `${listId}-${index}`;
    const keyboard = {
      onKeyDown: (event: KeyboardEvent) => keys(event, row),
      onFocus: () => setTab(index),
      tabIndex: entry === row ? 0 : -1,
    };
    return (
      <li key={index}>
        <div className="docs-outline-row">
          <Button
            variant="ghost"
            data-heading={index}
            data-page={sheet}
            aria-label={text}
            aria-description={`Heading level ${level}.${sheet ? ` Page ${sheet}.` : ""}`}
            aria-current={current === row ? "location" : undefined}
            {...keyboard}
            onClick={() => choose(row)}
          >
            <span dir="auto">{text}</span>
          </Button>
          {!!row.children.length && (
            <IconButton
              label={`${folded ? "Expand" : "Collapse"} ${text}`}
              variant="ghost"
              aria-expanded={!folded}
              aria-controls={folded ? undefined : id}
              {...keyboard}
              onClick={() => toggle(row)}
            >
              {folded ? (
                <ChevronRight aria-hidden="true" className="suite-rtl-mirror" />
              ) : (
                <ChevronDown aria-hidden="true" />
              )}
            </IconButton>
          )}
        </div>
        {!!row.children.length && !folded && <ul id={id}>{row.children.map(renderRow)}</ul>}
      </li>
    );
  };
  return (
    <div className="docs-outline">
      <div className="docs-outline-heading">
        {picked ? <DialogTitle>Outline</DialogTitle> : <h2>Outline</h2>}
        <IconButton variant="ghost" label="Hide outline" tooltip={false} onClick={close}>
          <X aria-hidden="true" size={16} />
        </IconButton>
      </div>
      <Input
        type="search"
        ref={inputRef}
        aria-label="Find a heading"
        aria-description={pages ? "Enter a heading or page number." : "Enter part of a heading."}
        aria-controls={listId}
        placeholder={pages ? "Heading or page number" : "Find a heading"}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") return leave(event);
          if (event.key === "ArrowDown") focus(visible[0]?.index);
          else if (event.key === "ArrowUp") focus(visible.at(-1)?.index);
          else if (event.key === "Enter") {
            if (canGo) move((editor) => goToPage(editor, page));
            else if (visible[0]) choose(visible[0]);
          } else return;
          event.preventDefault();
        }}
      />
      <nav
        id={listId}
        aria-label="Document outline"
        ref={nav}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setTab(undefined);
        }}
      >
        {canGo && (
          <Button
            variant="ghost"
            className="docs-outline-go"
            onClick={() => move((editor) => goToPage(editor, page))}
          >
            Go to page {page}
          </Button>
        )}
        <span className="su-sr-only" aria-live="polite">
          {filter &&
            `${visible.length} ${visible.length === 1 ? "heading" : "headings"}${canGo ? `. Go to page ${page}.` : ""}`}
        </span>
        {visible.length ? (
          <ul>{tree.map(renderRow)}</ul>
        ) : (
          !canGo && (
            <p>
              {filter ? "No matching headings" : "Headings you add to the document appear here."}
            </p>
          )
        )}
      </nav>
    </div>
  );
}
