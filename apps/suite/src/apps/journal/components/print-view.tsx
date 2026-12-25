// AUTHORED-BY Claude Opus 5.6
"use client";
import type { JournalEntry } from "@jeswr/solid-journal";
import { SafeMarkdown } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDateTime } from "@/lib/dates";
import { useJournal } from "../state/journal-context";
import { moodName } from "./mood";

/**
 * The entries as pages, oldest first, with their photos: it prints itself once the photos are
 * here, and is never seen on screen. Every browser can save what it prints as a PDF.
 */
export function PrintView({
  entries,
  done,
}: {
  entries: readonly JournalEntry[];
  done: (missing: number) => void;
}) {
  const { photo } = useJournal();
  const [pictures, setPictures] = useState<Map<string, string>>();
  const page = useRef<HTMLDivElement>(null);
  const finish = useRef(done);
  finish.current = done;
  useEffect(() => {
    let live = true;
    const found = new Map<string, string>();
    const queue = new Set(entries.flatMap((entry) => entry.images ?? [])).values();
    const work = async () => {
      for (const url of queue) {
        if (!live) return;
        try {
          const blob = await photo(url);
          if (live) found.set(url, rasterBlobUrl(blob));
        } catch {
          // Counted below: the words still print.
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, work)).then(() => live && setPictures(found));
    return () => {
      live = false;
      for (const src of found.values()) URL.revokeObjectURL(src);
    };
  }, [entries, photo]);
  useEffect(() => {
    if (!pictures) return;
    let live = true;
    const wanted = new Set(entries.flatMap((entry) => entry.images ?? [])).size;
    const end = () => finish.current(wanted - pictures.size);
    addEventListener("afterprint", end);
    const images = [...(page.current?.querySelectorAll("img") ?? [])];
    void Promise.allSettled(images.map((image) => image.decode())).then(() => {
      if (live) window.print();
    });
    return () => {
      live = false;
      removeEventListener("afterprint", end);
    };
  }, [pictures, entries]);
  return createPortal(
    <div ref={page} className="jn-print">
      {pictures &&
        [...entries].reverse().map((entry) => (
          <article key={entry.url}>
            <p>
              {[
                formatDateTime(entry.created),
                entry.location,
                entry.weather,
                entry.mood && moodName(entry.mood),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {entry.title && <h2 dir="auto">{entry.title}</h2>}
            <SafeMarkdown className="jn-prose">{entry.text}</SafeMarkdown>
            {entry.images?.map((url) => {
              const src = pictures.get(url);
              // biome-ignore lint/performance/noImgElement: private photos use local object URLs
              return src && <img key={url} src={src} alt="" />;
            })}
            {entry.tags && entry.tags.length > 0 && (
              <p>{entry.tags.map((tag) => `#${tag}`).join(" ")}</p>
            )}
          </article>
        ))}
    </div>,
    document.body,
  );
}
