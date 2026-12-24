// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type Ref, useEffect, useId, useState } from "react";
import { findKey } from "../editor/find-plugin";
import { focusDocument } from "../editor/focus";
import { useDocumentChanges } from "../hooks/use-editor-changes";
import { findMatches, nextMatch, replaceMatches } from "../lib/find";
export function FindBar({
  editor,
  close,
  inputRef,
}: {
  editor: Editor;
  close: () => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const noteId = useId();
  const revision = useDocumentChanges(editor);
  // Finding starts from the selected words, as people expect of Ctrl+F.
  const [query, setQuery] = useState(() => {
    const { from, to, $from, $to } = editor.state.selection;
    return $from.sameParent($to) ? editor.state.doc.textBetween(from, to).slice(0, 200) : "";
  });
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  // A fresh object also reveals the current result when navigation wraps to itself.
  const [active, setActive] = useState({ index: 0 });
  const [replaced, setReplaced] = useState<number>();
  const matches = findMatches(editor.state.doc, query, matchCase);
  const selected = Math.min(active.index, Math.max(0, matches.length - 1));
  const replaceable = matches.filter(({ linked }) => !linked).length;
  const match = matches[selected];
  const from = match?.from;
  const to = match?.to;
  // revision is the transaction event: the editor object itself stays stable.
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision triggers a fresh search
  useEffect(() => {
    editor.view.dispatch(
      editor.state.tr.setMeta(findKey, { query, caseSensitive: matchCase, active: selected }),
    );
  }, [editor, query, matchCase, selected, revision]);
  // Only an explicit search or navigation may move the caret. Document edits
  // refresh matches/decorations above without redirecting subsequent typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: match positions alone must never select text
  useEffect(() => {
    if (from !== undefined && to !== undefined)
      editor.chain().setTextSelection({ from, to }).scrollIntoView().run();
  }, [editor, query, matchCase, active]);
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
    setReplaced(undefined);
    const index = (selected + direction + matches.length) % matches.length;
    if (matches[index]) setActive({ index });
  };
  const replace = (all: boolean) => {
    if (!editor.isEditable || !match || !replaceable) return;
    setReplaced(undefined);
    if (!all && match.linked) {
      // A linked item stays as it is: go on to the next words that can be replaced.
      setActive({ index: nextMatch(matches, match.to) });
      return;
    }
    editor.view.dispatch(
      replaceMatches(editor.state.tr, all ? matches : [match], replacement).scrollIntoView(),
    );
    if (all) setReplaced(replaceable);
    // Carry on after the new text, which may itself contain the search text.
    else
      setActive({
        index: nextMatch(
          findMatches(editor.state.doc, query, matchCase),
          match.from + replacement.length,
        ),
      });
  };
  return (
    <section
      className="docs-find-bar"
      aria-label="Find and replace"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
          focusDocument(editor);
        }
      }}
    >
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
          setActive({ index: 0 });
          setReplaced(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          navigate(event.shiftKey ? -1 : 1);
        }}
      />
      <span role="status" className="docs-find-count">
        {replaced !== undefined
          ? `Replaced ${replaced}`
          : matches.length
            ? `${selected + 1} of ${matches.length}`
            : "0 of 0"}
      </span>
      <IconButton label="Previous match" variant="ghost" onClick={() => navigate(-1)}>
        <ChevronUp aria-hidden="true" />
      </IconButton>
      <IconButton label="Next match" variant="ghost" onClick={() => navigate(1)}>
        <ChevronDown aria-hidden="true" />
      </IconButton>
      <label className="docs-checkbox">
        <input
          type="checkbox"
          checked={matchCase}
          onChange={(event) => setMatchCase(event.target.checked)}
        />
        Match case
      </label>
      {editor.isEditable && (
        <>
          <Input
            aria-label="Replace"
            placeholder="Replace with"
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
          />
          <Button
            variant="outline"
            aria-describedby={replaceable < matches.length ? noteId : undefined}
            onClick={() => replace(false)}
          >
            Replace
          </Button>
          <Button
            variant="outline"
            aria-describedby={replaceable < matches.length ? noteId : undefined}
            onClick={() => replace(true)}
          >
            Replace all
          </Button>
          {replaceable < matches.length && (
            <span id={noteId} className="docs-find-note">
              Linked items won't be replaced.
            </span>
          )}
        </>
      )}
      <IconButton
        label="Close find"
        variant="ghost"
        onClick={() => {
          close();
          focusDocument(editor);
        }}
      >
        <X aria-hidden="true" />
      </IconButton>
    </section>
  );
}
