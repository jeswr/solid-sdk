// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Popover, PopoverAnchor, PopoverContent } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useState } from "react";
import { validLink } from "@/apps/docs/lib/editor/logic";

/** Adds, changes or removes the web address behind the selected words. */
export function LinkPopover({
  editor,
  open,
  onOpenChange,
}: {
  editor: Editor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span className="sr-only" aria-hidden="true" />
      </PopoverAnchor>
      <PopoverContent
        className="notes-popover"
        aria-label="Insert link"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor.commands.focus();
        }}
      >
        <LinkForm editor={editor} close={() => onOpenChange(false)} />
      </PopoverContent>
    </Popover>
  );
}

function LinkForm({ editor, close }: { editor: Editor; close: () => void }) {
  const [url, setUrl] = useState<string>(editor.getAttributes("link").href ?? "");
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const href = validLink(url);
        if (!href) {
          setInvalid(true);
          return;
        }
        const chain = editor.chain().focus().extendMarkRange("link");
        // With nothing selected there are no words to link, so the address itself is added.
        if (editor.state.selection.empty && !editor.isActive("link"))
          chain
            .insertContent({
              type: "text",
              text: href.replace(/^mailto:/, ""),
              marks: [{ type: "link", attrs: { href, rel: "noopener noreferrer" } }],
            })
            .run();
        else chain.setLink({ href, rel: "noopener noreferrer" }).run();
        close();
      }}
    >
      <Input
        aria-label="Link URL"
        placeholder="https://"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
      />
      {invalid && <p role="alert">Enter a valid web or email URL.</p>}
      <Button type="submit">Apply link</Button>
      <Button
        variant="ghost"
        onClick={() => {
          editor.chain().focus().extendMarkRange("link").unsetLink().run();
          close();
        }}
      >
        Remove link
      </Button>
    </form>
  );
}
