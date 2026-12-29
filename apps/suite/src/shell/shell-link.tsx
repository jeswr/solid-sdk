// AUTHORED-BY Claude Opus 5.6
"use client";
import type { NavigationLinkProps } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, useCallback, useState } from "react";
import { leaveBy, leavingNeedsWarning } from "./lib/leave-warning";
import { useOpened } from "./lib/opened";

/**
 * The shell's own links: client navigation, unless leaving has to show the browser's warning.
 * Preparing a route downloads and runs that app's code, so the rail prepares the other apps only
 * once the open one has had time to start, or when the person points at or focuses a link.
 */
export function ShellLink({ href, ...props }: NavigationLinkProps) {
  const router = useRouter();
  const opened = useOpened();
  const [wanted, setWanted] = useState(false);
  const link = props as Omit<ComponentProps<typeof Link>, "href">;
  return (
    <Link
      {...link}
      href={href}
      prefetch={opened || wanted ? null : false}
      onPointerEnter={(event) => {
        setWanted(true);
        link.onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        setWanted(true);
        link.onFocus?.(event);
      }}
      onNavigate={(event) => {
        if (!leavingNeedsWarning()) return;
        event.preventDefault();
        // Only a page load raises `beforeunload`, which asks before the work is lost.
        leaveBy(
          () => router.push(href),
          () => window.location.assign(href),
        );
      }}
    />
  );
}

/** The same rule for the shell's search results, shortcuts and "New" actions. */
export function useShellNavigate() {
  const router = useRouter();
  return useCallback(
    (href: string) =>
      leaveBy(
        () => router.push(href),
        () => window.location.assign(href),
      ),
    [router],
  );
}
