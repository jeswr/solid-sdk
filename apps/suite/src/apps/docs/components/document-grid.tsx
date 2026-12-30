// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Badge, FileTypeIcon } from "@jeswr/suite-ui";
import { Star } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { DocsStore, DocumentEntry } from "../lib/model";
import { ModifiedTime } from "./modified-time";

const MAX_THUMBNAIL_READS = 4;
/**
 * At most `max` reads at once. A finishing read hands its slot straight to the
 * next waiter, so a newcomer cannot slip in between. A queued read whose card
 * went away (`cancelled`) is skipped and resolves to undefined.
 */
export function createReadLimiter(max: number) {
  let reading = 0;
  const waiting: (() => void)[] = [];
  return async <T,>(
    task: () => Promise<T>,
    cancelled: () => boolean = () => false,
  ): Promise<T | undefined> => {
    if (reading >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else reading++;
    try {
      return cancelled() ? undefined : await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else reading--;
    }
  };
}
/** A page of cards must not open one connection per document at once. */
const limited = createReadLimiter(MAX_THUMBNAIL_READS);

/** Text only: the body is reduced to sanitised plain lines before it is rendered. */
function Thumbnail({ url, store }: { url: string; store: Pick<DocsStore, "read"> }) {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    setLines(null);
    void limited(
      async () => {
        const stored = await store.read(url);
        if (!stored || !active) return [];
        const { thumbnailLines } = await import("../lib/convert/thumbnail");
        return thumbnailLines(stored.data.body, stored.data.format);
      },
      () => !active,
    ).then(
      (read) => {
        if (active) setLines(read ?? []);
      },
      () => {
        if (active) setLines([]);
      },
    );
    return () => {
      active = false;
    };
  }, [url, store]);
  return (
    <div
      className="docs-card-thumbnail"
      aria-hidden="true"
      data-state={lines ? "ready" : "loading"}
    >
      {lines?.map((line, index) => (
        <p dir="auto" key={`${index.toString()}-${line}`}>
          {line}
        </p>
      ))}
    </div>
  );
}

export function DocumentGrid({
  entries,
  starred,
  store,
  actions,
  shared,
}: {
  entries: DocumentEntry[];
  starred: readonly string[];
  store: Pick<DocsStore, "read">;
  actions: (entry: DocumentEntry) => ReactNode;
  /** Who else can open it. */
  shared?: ((entry: DocumentEntry) => ReactNode) | undefined;
}) {
  return (
    <ul className="docs-grid" aria-label="Your documents">
      {entries.map((entry) => (
        <li key={entry.url} className="docs-card">
          <Link href={`/docs/d/${encodeRef(entry.url)}`} className="docs-card-open">
            {/* Keyed by modification time: a changed document is read again. */}
            <Thumbnail key={entry.modified ?? ""} url={entry.url} store={store} />
            <span className="docs-card-title">
              <FileTypeIcon
                contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                size={20}
                decorative
              />
              <span dir="auto">{entry.title || "Untitled document"}</span>
              {starred.includes(entry.url) && <Star size={14} aria-label="Starred" />}
            </span>
          </Link>
          <div className="docs-card-meta">
            <span>
              <ModifiedTime value={entry.modified} />
              {shared?.(entry)}
              {entry.legacy && <Badge>Older location</Badge>}
            </span>
            <span className="docs-row-actions">{actions(entry)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
