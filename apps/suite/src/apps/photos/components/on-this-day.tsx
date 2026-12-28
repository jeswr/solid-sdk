// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import Link from "next/link";
import { useMemo } from "react";
import type { LibraryPhoto } from "../lib/data/library";
import { onThisDay } from "../lib/library/dates";
import { openPhoto } from "./address";
import { photoHref } from "./photo-grid";
import { PhotoImage } from "./photo-image";
import { scrollerOf } from "./use-viewport";

/** Photos taken on today's date in earlier years. */
export function OnThisDay({ photos }: { photos: readonly LibraryPhoto[] }) {
  const memories = useMemo(() => onThisDay(photos), [photos]);
  if (!memories.length) return null;
  return (
    <section className="pho-memories" aria-labelledby="pho-memories">
      <h2 id="pho-memories">On this day</h2>
      <ul>
        {memories.slice(0, 8).map(({ years, photos: items }) => {
          const cover = items[0] as LibraryPhoto;
          const when = years === 1 ? "1 year ago" : `${years} years ago`;
          return (
            <li key={years}>
              <Link
                href={photoHref(cover.ref, "/photos")}
                aria-label={`${when}: ${cover.name}${items.length > 1 ? ` and ${items.length - 1} more` : ""}`}
                data-memory={cover.ref}
                onClick={(event) =>
                  openPhoto(event, {
                    from: "/photos",
                    ref: cover.ref,
                    scrollTop: scrollerOf(event.currentTarget).scrollTop,
                    memory: true,
                  })
                }
              >
                <PhotoImage
                  url={
                    cover.thumbnailUrl ?? (cover.kind === "video" ? undefined : cover.contentUrl)
                  }
                  name=""
                />
                <span aria-hidden="true">
                  <strong dir="auto">{when}</strong>
                  <bdi>{items.length > 1 ? `${items.length} photos` : cover.name}</bdi>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
