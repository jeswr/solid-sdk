// AUTHORED-BY Codex
"use client";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@jeswr/suite-ui";
import type { DownloadFormat } from "../editor/export-document";

export function DownloadMenu({
  download,
  print,
}: {
  download: (format: DownloadFormat) => void;
  print: () => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>Download</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="docs-download-menu">
        <DropdownMenuItem onSelect={() => download("docx")}>
          Microsoft Word (.docx)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => download("md")} aria-describedby="docs-markdown-notes">
          Markdown (.md)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => download("html")}>Web page (.html)</DropdownMenuItem>
        <p id="docs-markdown-notes" className="docs-menu-help">
          Keeps headings, lists, tables, links and images. Leaves out fonts, colours and spacing.
          Suggestions become plain text.
        </p>
        <DropdownMenuItem onSelect={print} aria-describedby="docs-print-help">
          PDF document (.pdf)
        </DropdownMenuItem>
        <p id="docs-print-help" className="docs-menu-help">
          Opens the print window. Choose Save as PDF there.
        </p>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
