// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaRecord } from "@jeswr/solid-media-log";
import {
  Button,
  EmptyState,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { Check, LayoutGrid, List, Play, Plus, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { yearHref } from "../lib/diary";
import { itemHref } from "../lib/links";
import {
  extraFilters,
  filterMedia,
  filterYears,
  frontPage,
  groupShelf,
  isNarrowed,
  localMediaDate,
  type MediaFilters,
  oneSitting,
  progressStep,
  progressUnitFor,
  RATING_LABELS,
  SHELF_KINDS,
  SHELF_LABELS,
  SORT_LABELS,
  STATUS_LABELS,
  shelfHref,
  statusLabel,
  statusPatch,
  timesFinished,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { MediaRow, Poster, PosterFact } from "./poster";
import { ProgressPlace } from "./progress";
import { Stars } from "./stars";

/** How many posters the front page shows before "See all". */
const NEXT_SHOWN = 8;

function Section({
  title,
  more,
  children,
}: {
  title: string;
  more?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="media-section">
      <div className="media-section-head">
        <h2 id={id}>{title}</h2>
        {more}
      </div>
      {children}
    </section>
  );
}
/** Something in progress, with the next step one tap away. */
function ContinueCard({ record }: { record: MediaRecord }) {
  const { update, finish, offline } = useMediaApp();
  const { data } = record;
  const unit = progressUnitFor(data.kind);
  const next = (data.progress ?? 0) + progressStep(data.kind);
  return (
    <article className="media-continue">
      <Link href={itemHref(record)} tabIndex={-1} aria-hidden="true">
        <MediaCover data={data} />
      </Link>
      <div>
        <h3>
          <Link href={itemHref(record)}>{data.title}</Link>
        </h3>
        {data.creator && <p className="media-small">{data.creator}</p>}
        <div className="media-continue-place">
          {unit ? (
            <ProgressPlace
              record={record}
              label={`${unit === "page" ? "Page" : "Episode"} reached in ${data.title}`}
            />
          ) : (
            statusLabel(data.status, data.kind)
          )}
          {data.started && <span className="media-small">since {formatDay(data.started)}</span>}
        </div>
        <div className="media-actions">
          {unit && (
            <Button
              size="sm"
              disabled={offline}
              aria-label={`${unit === "page" ? "Read 10 more pages of" : `Watched episode ${next} of`} ${data.title}`}
              onClick={() => update(record, { progress: next, progressUnit: unit })}
            >
              <Plus size={16} aria-hidden="true" />
              {unit === "page" ? "10 more pages" : `Episode ${next}`}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={offline}
            aria-label={`Finished ${data.title}`}
            onClick={() => finish(record)}
          >
            <Check size={16} aria-hidden="true" />
            Finished
          </Button>
        </div>
      </div>
    </article>
  );
}
/** What comes next for something on the list: a film is seen in one go, anything else is begun. */
function NextStep({ record }: { record: MediaRecord }) {
  const { updateWithUndo, finish, offline } = useMediaApp();
  const { data } = record;
  const once = oneSitting(data.kind);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={offline}
      aria-label={`${once ? "Watched" : "Start"} ${data.title}`}
      onClick={() =>
        once
          ? finish(record)
          : updateWithUndo(
              record,
              statusPatch(data, "in-progress", localMediaDate()),
              `Started ${data.title}`,
            )
      }
    >
      {once ? <Check size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
      {once ? "Watched" : "Start"}
    </Button>
  );
}
function Choose<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="media-choose">
      <label htmlFor={id} className="media-small">
        {label}
      </label>
      <Select value={value} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
const ANY = "any";
/** A long shelf is shown in parts, with a way to jump to each. */
const GROUPED_FROM = 40;

function Shelf({ filters, onAdd }: { filters: MediaFilters; onAdd: () => void }) {
  const { records } = useMediaApp();
  const router = useRouter();
  const id = useId();
  const extra = extraFilters(filters);
  const [filtering, setFiltering] = useState(extra > 0);
  const found = useMemo(() => filterMedia(records, filters), [records, filters]);
  const times = useMemo(() => timesFinished(records), [records]);
  const years = useMemo(() => filterYears(records), [records]);
  const groups = useMemo(
    () =>
      found.length >= GROUPED_FROM ? groupShelf(found, filters) : [{ label: "", records: found }],
    [found, filters],
  );
  const grouped = groups.length > 1;
  const show = (change: Partial<MediaFilters>) => {
    const next = { ...filters, ...change };
    // What stands above the shelf comes and goes with the filters, so it is brought back in view.
    followShelf.current = isNarrowed(next) !== isNarrowed(filters);
    router.replace(shelfHref(next), { scroll: false });
  };
  const followShelf = useRef(false);
  const narrowed = isNarrowed(filters);
  useLayoutEffect(() => {
    if (!followShelf.current) return;
    followShelf.current = false;
    if (narrowed) document.querySelector(".suite-main")?.scrollTo?.({ top: 0 });
    else document.getElementById("shelf")?.scrollIntoView?.({ block: "start" });
  }, [narrowed]);
  const yearChoice = (value: string) => (value === ANY ? undefined : Number(value));
  const title = filters.query
    ? `Results for “${filters.query}”`
    : filters.kind === "all"
      ? "Everything"
      : `All ${filters.kind === "tv" ? "TV" : SHELF_LABELS[filters.kind].toLowerCase()}`;
  const items = (list: readonly MediaRecord[], label: string) => (
    <ul className={filters.list ? "media-list" : "media-grid"} aria-label={label}>
      {list.map((record) => (
        <li key={record.id}>
          {filters.list ? (
            <MediaRow record={record} times={times(record)} />
          ) : (
            <Poster record={record}>
              <PosterFact record={record} times={times(record)} />
            </Poster>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <Section
      title={title}
      more={
        <span className="media-small" role="status">
          {found.length} {found.length === 1 ? "item" : "items"}
        </span>
      }
    >
      <div className="media-shelf-tools">
        <fieldset className="media-tabs">
          <legend className="sr-only">Show</legend>
          {(["all", ...Object.keys(STATUS_LABELS)] as MediaFilters["status"][]).map((status) => (
            <button
              type="button"
              key={status}
              aria-pressed={filters.status === status}
              onClick={() => show({ status })}
            >
              {status === "all" ? "All" : STATUS_LABELS[status]}
            </button>
          ))}
        </fieldset>
        <div className="media-shelf-view">
          <Choose
            label="Sort by"
            value={filters.sort}
            options={Object.entries(SORT_LABELS) as [MediaFilters["sort"], string][]}
            onChange={(sort) => show({ sort })}
          />
          <Button
            variant={extra ? "secondary" : "ghost"}
            aria-expanded={filtering}
            aria-controls={`${id}-filters`}
            onClick={() => setFiltering(!filtering)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            {extra ? `Filters (${extra})` : "Filters"}
          </Button>
          <IconButton
            variant="ghost"
            label={filters.list ? "Show as covers" : "Show as a list"}
            onClick={() => show({ list: !filters.list })}
          >
            {filters.list ? (
              <LayoutGrid size={20} aria-hidden="true" />
            ) : (
              <List size={20} aria-hidden="true" />
            )}
          </IconButton>
        </div>
      </div>
      <div id={`${id}-filters`} className="media-filters" hidden={!filtering}>
        <Choose
          label="Your rating"
          value={filters.rating}
          options={Object.entries(RATING_LABELS) as [MediaFilters["rating"], string][]}
          onChange={(rating) => show({ rating })}
        />
        <Choose
          label="Came out"
          value={String(filters.decade ?? ANY)}
          options={[
            [ANY, "Any time"],
            ...withChosen(years.decades, filters.decade).map(
              (year) => [String(year), `${year}s`] as const,
            ),
          ]}
          onChange={(value) => show({ decade: yearChoice(value) })}
        />
        <Choose
          label="Finished in"
          value={String(filters.finishedIn ?? ANY)}
          options={[
            [ANY, "Any year"],
            ...withChosen(years.finishedIn, filters.finishedIn).map(
              (year) => [String(year), String(year)] as const,
            ),
          ]}
          onChange={(value) => show({ finishedIn: yearChoice(value) })}
        />
        {extra > 0 && (
          <Button
            variant="ghost"
            onClick={() => show({ rating: "any", decade: undefined, finishedIn: undefined })}
          >
            Clear filters
          </Button>
        )}
      </div>
      {grouped && (
        <nav className="media-jump" aria-label="Jump to">
          {groups.map(({ label }, index) => (
            <button
              type="button"
              key={label}
              onClick={() => {
                const heading = document.getElementById(`${id}-${index}`);
                heading?.scrollIntoView?.({ block: "start" });
                heading?.focus({ preventScroll: true });
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {found.length ? (
        grouped ? (
          groups.map((group, index) => (
            <div key={group.label} className="media-group">
              <h3 id={`${id}-${index}`} tabIndex={-1}>
                {group.label} <span className="media-small">{group.records.length}</span>
              </h3>
              {items(group.records, `Media items, ${group.label}`)}
            </div>
          ))
        ) : (
          items(found, "Media items")
        )
      ) : (
        <EmptyState
          variant="filtered-empty"
          title={filters.query ? `Nothing matches “${filters.query}”` : "Nothing here yet"}
          body={
            extra
              ? "Nothing on your shelf fits these filters."
              : filters.query
                ? "Check the spelling, or add it as something new."
                : "Choose another shelf, or add something to this one."
          }
          primaryAction={<Button onClick={onAdd}>Add an item</Button>}
          secondaryAction={
            <Button variant="outline" asChild>
              <Link href="/media">Show everything</Link>
            </Button>
          }
        />
      )}
    </Section>
  );
}
/** A year from a link may not be on the shelf; its filter still has to show it. */
const withChosen = (years: readonly number[], chosen: number | undefined) =>
  chosen === undefined || years.includes(chosen) ? years : [chosen, ...years];

/**
 * What someone is in the middle of, what is next, what they finished, then the whole shelf. Asking
 * for part of the shelf shows that part alone.
 */
export function Front({ filters, onAdd }: { filters: MediaFilters; onAdd: () => void }) {
  const { records } = useMediaApp();
  const { continuing, next, finished } = frontPage(records, filters.kind);
  return (
    <>
      {/* The sidebar holds these where there is room for one. */}
      <nav className="media-kinds" aria-label="Kinds">
        {(["all", ...SHELF_KINDS] as const).map((kind) => (
          <Link
            key={kind}
            href={shelfHref({ kind })}
            aria-current={filters.kind === kind && !filters.query ? "page" : undefined}
          >
            {kind === "all" ? "All" : SHELF_LABELS[kind]}
          </Link>
        ))}
      </nav>
      {!isNarrowed(filters) && (
        <>
          {continuing.length > 0 && (
            <Section title="Continue">
              <ul className="media-continuing">
                {continuing.map((record) => (
                  <li key={record.id}>
                    <ContinueCard record={record} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {next.length > 0 && (
            <Section
              title="Up next"
              more={
                next.length > NEXT_SHOWN && (
                  <Link
                    href={shelfHref({ kind: filters.kind, status: "want" })}
                    className="media-more"
                  >
                    See all {next.length}
                  </Link>
                )
              }
            >
              <ul className="media-strip">
                {next.slice(0, NEXT_SHOWN).map((record) => (
                  <li key={record.id}>
                    <Poster record={record}>
                      <NextStep record={record} />
                    </Poster>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {finished.length > 0 && (
            <Section
              title="Recently finished"
              more={
                <Link href={yearHref("diary", { kind: filters.kind })} className="media-more">
                  Open the diary
                </Link>
              }
            >
              <ul className="media-strip">
                {finished.map((record) => (
                  <li key={record.id}>
                    <Poster record={record}>
                      {record.data.rating !== undefined && <Stars rating={record.data.rating} />}
                      <span className="media-small">
                        {formatDay(record.data.finished as string)}
                      </span>
                    </Poster>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      <div id="shelf">
        <Shelf filters={filters} onAdd={onAdd} />
      </div>
    </>
  );
}
