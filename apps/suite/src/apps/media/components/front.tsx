// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
  useBackLayer,
} from "@jeswr/suite-ui";
import {
  Check,
  LayoutGrid,
  List,
  ListChecks,
  ListPlus,
  Play,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
} from "react";
import { formatDay } from "@/lib/dates";
import { yearHref } from "../lib/diary";
import { itemHref } from "../lib/links";
import { upNext, upNextList } from "../lib/lists";
import { atEnd, nextSeason, progressUnitFor, stepped } from "../lib/progress";
import {
  extraFilters,
  filterMedia,
  filterYears,
  frontPage,
  groupShelf,
  isNarrowed,
  KIND_LABELS,
  localMediaDate,
  type MediaFilters,
  ofKind,
  oneSitting,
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
import type { ListSnapshot } from "../state/list-store";
import { useMediaApp } from "../state/media-context";
import { Arrange } from "./arrange";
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
  const { update, updateWithUndo, finish, offline } = useMediaApp();
  const { data } = record;
  const unit = progressUnitFor(data.kind);
  const next = stepped(data, 1);
  const pages = next - (data.progress ?? 0);
  const ended = atEnd(data);
  const season = nextSeason(data);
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
        {unit ? (
          <ProgressPlace record={record} />
        ) : (
          <div className="media-continue-place">{statusLabel(data.status, data.kind)}</div>
        )}
        {data.started && <p className="media-small">Since {formatDay(data.started)}</p>}
        <div className="media-actions">
          {ended && data.kind === "tv" && (
            <Button
              size="sm"
              disabled={offline}
              aria-label={`Start season ${season.season} of ${data.title}`}
              onClick={() =>
                updateWithUndo(record, season, `'${data.title}': season ${season.season}`)
              }
            >
              <Play size={16} aria-hidden="true" />
              Season {season.season}
            </Button>
          )}
          {unit && !ended && (
            <Button
              size="sm"
              disabled={offline}
              aria-label={`${unit === "page" ? `Read ${pages} more ${pages === 1 ? "page" : "pages"} of` : `Watched episode ${next} of`} ${data.title}`}
              onClick={() => update(record, { progress: next, progressUnit: unit })}
            >
              <Plus size={16} aria-hidden="true" />
              {unit === "page"
                ? `${pages} more ${pages === 1 ? "page" : "pages"}`
                : `Episode ${next}`}
            </Button>
          )}
          <Button
            size="sm"
            variant={ended && unit === "page" ? "default" : "outline"}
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
/** Whether the order for what is next can't be read or kept, so that moving something would be lost. */
const orderUnknown = ({ lists, unavailable, unsupported }: ListSnapshot) =>
  unsupported || (unavailable && !upNextList(lists));
/** What someone wants to try, in the order they give it. */
function MyOrder({ records }: { records: readonly MediaRecord[] }) {
  const { offline, listActions, lists } = useMediaApp();
  const unknown = orderUnknown(lists);
  return (
    <>
      <p className="media-small media-order-hint">
        {lists.unsupported
          ? "Your storage can't keep an order of your own yet. The latest addition comes first."
          : unknown
            ? "Couldn't read your order just now, so the latest addition comes first. Refresh to try again."
            : "Drag to put these in your order. What you haven't placed follows, latest addition first."}
      </p>
      <Arrange
        label="Up next, in your order"
        disabled={offline}
        fixed={unknown}
        move={(from, to) => listActions.moveNext(records, from, to)}
        items={records.map((record, index) => ({
          id: record.id,
          title: record.data.title,
          children: (
            <>
              <Link href={itemHref(record)} className="media-list-item">
                <span className="media-list-number" aria-hidden="true">
                  {index + 1}
                </span>
                <MediaCover data={record.data} />
                <span className="media-row-main">
                  <span className="media-row-title">{record.data.title}</span>
                  <span className="media-small">
                    {[KIND_LABELS[record.data.kind], record.data.creator, record.data.year]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </Link>
              <NextStep record={record} />
            </>
          ),
        }))}
      />
    </>
  );
}
/** What is being done with several items at once. */
function SelectionBar({
  chosen,
  total,
  onAll,
  onDone,
}: {
  chosen: readonly MediaRecord[];
  total: number;
  onAll: () => void;
  onDone: () => void;
}) {
  const { addToLists, offline } = useMediaApp();
  useBackLayer(true, onDone, { always: true });
  useEffect(() => {
    const leave = (event: KeyboardEvent) => {
      // A dialog over the shelf closes first.
      if (event.key === "Escape" && !document.querySelector("[role=dialog]")) onDone();
    };
    document.addEventListener("keydown", leave);
    return () => document.removeEventListener("keydown", leave);
  }, [onDone]);
  return (
    <section className="media-selection" aria-label="Selected items">
      <strong role="status">{chosen.length} selected</strong>
      {chosen.length < total && (
        <Button variant="ghost" size="sm" onClick={onAll}>
          Select all {total}
        </Button>
      )}
      <Button size="sm" disabled={offline || !chosen.length} onClick={() => addToLists(chosen)}>
        <ListPlus size={16} aria-hidden="true" />
        Add to list
      </Button>
      <Button size="sm" variant="outline" onClick={onDone}>
        Done
      </Button>
    </section>
  );
}
const ANY = "any";
/** A long shelf is shown in parts, with a way to jump to each. */
const GROUPED_FROM = 40;

interface ShelfProps {
  filters: MediaFilters;
  onAdd: () => void;
}
function Shelf({
  filters,
  onAdd,
  onChange,
}: ShelfProps & { onChange: (next: MediaFilters) => void }) {
  const { records, lists } = useMediaApp();
  const id = useId();
  /** The items chosen, while several are being chosen. */
  const [selected, setSelected] = useState<ReadonlySet<string>>();
  const extra = extraFilters(filters);
  const [filtering, setFiltering] = useState(extra > 0);
  const mine = filters.sort === "mine";
  const found = useMemo(() => {
    const some = filterMedia(records, filters);
    if (!mine) return some;
    const shown = new Set(some);
    return upNext(records, upNextList(lists.lists)?.data).filter((record) => shown.has(record));
  }, [records, filters, mine, lists.lists]);
  const times = useMemo(() => timesFinished(records), [records]);
  const years = useMemo(() => filterYears(records), [records]);
  const groups = useMemo(
    () =>
      found.length >= GROUPED_FROM && !mine
        ? groupShelf(found, filters)
        : [{ label: "", records: found }],
    [found, filters, mine],
  );
  const grouped = groups.length > 1;
  const show = (change: Partial<MediaFilters>) => {
    const next = { ...filters, ...change };
    if (next.sort === "mine" && next.status !== "want") next.sort = "recent";
    // What stands above the shelf comes and goes with the filters, so it is brought back in view.
    followShelf.current = isNarrowed(next) !== isNarrowed(filters);
    onChange(next);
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
      {list.map((record) => {
        const item = filters.list ? (
          <MediaRow record={record} times={times(record)} />
        ) : (
          <Poster record={record}>
            <PosterFact record={record} times={times(record)} />
          </Poster>
        );
        return (
          <li key={record.id}>
            {selected ? (
              <label className="media-pick">
                <input
                  type="checkbox"
                  aria-label={record.data.title}
                  checked={selected.has(record.id)}
                  onChange={({ target }) => {
                    const next = new Set(selected);
                    if (target.checked) next.add(record.id);
                    else next.delete(record.id);
                    setSelected(next);
                  }}
                />
                {/* Its links rest while it is being chosen. */}
                <div inert>{item}</div>
              </label>
            ) : (
              item
            )}
          </li>
        );
      })}
    </ul>
  );
  const chosen = selected && found.filter((record) => selected.has(record.id));
  const doneSelecting = useCallback(() => setSelected(undefined), []);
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
            options={(Object.entries(SORT_LABELS) as [MediaFilters["sort"], string][]).filter(
              ([sort]) => sort !== "mine" || filters.status === "want",
            )}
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
          {!mine && found.length > 0 && (
            <IconButton
              variant="ghost"
              label="Select several"
              aria-pressed={!!selected}
              onClick={() => setSelected(selected ? undefined : new Set())}
            >
              <ListChecks size={20} aria-hidden="true" />
            </IconButton>
          )}
          {!mine && (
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
          )}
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
        mine ? (
          <MyOrder records={found} />
        ) : grouped ? (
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
      {chosen && (
        <SelectionBar
          chosen={chosen}
          total={found.length}
          onAll={() => setSelected(new Set(found.map((record) => record.id)))}
          onDone={doneSelecting}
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
export function Front({ filters: address, onAdd }: ShelfProps) {
  const { records, lists, listActions, offline } = useMediaApp();
  const router = useRouter();
  // While the address catches up, the next choice builds on the one just made.
  // Back and links still take their filters from the address.
  const [filters, select] = useOptimistic(address);
  const show = (next: MediaFilters) => {
    startTransition(() => {
      select(next);
      router.replace(shelfHref(next), { scroll: false });
    });
  };
  const { continuing, finished } = frontPage(records, filters.kind);
  const next = ofKind(upNext(records, upNextList(lists.lists)?.data), filters.kind);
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
                next.length > 1 && (
                  <Link
                    href={shelfHref({ kind: filters.kind, status: "want", sort: "mine" })}
                    className="media-more"
                  >
                    {next.length > NEXT_SHOWN || orderUnknown(lists)
                      ? `See all ${next.length}`
                      : "Change order"}
                  </Link>
                )
              }
            >
              <Arrange
                label="Up next"
                className="media-strip media-arrange-grid"
                direction="across"
                disabled={offline}
                fixed={orderUnknown(lists)}
                move={(from, to) => listActions.moveNext(next, from, to)}
                items={next.slice(0, NEXT_SHOWN).map((record) => ({
                  id: record.id,
                  title: record.data.title,
                  children: (
                    <Poster record={record}>
                      <NextStep record={record} />
                    </Poster>
                  ),
                }))}
              />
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
        <Shelf filters={filters} onAdd={onAdd} onChange={show} />
      </div>
    </>
  );
}
