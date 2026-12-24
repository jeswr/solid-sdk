// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import { useMemo } from "react";
import { useAppSearchItems } from "@/shell/search/search-context";
import { itemHref } from "../lib/links";
import { KIND_LABELS, onePerWork, statusLabel } from "../lib/view";

/** Lets the header's box find what is on the shelf while someone types. */
export function useMediaSearchItems(webId: string, records: readonly MediaRecord[] | undefined) {
  const items = useMemo(
    () =>
      records &&
      onePerWork(records).map((record) => {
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
    [records],
  );
  useAppSearchItems(webId, "media", items);
}
