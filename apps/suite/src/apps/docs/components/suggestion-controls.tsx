// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  toast,
} from "@jeswr/suite-ui";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { Check, MessageSquarePlus, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/types";
import { focusDocument } from "../editor/focus";
import {
  resolveSuggestions,
  type Suggestion,
  suggestionAction,
  suggestionAt,
  suggestionUnsupported,
} from "../lib/editor/suggestions";
import { DocsSelect } from "./docs-select";
import { SelectionAnchor } from "./editor-anchor";
import { EditorPopoverContent } from "./editor-popover-content";
import { ModifiedTime } from "./modified-time";

const MODES = [
  { value: "editing", label: "Editing" },
  { value: "suggesting", label: "Suggesting" },
];

export function SuggestionModeSwitch({
  suggesting,
  change,
  done,
}: {
  suggesting: boolean;
  change: (value: boolean) => void;
  done?: () => void;
}) {
  return (
    <div className="docs-suggestion-mode" data-suggesting={suggesting || undefined}>
      <DocsSelect
        label="Editing mode"
        className="docs-mode-select"
        icon={
          suggesting ? (
            <MessageSquarePlus size={16} aria-hidden="true" />
          ) : (
            <Pencil size={16} aria-hidden="true" />
          )
        }
        value={suggesting ? "suggesting" : "editing"}
        options={MODES}
        change={(value) => change(value === "suggesting")}
        {...(done ? { done } : {})}
      />
    </div>
  );
}

function decide(editor: Editor, accept: boolean, id?: string) {
  // Permission may have changed since the popover or confirmation was opened.
  if (!editor.isEditable) return;
  editor.view.dispatch(resolveSuggestions(editor.state, accept, id));
  focusDocument(editor);
}

export function SuggestionPopover({ editor, session }: { editor: Editor; session?: PodSession }) {
  const [active, setActive] = useState<Suggestion | undefined>(() => suggestionAt(editor.state));
  const [dismissed, setDismissed] = useState<string | undefined>();
  // The document's own account, not the shell's, decides "You" and pod-scoped reads.
  const displayName = useDisplayNames([active?.author], session);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const keyboardReview = useRef(false);
  useEffect(() => {
    const update = ({ transaction }: { transaction: Transaction }) => {
      const next = suggestionAt(editor.state);
      setActive(next);
      // While someone writes a suggestion the popover would only cover the page. It opens
      // when they come back to the suggestion with a click, the arrow keys or the shortcut.
      const writing =
        transaction.docChanged &&
        !transaction.getMeta(suggestionAction) &&
        !transaction.getMeta(ySyncPluginKey)?.isChangeOrigin;
      setDismissed((previous) => (writing || previous === next?.id ? next?.id : undefined));
    };
    const dom = editor.view.dom;
    const click = (event: MouseEvent) => {
      if ((event.target as Element).closest("[data-suggestion-id]")) {
        setDismissed(undefined);
        setActive(suggestionAt(editor.state));
      }
    };
    const review = () => {
      const next = suggestionAt(editor.state);
      if (!next || !editor.isEditable) return;
      setActive(next);
      setDismissed(undefined);
      keyboardReview.current = acceptButton.current === null;
      acceptButton.current?.focus();
    };
    const key = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        event.shiftKey &&
        event.code === "KeyA" &&
        // Windows reports AltGr as Ctrl+Alt; AltGr+Shift+A types a character (e.g. Ą).
        !event.getModifierState("AltGraph") &&
        suggestionAt(editor.state) &&
        editor.isEditable
      ) {
        event.preventDefault();
        event.stopPropagation();
        review();
      }
    };
    const unsupported = () =>
      toast.error("This change can't be suggested yet. Switch to Editing to make it.");
    dom.addEventListener(suggestionUnsupported, unsupported);
    dom.addEventListener("keydown", key, true);
    dom.addEventListener("docs-review-suggestion", review);
    editor.on("transaction", update);
    dom.addEventListener("click", click);
    return () => {
      editor.off("transaction", update);
      dom.removeEventListener("click", click);
      dom.removeEventListener(suggestionUnsupported, unsupported);
      dom.removeEventListener("keydown", key, true);
      dom.removeEventListener("docs-review-suggestion", review);
    };
  }, [editor]);
  return (
    <>
      <span role="status" aria-live="polite" aria-atomic="true" className="su-sr-only">
        {active && (
          <span key={active.id}>
            {`${displayName(active.author)} suggested ${active.kind === "suggestionInsert" ? "insertion" : "deletion"}`}
          </span>
        )}
      </span>
      {active && active.id !== dismissed && editor.isEditable && (
        <Popover open onOpenChange={() => setDismissed(active.id)}>
          <SelectionAnchor editor={editor} />
          <EditorPopoverContent
            editor={editor}
            aria-label="Review suggestion"
            className="docs-suggestion-popover"
            restoreFocus={() => {
              if (!editor.isDestroyed) editor.view.focus();
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (keyboardReview.current) acceptButton.current?.focus();
              keyboardReview.current = false;
            }}
          >
            <div className="docs-form">
              <strong>
                {active.kind === "suggestionInsert" ? "Suggested addition" : "Suggested deletion"}
              </strong>
              <p className="docs-suggestion-by">
                <span title={active.author} aria-description={active.author}>
                  {displayName(active.author)}
                </span>
                {" · "}
                <ModifiedTime value={active.created} />
              </p>
              <div className="docs-suggestion-actions">
                <Button ref={acceptButton} onClick={() => decide(editor, true, active.id)}>
                  <Check size={16} aria-hidden="true" /> Accept
                </Button>
                <Button variant="outline" onClick={() => decide(editor, false, active.id)}>
                  <X size={16} aria-hidden="true" /> Reject
                </Button>
              </div>
            </div>
          </EditorPopoverContent>
        </Popover>
      )}
    </>
  );
}

export function ResolveAllSuggestions({
  editor,
  accept,
  close,
}: {
  editor: Editor;
  accept: boolean;
  close: () => void;
}) {
  const action = accept ? "Accept" : "Reject";
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusDocument(editor);
        }}
      >
        <DialogTitle>{action} all suggestions?</DialogTitle>
        <DialogDescription>
          This applies to all pending suggestions in this document.
        </DialogDescription>
        <Button
          onClick={() => {
            decide(editor, accept);
            close();
          }}
        >
          {action} all
        </Button>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
      </DialogContent>
    </Dialog>
  );
}
