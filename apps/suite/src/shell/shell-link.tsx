// AUTHORED-BY Claude Opus 5.6
"use client";
import type { NavigationLinkProps } from "@jeswr/suite-ui";
import Link from "next/link";
import type { ComponentProps } from "react";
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
