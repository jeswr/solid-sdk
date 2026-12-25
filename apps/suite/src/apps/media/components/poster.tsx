// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay } from "@/lib/dates";
import { itemHref } from "../lib/links";
import { progressLabel } from "../lib/progress";
import { KIND_LABELS, statusLabel, timesLabel } from "../lib/view";
import { MediaCover } from "./cover";
import { ProgressText } from "./progress";
import { Stars } from "./stars";

/** One item on a shelf: its cover, name and the one fact that matters there. */
export function Poster({ record, children }: { record: MediaRecord; children?: ReactNode }) {
  const { data } = record;
  return (
    <article className="media-poster">
      <Link href={itemHref(record)} className="media-poster-link">
        <MediaCover data={data} />
        <span className="media-poster-title">{data.title}</span>
      </Link>
      {children}
    </article>
  );
}
/** What a poster says beneath its name. */
export function PosterFact({ record, times }: { record: MediaRecord; times: number }) {
  const { data } = record;
  const often = times > 1 && (
    <span className="media-small">
      <span aria-hidden="true">×{times}</span>
      <span className="sr-only">{timesLabel(data.kind, times)}</span>
    </span>
  );
  if (data.rating !== undefined)
    return (
      <span className="media-poster-fact">
        <Stars rating={data.rating} />
        {often}
      </span>
    );
  return (
    <span className="media-small">
      {data.status === "in-progress" && progressLabel(data) ? (
        <ProgressText data={data} />
      ) : (
        statusLabel(data.status, data.kind)
      )}{" "}
      {often}
    </span>
  );
}
export function MediaRow({ record, times }: { record: MediaRecord; times: number }) {
  const { data } = record;
  return (
    <article className="media-row">
      <Link href={itemHref(record)} className="media-row-link">
        <MediaCover data={data} />
        <span className="media-row-main">
          <span className="media-row-title">{data.title}</span>
          <span className="media-small">
            {[
              KIND_LABELS[data.kind],
              data.creator,
              data.year,
              times > 1 && timesLabel(data.kind, times),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="media-row-facts">
          {data.rating !== undefined && <Stars rating={data.rating} />}
          <span className="media-small">
            {data.finished
              ? `Finished ${formatDay(data.finished)}`
              : statusLabel(data.status, data.kind)}
            {data.status === "in-progress" && progressLabel(data) && (
              <>
                {" · "}
                <ProgressText data={data} />
              </>
            )}
          </span>
        </span>
      </Link>
    </article>
  );
}
