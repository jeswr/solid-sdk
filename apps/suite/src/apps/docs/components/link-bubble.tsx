// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton, toast } from "@jeswr/suite-ui";
import type { EditorState } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { Copy, Pencil, Unlink } from "lucide-react";
import { normaliseDestination } from "../lib/editor/destination";

// The menu dispatches a transaction whenever these change identity, so they never do.
const OPTIONS = { placement: "bottom-start" } as const;
const shouldShow = ({ editor, state }: { editor: Editor; state: EditorState }) =>
  state.selection.empty && editor.isEditable && editor.isActive("link");

/** Shown while the caret is in a link: where it goes, and what can be done with it. */
export function LinkBubble({ editor, edit }: { editor: Editor; edit: () => void }) {
  const href = normaliseDestination(String(editor.getAttributes("link").href ?? ""));
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="docsLinkBubble"
      updateDelay={160}
      className="docs-bubble docs-link-bubble"
      options={OPTIONS}
      shouldShow={shouldShow}
    >
      <div role="toolbar" aria-label="Link">
        {href && (
          <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
            {href.replace(/^(?:https?:\/\/|mailto:)/, "").replace(/\/$/, "")}
            <span className="su-sr-only"> (opens in a new tab)</span>
          </a>
        )}
        <IconButton
          variant="ghost"
          size="icon-sm"
          label="Copy link"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() =>
            void navigator.clipboard.writeText(href ?? "").then(
              () => toast.success("Link copied"),
              () => toast.error("We couldn't copy the link."),
            )
          }
        >
          <Copy aria-hidden="true" size={16} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label="Edit link"
          onMouseDown={(event) => event.preventDefault()}
          onClick={edit}
        >
          <Pencil aria-hidden="true" size={16} />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label="Remove link"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().extendMarkRange("link").unsetLink().run()}
        >
          <Unlink aria-hidden="true" size={16} />
        </IconButton>
      </div>
    </BubbleMenu>
  );
}
