// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { useShellNavigate } from "@/shell/shell-link";
import { DOMAINS } from "../lib/model/domains";
import { shortcutsEnabled } from "../state/shortcuts";
import { domainHref } from "./home-sidebar";

/** Home and a life domain show the row of domains; an item's page and the rest of the app do not. */
const showsDomains = (pathname: string) => /^\/home(\/[^/]+)?\/?$/.test(pathname);

/**
 * Keys 1 to 9 open a life domain. Call this from Home's frame, which stays while pages change: a
 * listener inside a page is gone for a moment on every move, and a second quick key press is lost.
 */
export function useDomainShortcuts(pathname: string) {
  const navigate = useShellNavigate();
  const enabled = showsDomains(pathname);
  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        !shortcutsEnabled() ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (target instanceof HTMLElement &&
          target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"]',
          ))
      )
        return;
      if (!/^[1-9]$/.test(event.key)) return;
      const domain = DOMAINS[Number(event.key) - 1];
      if (domain) {
        event.preventDefault();
        navigate(domainHref(domain.id));
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enabled, navigate]);
}
