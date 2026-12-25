// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import { useAppSearchItems } from "@/shell/search/search-context";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { listDocuments } from "../lib/documents/documents";
import { hrefFor } from "../lib/files/urls";
import { loadTitles, withTitles } from "./documents";
import { useDrive } from "./drive-context";

/**
 * Lets the header's box find the documents that Drive shows, by title. They are read when
 * somebody first goes to a search box: most visits never do.
 */
export function useDriveSearchItems(): void {
  const { client, session } = useDrive();
  const [found, setFound] = useState<{ client: DriveClient; items: readonly DriveItem[] }>();
  useEffect(() => {
    let live = true;
    let reading = false;
    const read = async () => {
      const { items } = await listDocuments(client);
      const show = () => live && setFound({ client, items: withTitles(client, items) });
      await loadTitles(client, items, () => live, show);
      show();
    };
    const onFocus = (event: FocusEvent) => {
      const field = event.target;
      if (reading || !(field instanceof HTMLInputElement) || !("globalSearch" in field.dataset))
        return;
      reading = true;
      // Without them the box still finds files.
      void read()
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    };
    document.addEventListener("focusin", onFocus);
    return () => {
      live = false;
      document.removeEventListener("focusin", onFocus);
    };
  }, [client]);
  const items = useMemo(
    () =>
      found?.client === client
        ? found.items.flatMap((item) =>
            item.app
              ? [
                  {
                    id: item.url,
                    title: item.name,
                    type: "document" as const,
                    app: item.app,
                    href: hrefFor(item),
                    ...(item.modified ? { modified: item.modified } : {}),
                  },
                ]
              : [],
          )
        : undefined,
    [found, client],
  );
  useAppSearchItems(session.webId, "drive", items, true);
}
