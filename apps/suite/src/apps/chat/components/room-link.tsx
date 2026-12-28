// AUTHORED-BY Claude Opus 5.6
"use client";
import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * Opens a conversation, a thread in one, the list or the form for a new one, by its address (see
 * `ChatPage`). Everything it shows is already on
 * the page or comes from the pod, so no page is asked for: it works offline, where a router
 * navigation would leave Chat. `usePathname` follows the history API.
 */
export function openRoom(href: string, { replace = false } = {}): void {
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
}
/** A link to one of those, which still opens in a new tab when asked to. */
export function RoomLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onNavigate={(event) => {
        event.preventDefault();
        openRoom(href);
      }}
    />
  );
}
