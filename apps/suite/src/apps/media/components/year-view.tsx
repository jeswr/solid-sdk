// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import {
  Button,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { ImageDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { itemHref } from "../lib/links";
import { type Goals, MAX_GOAL } from "../lib/pod-files";
import { countLabel, localMediaDate, SHELF_KINDS, SHELF_LABELS, shelfKind } from "../lib/view";
import { goalPace, monthName, type YearReview, yearReview, yearsToShow } from "../lib/year";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { Field, formReader, KIND_ICONS } from "./fields";
import { Stars } from "./stars";
import { YearPictureDialog } from "./year-picture";

/** A wall of covers, month by month: its height is the count. */
const SHOWN_PER_MONTH = 6;
function Months({ review }: { review: YearReview }) {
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
              <li className="media-month-more">{`+${records.length - SHOWN_PER_MONTH}`}</li>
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
function Goal({ review }: { review: YearReview }) {
  const { files, offline } = useMediaApp();
  const [goals, setGoals] = useState<Goals>();
  const [canStore, setCanStore] = useState(false);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  useEffect(() => {
    let live = true;
    void (async () => {
      const opened = await files();
      const read = opened.canStore ? await opened.goals() : {};
      if (!live) return;
      setCanStore(opened.canStore);
      setGoals(read);
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [files]);
  if (!goals || !canStore) return null;
  const goal = goals[review.year];
  const save = async (next: number | undefined) => {
    setState("saving");
    try {
      setGoals(await (await files()).saveGoal(review.year, next));
      setEditing(false);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  const pace = goal ? goalPace(review.total, goal, review.year, localMediaDate()) : undefined;
  return (
    <section className="media-panel" aria-labelledby="media-goal">
      <h2 id="media-goal">Goal for {review.year}</h2>
      {editing ? (
        <form
          className="media-form"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void save(formReader(event.currentTarget).number("goal"));
          }}
        >
          <Field
            label="Things to finish"
            name="goal"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_GOAL}
            autoFocus
            defaultValue={goal}
            hint="Leave empty for no goal. Only you can see it."
          />
          <div className="media-actions">
            <Button type="submit" size="sm" disabled={offline || state === "saving"}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
          {state === "failed" && (
            <p role="alert" className="media-form-error">
              Couldn't save your goal. Try again.
            </p>
          )}
        </form>
      ) : goal && pace ? (
        <>
          <p className="media-figure">
            {review.total} <span className="media-small">of {goal}</span>
          </p>
          <div
            className="media-meter"
            role="progressbar"
            aria-label={`Goal for ${review.year}`}
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(goal, review.total)}
          >
            <span style={{ width: `${pace.share * 100}%` }} />
          </div>
          <p className="media-small">{pace.message}</p>
          <Button size="sm" variant="ghost" disabled={offline} onClick={() => setEditing(true)}>
            Change goal
          </Button>
        </>
      ) : (
        <>
          <p className="media-small">Finish a number of things this year, at your own pace.</p>
          <Button size="sm" variant="outline" disabled={offline} onClick={() => setEditing(true)}>
            Set a goal
          </Button>
        </>
      )}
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

export function YearView({ asked }: { asked: string | null }) {
  const { records } = useMediaApp();
  const router = useRouter();
  const id = useId();
  const [picture, setPicture] = useState(false);
  const years = yearsToShow(records);
  const year =
    years.find((value) => String(value) === asked) ?? Number(localMediaDate().slice(0, 4));
  const review = yearReview(records, year);
  return (
    <div className="media-year">
      <header className="media-year-head">
        <AppHeading>Your {year}</AppHeading>
        <div className="media-actions">
          {years.length > 1 && (
            <>
              <label htmlFor={id} className="sr-only">
                Year
              </label>
              <Select
                value={String(year)}
                onValueChange={(value) =>
                  router.replace(`/media/year?year=${value}`, { scroll: false })
                }
              >
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
          {review.total > 0 && (
            <Button variant="outline" onClick={() => setPicture(true)}>
              <ImageDown size={16} aria-hidden="true" />
              Save as a picture
            </Button>
          )}
        </div>
      </header>
      {review.total === 0 ? (
        <>
          <EmptyState
            headingLevel={2}
            title="Your year starts with one finished thing"
            body="Finish a film, series, book or game and it shows up here."
            primaryAction={
              <Button asChild>
                <Link href="/media">Go to your shelf</Link>
              </Button>
            }
          />
          <div className="media-panels">
            <Goal key={year} review={review} />
          </div>
        </>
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
            <h2 id="media-months">Month by month</h2>
            <Months review={review} />
          </section>
          <div className="media-panels">
            {review.favourite && <Favourite record={review.favourite} />}
            <Ratings review={review} />
            <Goal key={year} review={review} />
          </div>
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
        </>
      )}
      {picture && <YearPictureDialog review={review} onClose={() => setPicture(false)} />}
    </div>
  );
}
