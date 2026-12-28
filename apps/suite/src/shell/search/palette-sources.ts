// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Data the command palette offers beyond navigation (01-design-system `CommandPalette`: actions +
 * navigation + recent items): the account's recently opened pages and the create entry points.
 */
import { useEffect, useState } from "react";
import { isAppName, parseRecentItems, recentHref } from "../lib/recent-items";
import { recentItemsKey } from "../lib/recent-items-storage";
import { appForPath, type CreateLink, createLinks } from "../lib/registry";
import type { PaletteCreateAction, PaletteRecent } from "./command-palette";

export const PALETTE_RECENT_LIMIT = 5;

/**
 * Recent pages that belong to an app, newest first. Pages outside any app are skipped, and so are
 * the page that is open and pages with only their app's name, which "Go to" has already.
 */
export function paletteRecentItems(
  raw: string | null,
  current?: string,
  limit = PALETTE_RECENT_LIMIT,
): PaletteRecent[] {
  return parseRecentItems(raw)
    .flatMap((item) => {
      const app = appForPath(item.href);
      return app && item.href !== current && !isAppName(item)
        ? [{ id: item.href, title: item.title, href: item.href, app: app.slug }]
        : [];
    })
    .slice(0, limit);
}

/** Re-read the account's recent pages each time the palette opens. */
export function usePaletteRecent(open: boolean, accountId: string | undefined): PaletteRecent[] {
  const [recent, setRecent] = useState<PaletteRecent[]>([]);
  useEffect(() => {
    if (!open || !accountId) {
      setRecent([]);
      return;
    }
    try {
      setRecent(
        paletteRecentItems(
          localStorage.getItem(recentItemsKey(accountId)),
          // The phone app's pages end in a slash.
          recentHref(location.pathname.replace(/(.)\/$/, "$1"), location.search),
        ),
      );
    } catch {
      setRecent([]);
    }
  }, [open, accountId]);
  return recent;
}

export function paletteCreateActions(
  navigate: (href: string) => void,
  links: readonly CreateLink[] = createLinks,
): PaletteCreateAction[] {
  return links.map((link) => ({
    id: link.id,
    label: link.label,
    ...(link.words ? { words: link.words } : {}),
    run: () => navigate(link.href),
  }));
}
