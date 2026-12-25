// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import {
  Button,
  EmptyState,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { ImageDown } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useId, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { type DiaryKind, yearHref } from "../lib/diary";
import { itemHref } from "../lib/links";
import { type Goals, goalKey, MAX_GOAL } from "../lib/pod-files";
import {
  countLabel,
  localMediaDate,
  ofKind,
  SHELF_KINDS,
  SHELF_LABELS,
  shelfKind,
} from "../lib/view";
import { goalPace, monthName, type YearReview, yearReview, yearsToShow } from "../lib/year";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { Field, formReader, KIND_ICONS } from "./fields";
import { Stars } from "./stars";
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
type GoalKind = DiaryKind;
const goalName = (year: number, kind: GoalKind) =>
  kind === "all" ? `Goal for ${year}` : `Goal for ${year}, ${SHELF_LABELS[kind]}`;
/** The goals of a year: one for everything, and one for each kind, such as books. */
function GoalsPanel({
  year,
  kind,
  counts,
}: {
  year: number;
  kind: GoalKind;
  /** How many were finished in the year. */
  counts: (kind: GoalKind) => number;
}) {
  const { files, offline } = useMediaApp();
  const id = useId();
  const [goals, setGoals] = useState<Goals>();
  const [canStore, setCanStore] = useState(false);
  const [editing, setEditing] = useState<GoalKind>();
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
  const kinds: GoalKind[] = kind === "all" ? ["all", ...SHELF_KINDS] : [kind];
  const set = kinds.filter((value) => goals[goalKey(year, value)]);
  const free = kinds.filter((value) => !set.includes(value));
  const save = async (value: GoalKind, next: number | undefined) => {
    setState("saving");
    try {
      setGoals(await (await files()).saveGoal(goalKey(year, value), next));
      setEditing(undefined);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  const stop = () => {
    setEditing(undefined);
    setState("idle");
  };
  const label = (value: GoalKind) => (value === "all" ? "Everything" : SHELF_LABELS[value]);
  return (
    <section className="media-panel media-goals" aria-labelledby="media-goal">
      <h2 id="media-goal">{set.length > 1 ? `Goals for ${year}` : goalName(year, kind)}</h2>
      {set.map((value) => {
        const goal = goals[goalKey(year, value)] as number;
        const done = counts(value);
        const pace = goalPace(done, goal, year, localMediaDate());
        return (
          <div key={value}>
            <p className="media-figure">
              {done}{" "}
              <span className="media-small">
                of {value === "all" ? goal : countLabel(value, goal)}
              </span>
            </p>
            <div
              className="media-meter"
              role="progressbar"
              aria-label={goalName(year, value)}
              aria-valuemin={0}
              aria-valuemax={goal}
              aria-valuenow={Math.min(goal, done)}
            >
              <span style={{ width: `${pace.share * 100}%` }} />
            </div>
            <div className="media-goal-foot">
              <p className="media-small">{pace.message}</p>
              <Button
                size="sm"
                variant="ghost"
                disabled={offline}
                aria-label={
                  value === "all" ? "Change goal" : `Change goal for ${SHELF_LABELS[value]}`
                }
                onClick={() => setEditing(value)}
              >
                Change
              </Button>
            </div>
          </div>
        );
      })}
      {editing ? (
        <form
          key={editing}
          className="media-form"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void save(editing, formReader(event.currentTarget).number("goal"));
          }}
        >
          {free.includes(editing) && free.length > 1 && (
            <div className="media-field">
              <Label htmlFor={`${id}-kind`}>Count</Label>
              <Select value={editing} onValueChange={(value) => setEditing(value as GoalKind)}>
                <SelectTrigger id={`${id}-kind`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {free.map((value) => (
                    <SelectItem key={value} value={value}>
                      {label(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Field
            label={editing === "all" ? "Things to finish" : `${label(editing)} to finish`}
            name="goal"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_GOAL}
            autoFocus
            defaultValue={goals[goalKey(year, editing)]}
            hint="Leave empty for no goal. Only you can see it."
          />
          <div className="media-actions">
            <Button type="submit" size="sm" disabled={offline || state === "saving"}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={stop}>
              Cancel
            </Button>
          </div>
          {state === "failed" && (
            <p role="alert" className="media-form-error">
              Couldn't save your goal. Try again.
            </p>
          )}
        </form>
      ) : (
        free.length > 0 && (
          <>
            {!set.length && (
              <p className="media-small">
                {kind === "all"
                  ? "Finish a number of things this year, or of books alone, at your own pace."
                  : "Finish a number of them this year, at your own pace."}
              </p>
            )}
            <Button
              size="sm"
              variant={set.length ? "ghost" : "outline"}
              disabled={offline}
              onClick={() => setEditing(free[0])}
            >
              {set.length ? "Add another goal" : "Set a goal"}
            </Button>
          </>
        )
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

export function YearView({ asked, kind = "all" }: { asked: string | null; kind?: DiaryKind }) {
  const { records } = useMediaApp();
  const [picture, setPicture] = useState(false);
  const years = yearsToShow(records);
  const year =
    years.find((value) => String(value) === asked) ?? Number(localMediaDate().slice(0, 4));
  const whole = yearReview(records, year);
  const review = kind === "all" ? whole : yearReview(ofKind(records, kind), year);
  const goalsPanel = (
    <GoalsPanel
      key={`${year} ${kind}`}
      year={year}
      kind={kind}
      counts={(value) =>
        value === "all"
          ? whole.total
          : (whole.kinds.find((item) => item.kind === value)?.count ?? 0)
      }
    />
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
      {whole.total > 0 && <KindTabs page="year" year={year} kind={kind} />}
      {review.total === 0 ? (
        <>
          <EmptyState
            headingLevel={2}
            title={
              whole.total
                ? `No ${kind === "tv" ? "TV" : SHELF_LABELS[kind as "film"].toLowerCase()} finished in ${year}`
                : "Your year starts with one finished thing"
            }
            body="Finish a film, series, book or game and it shows up here."
            primaryAction={
              <Button asChild>
                <Link href="/media">Go to your shelf</Link>
              </Button>
            }
          />
          <div className="media-panels">{goalsPanel}</div>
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
            <div className="media-section-head">
              <h2 id="media-months">Month by month</h2>
              <Link href={yearHref("diary", { year, kind })} className="media-more">
                Open the diary
              </Link>
            </div>
            <Months review={review} kind={kind} />
          </section>
          <div className="media-panels">
            {review.favourite && <Favourite record={review.favourite} />}
            <Ratings review={review} />
            {goalsPanel}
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
