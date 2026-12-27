// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { ImageDown } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { type DiaryKind, yearHref } from "../lib/diary";
import { itemHref } from "../lib/links";
import {
  countLabel,
  localMediaDate,
  ofKind,
  SHELF_KINDS,
  SHELF_LABELS,
  shelfKind,
} from "../lib/view";
import { monthName, type YearReview, yearReview, yearsToShow } from "../lib/year";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { KIND_ICONS } from "./fields";
import { Stars } from "./stars";
import { YearComparison } from "./year-comparison";
import { GoalsPanel, useYearGoals } from "./year-goals";
import { YearPictureDialog } from "./year-picture";
import { KindTabs, YearChoice } from "./year-tools";

/** A wall of covers, month by month: its height is the count. */
const SHOWN_PER_MONTH = 6;
function Months({ review, kind }: { review: YearReview; kind: DiaryKind }) {
  return (
    <ol className="media-months">
      {review.months.map((records, month) => (
        <li key={monthName(month)} data-empty={records.length ? undefined : ""}>
          <ul>
            {records.slice(0, SHOWN_PER_MONTH).map((record) => (
              <li key={record.id}>
                <Link
                  href={itemHref(record)}
                  aria-label={`${record.data.title}, finished ${formatDay(record.data.finished as string)}`}
                  title={record.data.title}
                >
                  <MediaCover data={record.data} />
                </Link>
              </li>
            ))}
            {records.length > SHOWN_PER_MONTH && (
              <li className="media-month-more">
                <Link
                  href={yearHref("diary", {
                    year: review.year,
                    kind,
                    month: `${review.year}-${String(month + 1).padStart(2, "0")}`,
                  })}
                  aria-label={`${records.length - SHOWN_PER_MONTH} more in ${monthName(month)}`}
                >
                  +{records.length - SHOWN_PER_MONTH}
                </Link>
              </li>
            )}
          </ul>
          <span className="media-month-name">
            {monthName(month)}
            <span className="sr-only">, </span>
            <strong>{records.length}</strong>
            <span className="sr-only"> finished</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
function Ratings({ review }: { review: YearReview }) {
  const most = Math.max(...review.ratings.map(({ count }) => count));
  const rated = review.ratings.reduce((sum, { count }) => sum + count, 0);
  if (!rated) return null;
  return (
    <section className="media-panel" aria-labelledby="media-ratings">
      <h2 id="media-ratings">Your ratings</h2>
      <p className="media-figure">
        {review.average?.toFixed(1)} <span className="media-small">average of {rated}</span>
      </p>
      <ol className="media-ratings">
        {review.ratings.map(({ rating, count }) => (
          <li
            key={rating}
            title={`${rating} ${rating === 1 ? "star" : "stars"}: ${count}`}
            aria-label={`${rating} ${rating === 1 ? "star" : "stars"}: ${count}`}
          >
            <span aria-hidden="true">{count === most ? count : ""}</span>
            <span
              aria-hidden="true"
              className="media-rating-bar"
              style={{ height: `${(count / most) * 100}%` }}
            />
          </li>
        ))}
      </ol>
      <p className="media-rating-ends" aria-hidden="true">
        <span>½ star</span>
        <span>5 stars</span>
      </p>
    </section>
  );
}
function Favourite({ record }: { record: MediaRecord }) {
  const { data } = record;
  return (
    <section className="media-panel media-favourite" aria-labelledby="media-favourite">
      <MediaCover data={data} />
      <div>
        <h2 id="media-favourite">Favourite</h2>
        <p className="media-favourite-title">
          <Link href={itemHref(record)}>{data.title}</Link>
        </p>
        {data.creator && <p className="media-small">{data.creator}</p>}
        <Stars rating={data.rating as number} />
        {data.review && <blockquote>{data.review}</blockquote>}
      </div>
    </section>
  );
}

export function YearView({ asked, kind = "all" }: { asked: string | null; kind?: DiaryKind }) {
  const { records } = useMediaApp();
  const [picture, setPicture] = useState(false);
  const file = useYearGoals();
  const today = localMediaDate();
  const years = yearsToShow(records, today, file.goals);
  // Keep the year the person opened, even if a refresh removes its last finish
  // while they're entering its first goal.
  const year = asked && /^[1-9]\d{3}$/.test(asked) ? Number(asked) : Number(today.slice(0, 4));
  const shown = useMemo(() => (kind === "all" ? records : ofKind(records, kind)), [records, kind]);
  const whole = useMemo(() => yearReview(records, year), [records, year]);
  const review = useMemo(
    () => (kind === "all" ? whole : yearReview(shown, year)),
    [kind, whole, shown, year],
  );
  return (
    <div className="media-year">
      <header className="media-year-head">
        <AppHeading>Your {year}</AppHeading>
        <div className="media-actions">
          <YearChoice page="year" year={year} kind={kind} years={years} />
          {review.total > 0 && (
            <Button variant="outline" onClick={() => setPicture(true)}>
              <ImageDown size={16} aria-hidden="true" />
              Save as a picture
            </Button>
          )}
        </div>
      </header>
      {(whole.total > 0 || years.length > 1 || kind !== "all") && (
        <KindTabs page="year" year={year} kind={kind} />
      )}
      {review.total === 0 ? (
        <EmptyState
          headingLevel={2}
          title={
            kind !== "all"
              ? `No ${kind === "tv" ? "TV" : SHELF_LABELS[kind].toLowerCase()} finished in ${year}`
              : `Nothing finished in ${year}`
          }
          body="Finish a film, series, book or game and it shows up here."
          primaryAction={
            <Button asChild>
              <Link href="/media">Go to your shelf</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="media-year-total">
            <p>
              <strong>{review.total}</strong> finished
            </p>
            <ul>
              {review.kinds.map(({ kind, count }) => {
                const Icon = KIND_ICONS[kind];
                return (
                  <li key={kind}>
                    <Icon size={20} aria-hidden="true" />
                    {countLabel(kind, count)}
                  </li>
                );
              })}
            </ul>
          </div>
          <section aria-labelledby="media-months">
            <div className="media-section-head">
              <h2 id="media-months">Month by month</h2>
              <Link href={yearHref("diary", { year, kind })} className="media-more">
                Open the diary
              </Link>
            </div>
            <Months review={review} kind={kind} />
          </section>
        </>
      )}
      <div className="media-panels">
        {review.favourite && <Favourite record={review.favourite} />}
        {review.total > 0 && <Ratings review={review} />}
        <GoalsPanel key={`${year} ${kind}`} year={year} kind={kind} whole={whole} file={file} />
      </div>
      {review.total > 0 && (
        <details className="media-more-fields">
          <summary>Show as a table</summary>
          <div className="media-table-scroll">
            <table>
              <caption className="sr-only">Finished in {year}, by month and kind</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  {SHELF_KINDS.map((kind) => (
                    <th scope="col" key={kind}>
                      {SHELF_LABELS[kind]}
                    </th>
                  ))}
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {review.months.map((items, month) => (
                  <tr key={monthName(month)}>
                    <th scope="row">{monthName(month)}</th>
                    {SHELF_KINDS.map((kind) => (
                      <td key={kind}>
                        {items.filter(({ data }) => shelfKind(data.kind) === kind).length}
                      </td>
                    ))}
                    <td>{items.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <YearComparison
        year={year}
        years={years}
        kind={kind}
        records={shown}
        today={today}
        goals={file.goals}
      />
      {picture && <YearPictureDialog review={review} onClose={() => setPicture(false)} />}
    </div>
  );
}
