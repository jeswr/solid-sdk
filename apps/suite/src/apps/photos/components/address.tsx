// AUTHORED-BY Claude Opus 5.6
"use client";
// biome-ignore lint/style/noRestrictedImports: only the folder's own name is compared, which is the same in the native export
import { usePathname, useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { createContext, type MouseEvent, type ReactNode, useContext, useMemo } from "react";
import { normalizePathname } from "@/lib/route-params";
import { photoOpened } from "../lib/browser/last-viewed";
import { safeFrom } from "../lib/data/collections";

const VIEWER = "/photos/p/";
const Viewing = createContext(false);

/**
 * A photo opens over the page it is on: only the address changes, so nothing is asked of the
 * server, it opens at once on a slow connection, and it opens without one. A link to a photo that
 * is opened by itself has its own page.
 */
export function ViewingProvider({ viewer, children }: { viewer: ReactNode; children: ReactNode }) {
  const pathname = usePathname() ?? "";
  // The page that Next has loaded, whatever the address says since.
  const loaded = useSelectedLayoutSegment();
  const viewing = pathname.startsWith(VIEWER) && loaded !== "p";
  return (
    <Viewing value={viewing}>
      {children}
      {viewing && viewer}
    </Viewing>
  );
}
/** Whether a photo is open over this page. */
export const useViewing = () => useContext(Viewing);

/** The address of the page itself, also while a photo is open over it. */
export function usePageAddress(): { pathname: string; search: URLSearchParams } {
  const viewing = useViewing();
  const pathname = normalizePathname(usePathname() ?? "/");
  const search = useSearchParams().toString();
  return useMemo(() => {
    if (!viewing) return { pathname, search: new URLSearchParams(search) };
    const from = new URL(
      safeFrom(new URLSearchParams(search).get("from")),
      "https://suite.invalid",
    );
    return { pathname: from.pathname, search: from.searchParams };
  }, [viewing, pathname, search]);
}

/** Opens a photo over the page. */
export function openOver(href: string) {
  window.history.pushState(null, "", href);
}
/** For a link to a photo: a plain click opens it here, any other click is the browser's. */
export function openPhoto(
  event: MouseEvent<HTMLAnchorElement>,
  { from, ref, scrollTop, memory }: { from: string; ref: string; scrollTop: number; memory?: true },
) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  photoOpened(from, ref, scrollTop, memory);
  openOver(event.currentTarget.href);
}
