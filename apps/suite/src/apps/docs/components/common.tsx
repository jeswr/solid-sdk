// AUTHORED-BY Codex
"use client";
import {
  AppIcon,
  Button,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { Clock, FileText, Plus, Star, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
export function Hint({ text, children }: { text: string | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <Tooltip open={!!text && open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <span className="docs-hint" tabIndex={text ? 0 : -1}>
            {children}
          </span>
        </TooltipTrigger>
        {text && <TooltipContent>{text}</TooltipContent>}
      </Tooltip>
    </TooltipProvider>
  );
}
export function DocsSidebar({ filter = "all" }: { filter?: string }) {
  return (
    <div className="docs-sidebar">
      <Button asChild>
        <Link href="/docs/new">
          <Plus size={16} aria-hidden="true" /> New document
        </Link>
      </Button>
      <nav aria-label="Documents">
        <Link href="/docs" aria-current={filter === "all" ? "page" : undefined}>
          <FileText size={18} aria-hidden="true" />
          All documents
        </Link>
        <Link href="/docs?filter=recent" aria-current={filter === "recent" ? "page" : undefined}>
          <Clock size={18} aria-hidden="true" />
          Recent
        </Link>
        <Link href="/docs?filter=starred" aria-current={filter === "starred" ? "page" : undefined}>
          <Star size={18} aria-hidden="true" />
          Starred
        </Link>
        <Link href="/shared?app=docs">
          <Users size={18} aria-hidden="true" />
          Shared with me
        </Link>
        <Link href="/drive/trash">
          <Trash2 size={18} aria-hidden="true" />
          Trash
        </Link>
      </nav>
    </div>
  );
}
export function DocumentSkeleton({ message }: { message?: string }) {
  return (
    <div role="status" className="docs-loading" aria-label="Loading document" aria-busy="true">
      {message && <p>{message}</p>}
      <Skeleton className="h-8 w-2/3" />
      <div className="docs-disabled-toolbar" role="toolbar" aria-label="Formatting">
        <Button disabled>Normal text</Button>
        <Button disabled>Bold</Button>
        <Button disabled>Italic</Button>
      </div>
      {Array.from({ length: 12 }, (_, i) => (
        <Skeleton key={`line-${i.toString()}`} className="h-3 w-full" />
      ))}
    </div>
  );
}
export function DocsError({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="docs-empty" role="alert">
      <AppIcon app="docs" size={48} decorative />
      <h1>{title}</h1>
      {children}
    </div>
  );
}
