// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";
import { boardHref } from "../lib/address";

/** A real link, so it opens in a new tab and closes the drawer on a phone. */
export function BoardLink({
  id,
  current = false,
  onOpen,
  className,
  children,
}: {
  id: string | null;
  current?: boolean;
  onOpen: (id: string | null) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={id === null ? "/whiteboard" : boardHref(id)}
      className={className}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (!current) onOpen(id);
      }}
    >
      {children}
    </a>
  );
}
