// AUTHORED-BY Codex
"use client";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverAnchor,
} from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import {
  Asterisk,
  AtSign,
  CalendarDays,
  CheckSquare,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListOrdered,
  type LucideIcon,
  Minus,
  Quote,
  SeparatorHorizontal,
  SquareCode,
  Table2,
  TableOfContents,
} from "lucide-react";
import { useState } from "react";
import { runSlash } from "../editor/actions";
import { filterSlash, type SlashItem } from "../lib/editor/logic";
import { EditorPopoverContent } from "./editor-popover-content";

const ICONS: Record<SlashItem, LucideIcon> = {
  "Heading 1": Heading1,
  "Heading 2": Heading2,
  "Heading 3": Heading3,
  "Bulleted list": List,
  "Numbered list": ListOrdered,
  Checklist: CheckSquare,
  Quote,
  "Code block": SquareCode,
  Table: Table2,
  Image: ImagePlus,
  "Link to an item": AtSign,
  "Horizontal rule": Minus,
  "Page break": SeparatorHorizontal,
  "Table of contents": TableOfContents,
  Footnote: Asterisk,
  Date: CalendarDays,
};
export interface SlashPosition {
  from: number;
  to: number;
  left: number;
  top: number;
  query: string;
}
export function SlashMenu({
  editor,
  position,
  close,
  image,
}: {
  editor: Editor;
  position: SlashPosition;
  close: () => void;
  image: () => void;
}) {
  const [query, setQuery] = useState(position.query);
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) {
          editor
            .chain()
            .insertContentAt(
              { from: position.from, to: position.to },
              { type: "text", text: `/${query}` },
            )
            .setMeta("docsSlashClosed", true)
            .run();
          close();
        }
      }}
    >
      <PopoverAnchor asChild>
        <span
          style={{ position: "fixed", left: position.left, top: position.top, width: 1, height: 1 }}
        />
      </PopoverAnchor>
      <EditorPopoverContent
        editor={editor}
        aria-label="Insert a block"
        align="start"
        side="bottom"
        className="docs-slash-popover"
      >
        <Command label="Insert a block" shouldFilter={false}>
          <CommandInput
            aria-label="Filter blocks"
            placeholder="Insert a block…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList aria-label="Block types">
            <CommandEmpty>No matching blocks</CommandEmpty>
            {filterSlash(query).map((item) => {
              const Icon = ICONS[item];
              return (
                <CommandItem
                  key={item}
                  value={item}
                  onSelect={() => {
                    close();
                    editor
                      .chain()
                      .focus()
                      .deleteRange({ from: position.from, to: position.to })
                      .setMeta("docsSlashClosed", true)
                      .run();
                    runSlash(editor, item, image);
                  }}
                >
                  <Icon aria-hidden="true" size={18} />
                  {item}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </EditorPopoverContent>
    </Popover>
  );
}
