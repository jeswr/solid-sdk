// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import { type Editor, useEditorState } from "@tiptap/react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import { documentEdit } from "../editor/document-edit";
import {
  activeNoteRange,
  findInNotes,
  matchContext,
  type NoteMatch,
  replaceInNotes,
  showInNotes,
} from "../editor/find-notes";
import { findKey } from "../editor/find-plugin";
import { focusDocument } from "../editor/focus";
import { footnoteStorage } from "../editor/footnotes";
import { revealInDocument } from "../editor/reveal";
import { useDocumentChanges } from "../hooks/use-editor-changes";
import { footnoteMap } from "../lib/editor/footnotes";
import { suggestionKey } from "../lib/editor/suggestions";
import { type FindMatch, findMatches, nextMatch, replaceable, replaceMatches } from "../lib/find";

type Match = FindMatch & { note?: string };
const inNote = (match: Match): match is NoteMatch => !!match.note;
/** The next match that can be replaced after a place in the text or in a footnote. */
function nextPlace(
  matches: readonly Match[],
  { note }: Match,
  position: number,
  suggesting: boolean,
): number {
  if (suggesting)
    return nextMatch(
      matches.filter((match) => !inNote(match)),
      note ? 0 : position,
    );
  // Positions start again in each note.
  const start = note ? matches.findIndex((match) => match.note === note) : 0;
  const same = matches.findIndex(
    (match) => match.note === note && replaceable(match) && match.from >= position,
  );
  if (same >= 0) return same;
  const rest = matches.findIndex(
    (match, index) => index >= Math.max(0, start) && inNote(match) && match.note !== note,
  );
  return rest >= 0 ? rest : nextMatch(matches, 0);
}
export function FindBar({
  editor,
  close,
  inputRef,
  documentSearch = false,
}: {
  editor: Editor;
  close: () => void;
  inputRef?: Ref<HTMLInputElement>;
  /** Docs has room above the document for word options and a persistent search bar. */
  documentSearch?: boolean;
}) {
  const noteId = useId();
  const bar = useRef<HTMLElement>(null);
  const revision = useDocumentChanges(editor);
  const suggesting = useEditorState({
    editor,
    selector: ({ editor }) => !!suggestionKey.getState(editor.state)?.enabled,
  });
  const noteRevision = useRef(0);
  const [written, setWritten] = useState(0);
  useEffect(() => {
    // Notes uses this bar too, in an editor without footnotes.
    const document = footnoteStorage(editor)?.document;
    if (!document) return;
    const changed = () => {
      noteRevision.current++;
      setWritten(noteRevision.current);
    };
    footnoteMap(document).observeDeep(changed);
    return () => footnoteMap(document).unobserveDeep(changed);
  }, [editor]);
  useEffect(() => {
    const panel = bar.current;
    const main = panel?.closest<HTMLElement>("#main-content");
    if (!documentSearch || !main || !panel) return;
    const height = () => main.style.setProperty("--docs-find-height", `${panel.offsetHeight}px`);
    height();
    const observer = new ResizeObserver(height);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      main.style.removeProperty("--docs-find-height");
    };
  }, [documentSearch]);
  // Finding starts from the selected words, as people expect of Ctrl+F.
  const [query, setQuery] = useState(() => {
    const { from, to, $from, $to } = editor.state.selection;
    return $from.sameParent($to) ? editor.state.doc.textBetween(from, to).slice(0, 200) : "";
  });
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWords, setWholeWords] = useState(false);
  // A fresh object also reveals the current result when navigation wraps to itself.
  const snapshot = (index: number, replaced?: number) => ({
    index,
    replaced,
    doc: editor.state.doc,
    written: noteRevision.current,
  });
  const [active, setActive] = useState(() => snapshot(0));
  const select = (index: number) => setActive(snapshot(index));
  const current = () =>
    !documentSearch || (active.doc.eq(editor.state.doc) && active.written === noteRevision.current);
  const changed = !!query && !current();
  const search = (): Match[] => [
    ...findMatches(editor.state.doc, query, matchCase, wholeWords),
    ...findInNotes(editor, query, matchCase, wholeWords),
  ];
  // biome-ignore lint/correctness/useExhaustiveDependencies: revisions follow both parts of the document
  const matches = useMemo(search, [editor, query, matchCase, wholeWords, revision, written]);
  const selected = Math.min(active.index, Math.max(0, matches.length - 1));
  const canReplace = (match: Match) => replaceable(match) && !(suggesting && inNote(match));
  const eligible = matches.filter(canReplace);
  const match = matches[selected];
  const context = useMemo(
    () => (match && documentSearch ? matchContext(editor, match) : ""),
    [documentSearch, editor, match],
  );
  const unavailable = !eligible.length || changed;
  const explain = changed || eligible.length < matches.length;
  const describedBy = explain ? noteId : undefined;
  // revision is the transaction event: the editor object itself stays stable.
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision triggers a fresh search
  useEffect(() => {
    editor.view.dispatch(
      editor.state.tr.setMeta(findKey, {
        query,
        caseSensitive: matchCase,
        wholeWords,
        active: selected,
      }),
    );
  }, [editor, query, matchCase, wholeWords, selected, revision]);
  useEffect(
    () => showInNotes(editor, matches.filter(inNote), match && inNote(match) ? match : undefined),
    [editor, matches, match],
  );
  // Only an explicit search or navigation may move the caret. Document edits
  // refresh matches and decorations without redirecting subsequent typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: match positions alone must never select text
  useEffect(() => {
    if (!match || active.replaced !== undefined) return;
    const { note, from, to } = match;
    if (!note) editor.chain().setTextSelection({ from, to }).scrollIntoView().run();
    const reveal = () => {
      if (editor.isDestroyed || !current()) return;
      const host = editor.view.dom;
      const target = note
        ? host.closest(".docs-page")?.querySelector(`[data-note="${note}"]`)
        : host.querySelector(".docs-find-active");
      if (target) revealInDocument(target, note ? activeNoteRange() : undefined);
    };
    if (!documentSearch) return;
    reveal();
    const resize = () => {
      if (bar.current?.contains(document.activeElement)) reveal();
    };
    window.addEventListener("resize", resize);
    window.visualViewport?.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("resize", resize);
    };
  }, [editor, documentSearch, active]);
  useEffect(
    () => () => {
      if (!editor.isDestroyed)
        editor.view.dispatch(
          editor.state.tr.setMeta(findKey, { query: "", caseSensitive: false, active: 0 }),
        );
    },
    [editor],
  );
  const navigate = (direction: number) => {
    if (matches.length) select((selected + direction + matches.length) % matches.length);
  };
  const replace = (all: boolean) => {
    if (editor.isDestroyed || !editor.isEditable || !match || unavailable || !current()) return;
    if (!all && !canReplace(match)) {
      select(nextPlace(matches, match, match.to, suggesting));
      return;
    }
    const chosen = all ? eligible : [match];
    const change = () => {
      const text = chosen.filter((item) => !inNote(item));
      if (text.length)
        editor.view.dispatch(replaceMatches(editor.state.tr, text, replacement).scrollIntoView());
      const notes = chosen.filter(inNote);
      if (notes.length) replaceInNotes(editor, notes, replacement);
    };
    const doc = footnoteStorage(editor)?.document;
    if (doc) documentEdit(doc, editor, change);
    else change();
    if (all) setActive(snapshot(0, eligible.length));
    // Carry on after the new text, which may itself contain the search text.
    else select(nextPlace(search(), match, match.from + replacement.length, suggesting));
  };
  const dismiss = () => {
    close();
    focusDocument(editor);
  };
  const lookup = (
    <>
      <Input
        ref={inputRef}
        aria-label="Find"
        placeholder="Find"
        autoFocus
        value={query}
        maxLength={512}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setQuery(event.target.value);
          select(0);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          navigate(event.shiftKey ? -1 : 1);
        }}
      />
      <span role="status" className="docs-find-count">
        {active.replaced !== undefined && !changed
          ? `Replaced ${active.replaced}`
          : matches.length
            ? `${selected + 1} of ${matches.length}`
            : "0 of 0"}
      </span>
      {documentSearch && (
        <span className="su-sr-only docs-find-context" aria-live="polite" aria-atomic="true">
          {active.replaced === undefined && !changed && context}
        </span>
      )}
      <IconButton label="Previous match" variant="ghost" onClick={() => navigate(-1)}>
        <ChevronUp aria-hidden="true" />
      </IconButton>
      <IconButton label="Next match" variant="ghost" onClick={() => navigate(1)}>
        <ChevronDown aria-hidden="true" />
      </IconButton>
    </>
  );
  const options = (
    <>
      <label className="docs-checkbox">
        <input
          type="checkbox"
          checked={matchCase}
          onChange={(event) => {
            setMatchCase(event.target.checked);
            select(0);
          }}
        />
        Match case
      </label>
      {documentSearch && typeof Intl.Segmenter === "function" && (
        <label className="docs-checkbox">
          <input
            type="checkbox"
            checked={wholeWords}
            onChange={(event) => {
              setWholeWords(event.target.checked);
              select(0);
            }}
          />
          Whole words
        </label>
      )}
    </>
  );
  const edit = editor.isEditable && (
    <>
      <Input
        aria-label="Replace"
        placeholder="Replace with"
        value={replacement}
        onChange={(event) => setReplacement(event.target.value)}
        onKeyDown={(event) => {
          if (!documentSearch || event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          replace(false);
        }}
      />
      <Button
        variant="outline"
        aria-describedby={describedBy}
        aria-disabled={unavailable}
        onClick={() => replace(false)}
      >
        Replace
      </Button>
      <Button
        variant="outline"
        aria-describedby={describedBy}
        aria-disabled={unavailable}
        onClick={() => replace(true)}
      >
        Replace all
      </Button>
    </>
  );
  return (
    <section
      ref={bar}
      className="docs-find-bar"
      aria-label="Find and replace"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      {documentSearch ? (
        <>
          <div className="docs-find-row">{lookup}</div>
          <div className="docs-find-options">{options}</div>
          {edit && <div className="docs-find-row">{edit}</div>}
        </>
      ) : (
        <>
          {lookup}
          {options}
          {edit}
        </>
      )}
      {editor.isEditable && explain && (
        <div id={noteId} className="docs-find-note" aria-live="polite">
          {changed ? (
            <>
              The text changed.
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  select(0);
                  bar.current?.querySelector("input")?.focus();
                }}
              >
                Check matches
              </Button>
            </>
          ) : (
            <>
              {matches.some((item) => item.linked) && <span>Linked items won't be replaced.</span>}
              {matches.some((item) => item.suggested) && <span>Suggestions stay as written.</span>}
              {suggesting && matches.some(inNote) && (
                <span>Footnotes stay as written while suggesting.</span>
              )}
            </>
          )}
        </div>
      )}
      <IconButton label="Close find" variant="ghost" onClick={dismiss}>
        <X aria-hidden="true" />
      </IconButton>
    </section>
  );
}
