// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { RotateCcw } from "lucide-react";
import Link from "next/link";
import { useId, useMemo } from "react";
import { dateLocale, formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { type DiaryKind, type DiaryMonth, mediaDiary, yearHref } from "../lib/diary";
import { itemHref } from "../lib/links";
import { KIND_LABELS, SHELF_LABELS, shelfHref } from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { Stars } from "./stars";
import { KindTabs, YearChoice } from "./year-tools";

const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(dateLocale(), { ...options, timeZone: "UTC" });

function Entry({ record, again }: { record: MediaRecord; again: boolean }) {
  const { data } = record;
  return (
    <Link href={itemHref(record)} className="media-diary-entry">
      <MediaCover data={data} />
      <span className="media-row-main">
        <span className="media-row-title">{data.title}</span>
        <span className="media-small">
          {[KIND_LABELS[data.kind], data.creator, data.year].filter(Boolean).join(" · ")}
        </span>
        {(data.rating !== undefined || again) && (
          <span className="media-diary-facts">
            {data.rating !== undefined && <Stars rating={data.rating} />}
            {again && (
              <span className="media-small">
                <RotateCcw size={14} aria-hidden="true" />
                Again
              </span>
            )}
          </span>
        )}
        {data.review && <span className="media-diary-review">{data.review}</span>}
      </span>
    </Link>
  );
}
function Month({
  month: { month, records },
  asked,
  again,
}: {
  month: DiaryMonth;
  asked: boolean;
  again: (record: MediaRecord) => boolean;
}) {
  const id = useId();
  const days = new Map<string, MediaRecord[]>();
  for (const record of records) {
    const day = record.data.finished as string;
    days.set(day, [...(days.get(day) ?? []), record]);
  }
  return (
    <section aria-labelledby={id} className="media-diary-month">
      <h2 id={id} tabIndex={-1} data-open-at={asked || undefined}>
        {part(`${month}-01`, { month: "long" })}{" "}
        <span className="media-small">{records.length}</span>
      </h2>
      <ol>
        {[...days].map(([day, items]) => (
          <li key={day}>
            <p className="media-diary-day">
              <span className="sr-only">{formatDay(day)}</span>
              <strong aria-hidden="true">{part(day, { day: "numeric" })}</strong>
              <span aria-hidden="true" className="media-small">
                {part(day, { weekday: "short" })}
              </span>
            </p>
            <ul>
              {items.map((record) => (
                <li key={record.id}>
                  <Entry record={record} again={again(record)} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What was finished, day by day, a year at a time. */
export function DiaryView({
  asked,
  kind,
  month,
  onAdd,
}: {
  asked: string | null;
  kind: DiaryKind;
  /** The month to open at, such as "2026-12". */
  month: string | null;
  onAdd: () => void;
}) {
  const { records, offline } = useMediaApp();
  const diary = useMemo(() => mediaDiary(records, kind, asked), [records, kind, asked]);
  const { year, years, months, total, undated } = diary;
  const earlier = years.find((value) => value < year);
  return (
    <div className="media-year media-diary">
      <header className="media-year-head">
        <AppHeading>Diary {year}</AppHeading>
        <div className="media-actions">
          <YearChoice page="diary" year={year} kind={kind} years={years} />
        </div>
      </header>
      <div className="media-year-tools">
        <KindTabs page="diary" year={year} kind={kind} />
        <p className="media-small" role="status">
          {total} finished
        </p>
      </div>
      {months.map((item) => (
        <Month key={item.month} month={item} asked={item.month === month} again={diary.again} />
      ))}
      {!total && (
        <EmptyState
          variant={years.length ? "filtered-empty" : "first-use"}
          headingLevel={2}
          title={
            kind === "all"
              ? `Nothing finished in ${year}`
              : `No ${kind === "tv" ? "TV" : SHELF_LABELS[kind].toLowerCase()} finished in ${year}`
          }
          body="Log a film you saw or a book you read, with the day you finished it."
          primaryAction={
            <Button onClick={onAdd} disabled={offline}>
              Log something
            </Button>
          }
        />
      )}
      {earlier !== undefined && (
        <Link href={yearHref("diary", { year: earlier, kind })} className="media-more">
          Go on to {earlier}
        </Link>
      )}
      {undated > 0 && (
        <p className="media-small">
          {undated} finished without a date, so not in the diary.{" "}
          <Link href={shelfHref({ kind, status: "finished" })} className="media-more">
            See all finished
          </Link>
        </p>
      )}
    </div>
  );
}
