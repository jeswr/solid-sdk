// AUTHORED-BY Claude Opus 5.6
"use client";
import type { NavigationLinkProps } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, useCallback } from "react";
import { leavingNeedsWarning } from "./lib/leave-warning";

/** The shell's own links: client navigation, unless leaving has to show the browser's warning. */
export function ShellLink({ href, ...props }: NavigationLinkProps) {
  return (
    <Link
      {...(props as Omit<ComponentProps<typeof Link>, "href">)}
      href={href}
      onNavigate={(event) => {
        if (!leavingNeedsWarning()) return;
        // Only a page load raises `beforeunload`, which asks before the work is lost.
        event.preventDefault();
        window.location.assign(href);
      }}
    />
  );
}

/** The same rule for the shell's search results, shortcuts and "New" actions. */
export function useShellNavigate() {
  const router = useRouter();
  return useCallback(
    (href: string) => {
      if (leavingNeedsWarning()) window.location.assign(href);
      else router.push(href);
    },
    [router],
  );
}
