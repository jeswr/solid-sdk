// AUTHORED-BY Claude Fable 5.2
"use client";
import { Badge, FileTypeIcon } from "@jeswr/suite-ui";
import { Star } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { thumbnailLines } from "../lib/convert/thumbnail";
import type { DocsStore, DocumentEntry } from "../lib/model";
import { ModifiedTime } from "./modified-time";

const MAX_THUMBNAIL_READS = 4;
let reading = 0;
const waiting: (() => void)[] = [];
/** A page of cards must not open one connection per document at once. */
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (reading >= MAX_THUMBNAIL_READS) await new Promise<void>((resolve) => waiting.push(resolve));
  reading++;
  try {
    return await task();
  } finally {
    reading--;
    waiting.shift()?.();
  }
}

/** Text only: the body is reduced to sanitised plain lines before it is rendered. */
function Thumbnail({ url, store }: { url: string; store: Pick<DocsStore, "read"> }) {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    setLines(null);
    void limited(() => store.read(url)).then(
      (stored) => {
        if (active) setLines(stored ? thumbnailLines(stored.data.body, stored.data.format) : []);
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
        <p key={`${index.toString()}-${line}`}>{line}</p>
      ))}
    </div>
  );
}

export function DocumentGrid({
  entries,
  starred,
  store,
  actions,
}: {
  entries: DocumentEntry[];
  starred: readonly string[];
  store: Pick<DocsStore, "read">;
  actions: (entry: DocumentEntry) => ReactNode;
}) {
  return (
    <ul className="docs-grid" aria-label="Your documents">
      {entries.map((entry) => (
        <li key={entry.url} className="docs-card">
          <Link href={`/docs/d/${encodeRef(entry.url)}`} className="docs-card-open">
            <Thumbnail url={entry.url} store={store} />
            <span className="docs-card-title">
              <FileTypeIcon
                contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                size={20}
                decorative
              />
              <span>{entry.title || "Untitled document"}</span>
              {starred.includes(entry.url) && <Star size={14} aria-label="Starred" />}
            </span>
          </Link>
          <div className="docs-card-meta">
            <span>
              <ModifiedTime value={entry.modified} />
              {entry.legacy && <Badge>Older location</Badge>}
            </span>
            <span className="docs-row-actions">{actions(entry)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
