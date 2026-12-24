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
import { Check, LayoutGrid, List, Play, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useId } from "react";
import { formatDay } from "@/lib/dates";
import { itemHref } from "../lib/links";
import {
  filterMedia,
  frontPage,
  localMediaDate,
  type MediaFilters,
  progressLabel,
  progressStep,
  progressUnitFor,
  SHELF_KINDS,
  SHELF_LABELS,
  SORT_LABELS,
  STATUS_LABELS,
  shelfHref,
  statusLabel,
  statusPatch,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { MediaCover } from "./cover";
import { MediaRow, Poster, PosterFact } from "./poster";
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
        <p className="media-continue-place">
          {progressLabel(data) ?? statusLabel(data.status, data.kind)}
          {data.started && <span className="media-small"> since {formatDay(data.started)}</span>}
        </p>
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
function Shelf({ filters, onAdd }: { filters: MediaFilters; onAdd: () => void }) {
  const { records } = useMediaApp();
  const router = useRouter();
  const id = useId();
  const found = filterMedia(records, filters);
  const show = (change: Partial<MediaFilters>) =>
    router.replace(shelfHref({ ...filters, ...change }), { scroll: false });
  const title = filters.query
    ? `Results for “${filters.query}”`
    : filters.kind === "all"
      ? "Everything"
      : `All ${filters.kind === "tv" ? "TV" : SHELF_LABELS[filters.kind].toLowerCase()}`;
  return (
    <Section title={title}>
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
          <label htmlFor={id} className="media-small">
            Sort by
          </label>
          <Select
            value={filters.sort}
            onValueChange={(sort) => show({ sort: sort as MediaFilters["sort"] })}
          >
            <SelectTrigger id={id}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SORT_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
      <p className="sr-only" role="status">
        {found.length} {found.length === 1 ? "item" : "items"}
      </p>
      {found.length ? (
        <ul className={filters.list ? "media-list" : "media-grid"} aria-label="Media items">
          {found.map((record) => (
            <li key={record.id}>
              {filters.list ? (
                <MediaRow record={record} />
              ) : (
                <Poster record={record}>
                  <PosterFact record={record} />
                </Poster>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          variant="filtered-empty"
          title={filters.query ? `Nothing matches “${filters.query}”` : "Nothing here yet"}
          body={
            filters.query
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
/** What someone is in the middle of, what is next, what they finished, then the whole shelf. */
export function Front({ filters, onAdd }: { filters: MediaFilters; onAdd: () => void }) {
  const { records, update, offline } = useMediaApp();
  const { continuing, next, finished } = frontPage(records, filters.kind);
  const all = <T,>(shown: readonly T[], status: "want" | "finished") =>
    shown.length > (status === "want" ? NEXT_SHOWN : 0) && (
      <Link href={`${shelfHref({ kind: filters.kind, status })}#shelf`} className="media-more">
        See all{status === "want" ? ` ${shown.length}` : ""}
      </Link>
    );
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
      {!filters.query && (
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
            <Section title="Up next" more={all(next, "want")}>
              <ul className="media-strip">
                {next.slice(0, NEXT_SHOWN).map((record) => (
                  <li key={record.id}>
                    <Poster record={record}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={offline}
                        aria-label={`Start ${record.data.title}`}
                        onClick={() =>
                          update(record, statusPatch(record.data, "in-progress", localMediaDate()))
                        }
                      >
                        <Play size={14} aria-hidden="true" />
                        Start
                      </Button>
                    </Poster>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {finished.length > 0 && (
            <Section title="Recently finished" more={all(finished, "finished")}>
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
