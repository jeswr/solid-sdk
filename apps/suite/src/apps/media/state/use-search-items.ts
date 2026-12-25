// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaList, MediaRecord } from "@jeswr/solid-media-log";
import { useMemo } from "react";
import { useAppSearchItems } from "@/shell/search/search-context";
import { itemHref } from "../lib/links";
import { collections, listCount, listHref, viewList } from "../lib/lists";
import { KIND_LABELS, onePerWork, statusLabel } from "../lib/view";

/** Lets the header's box find what is on the shelf while someone types. */
export function useMediaSearchItems(
  webId: string,
  records: readonly MediaRecord[] | undefined,
  lists: readonly MediaList[],
) {
  const items = useMemo(
    () =>
      records && [
        ...onePerWork(records).map((record) => {
          const { title, kind, creator, year, status, review } = record.data;
          return {
            id: record.url ?? record.id,
            title,
            type: "data" as const,
            app: "media" as const,
            href: itemHref(record),
            parent: [KIND_LABELS[kind], creator, statusLabel(status, kind)]
              .filter(Boolean)
              .join(" · "),
            body: [creator, year, KIND_LABELS[kind], review].filter(Boolean).join(" "),
          };
        }),
        ...collections(lists).map((list) => {
          const view = viewList(list.data, records);
          return {
            id: list.url,
            title: list.data.title,
            type: "data" as const,
            app: "media" as const,
            href: listHref(list),
            parent: `List · ${listCount(view)}`,
            body: [list.data.description, ...view.items.map(({ title }) => title)]
              .filter(Boolean)
              .join(" "),
          };
        }),
      ],
    [records, lists],
  );
  useAppSearchItems(webId, "media", items);
}
