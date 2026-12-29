// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";

/** A sidebar link to this page with another query. It changes the view without a page load, and
 * still opens in a new tab like any link. */
export function SideLink({
  query,
  current,
  onSelect,
  children,
}: {
  query: string;
  current: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <a
      href={`?${query}`}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onSelect();
      }}
    >
      {children}
    </a>
  );
}

/** Runs a sidebar's create action, first closing the drawer that holds the sidebar on narrow
 * screens, which would otherwise keep the focus. */
export function fromSidebar(run: () => void) {
  document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')?.click();
  requestAnimationFrame(run);
}
