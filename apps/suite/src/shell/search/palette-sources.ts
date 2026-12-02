// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Data the command palette offers beyond navigation (01-design-system `CommandPalette`: actions +
 * navigation + recent items): the account's recently opened pages and the create entry points.
 */
import { useEffect, useState } from "react";
import { parseRecentItems, recentItemsKey } from "../lib/recent-items";
import { appForPath, type CreateLink, createLinks } from "../lib/registry";
import type { PaletteCreateAction, PaletteRecent } from "./command-palette";

export const PALETTE_RECENT_LIMIT = 5;

/** Recent pages that belong to an app, newest first; pages outside any app are skipped. */
export function paletteRecentItems(
  raw: string | null,
  limit = PALETTE_RECENT_LIMIT,
): PaletteRecent[] {
  return parseRecentItems(raw)
    .flatMap((item) => {
      const app = appForPath(item.href);
      return app ? [{ id: item.href, title: item.title, href: item.href, app: app.slug }] : [];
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
      setRecent(paletteRecentItems(localStorage.getItem(recentItemsKey(accountId))));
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
    run: () => navigate(link.href),
  }));
}
