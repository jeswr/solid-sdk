// AUTHORED-BY Claude Opus 5.6
"use client";
import Link from "next/link";
import type { ComponentProps } from "react";
import { pushTask } from "../lib/route/replace-query";

/**
 * Opens a task's details in the view it is in. Only the address changes, so nothing is asked of
 * the server: a routed link showed the browser's own "no internet" page to someone offline.
 */
export function TaskLink({
  href,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return (
    <Link
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        pushTask(href);
      }}
    />
  );
}
