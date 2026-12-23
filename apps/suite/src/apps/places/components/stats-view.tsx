// AUTHORED-BY Claude Opus 5.6
"use client";
import { historyDays, localDay, type PlaceData, type PlacesSnapshot } from "@jeswr/solid-places";
import { Button, EmptyState, IconButton, ToggleGroup, ToggleGroupItem } from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { capital, distance, duration, plural } from "../lib/format";
import { type Comparison, shiftPeriod, summarise } from "../lib/stats";
import { CategoryIcon, ModeIcon } from "./common";

const months = (at: Date, year = true) =>
  at.toLocaleDateString("en-GB", { month: "long", ...(year ? { year: "numeric" } : {}) });
/** "November", or "1 to 23 November" when only part of it is compared. */
function previousTitle(
  { start, end }: { start: Date; end: Date },
  partial: boolean,
  year: boolean,
) {
  if (!partial) return year ? String(start.getFullYear()) : months(start, false);
  const last = new Date(+end - 1);
  if (year) return `January to ${last.getDate()} ${months(last)}`;
  return last.getDate() === 1
    ? `1 ${months(start, false)}`
    : `1 to ${last.getDate()} ${months(start, false)}`;
}
function Tile({
  label,
  value,
  show,
  than,
}: {
  label: string;
  value: Comparison;
  show: (value: number) => string;
  than: string | undefined;
}) {
  const change = value.now - value.before;
  // A difference too small to show is no difference.
  const same = show(value.now) === show(value.before);
  return (
    <div className="pl-tile">
      <dt>{label}</dt>
      <dd>
        <strong>{show(value.now)}</strong>
        {than && (
          <span>
            {same ? "Same as" : `${show(Math.abs(change))} ${change > 0 ? "more" : "less"} than`}{" "}
            {than}
          </span>
        )}
      </dd>
    </div>
  );
}
interface BarRow extends Comparison {
  name: string;
  icon: ReactNode;
  value: string;
  earlier: string;
  open?: (() => void) | undefined;
}
/** One hue: length is the only thing compared. Every value is also written out. */
function Bars({ rows, than }: { rows: readonly BarRow[]; than: string | undefined }) {
  const most = Math.max(...rows.map(({ now, before }) => Math.max(now, than ? before : 0)));
  const width = (value: number) => ({ width: `${most ? (value / most) * 100 : 0}%` });
  return (
    <ul className="pl-bars">
      {rows.map(({ key, name, icon, now, before, value, earlier, open }) => (
        <li
          key={key}
          title={than ? `${name}: ${value}; ${earlier} in ${than}` : `${name}: ${value}`}
        >
          <span className="pl-bar-name">
            {icon}
            {open ? (
              <button data-slot="plain" type="button" onClick={open}>
                {name}
              </button>
            ) : (
              name
            )}
          </span>
          <span className="pl-bar-value">
            {value}
            {than && <span className="pl-muted">{before ? `was ${earlier}` : "new"}</span>}
          </span>
          <span className="pl-bar" aria-hidden="true">
            <span style={width(now)} />
            {than && <span style={width(before)} />}
          </span>
        </li>
      ))}
    </ul>
  );
}
export function StatsView({
  snapshot,
  period: chosen,
  setPeriod,
  select,
}: {
  snapshot: PlacesSnapshot;
  period: string | undefined;
  setPeriod: (period: string) => void;
  select: (url: string) => void;
}) {
  const [allPlaces, setAllPlaces] = useState(false);
  const today = localDay(new Date());
  const recent = useMemo(() => historyDays(snapshot).at(-1) ?? localDay(new Date()), [snapshot]);
  const value = chosen ?? recent.slice(0, 7);
  const year = value.length === 4;
  const stats = useMemo(() => summarise(snapshot, value), [snapshot, value]);
  const title = year ? value : months(stats.period.start);
  const than = stats.comparable ? previousTitle(stats.previous, stats.partial, year) : undefined;
  const nothing = stats.visits.now === 0 && stats.distance.now === 0;
  const shownPlaces = allPlaces ? stats.mostVisited : stats.mostVisited.slice(0, 5);
  return (
    <section aria-label="Statistics">
      <div className="pl-day">
        <IconButton
          label={year ? "Previous year" : "Previous month"}
          variant="outline"
          disabled={Number(value.slice(0, 4)) <= 1900}
          onClick={() => setPeriod(shiftPeriod(value, -1))}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </IconButton>
        <h2 aria-live="polite">{title}</h2>
        <IconButton
          label={year ? "Next year" : "Next month"}
          variant="outline"
          disabled={value >= today.slice(0, value.length)}
          onClick={() => setPeriod(shiftPeriod(value, 1))}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </IconButton>
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label="Period"
          value={year ? "year" : "month"}
          onValueChange={(next) => {
            if (next === "year") setPeriod(value.slice(0, 4));
            else if (next === "month")
              setPeriod(recent.startsWith(value) ? recent.slice(0, 7) : `${value.slice(0, 4)}-01`);
          }}
        >
          <ToggleGroupItem value="month">Month</ToggleGroupItem>
          <ToggleGroupItem value="year">Year</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {nothing ? (
        <EmptyState
          title={`Nothing recorded in ${title}`}
          body="Go to another month, or log a visit."
          primaryAction={
            <Button variant="outline" onClick={() => setPeriod(recent.slice(0, value.length))}>
              Go to {year ? recent.slice(0, 4) : months(new Date(`${recent}T12:00:00`))}
            </Button>
          }
        />
      ) : (
        <>
          <dl className="pl-tiles">
            <Tile
              label="Places visited"
              value={stats.placesVisited}
              show={(count) => String(count)}
              than={than}
            />
            <Tile label="Visits" value={stats.visits} show={(count) => String(count)} than={than} />
            <Tile label="Travelled" value={stats.distance} show={distance} than={than} />
          </dl>
          {than && (
            <p className="pl-bar-key">
              <span aria-hidden="true" /> {title}
              <span aria-hidden="true" /> {than}
            </p>
          )}
          <div className="pl-charts">
            {stats.mostVisited.length > 0 && (
              <section aria-label="Most visited">
                <h3>Most visited</h3>
                <Bars
                  than={than}
                  rows={shownPlaces.map(({ place, ...row }) => ({
                    ...row,
                    name: place?.data.name ?? "A deleted place",
                    icon: <CategoryIcon category={place?.data.category ?? "other"} size={16} />,
                    value: plural(row.now, "visit"),
                    earlier: String(row.before),
                    open: place && (() => select(place.url)),
                  }))}
                />
                {!allPlaces && stats.mostVisited.length > 5 && (
                  <Button variant="outline" size="sm" onClick={() => setAllPlaces(true)}>
                    Show all {stats.mostVisited.length}
                  </Button>
                )}
              </section>
            )}
            {stats.timeByCategory.length > 0 && (
              <section aria-label="Time by category">
                <h3>Time by category</h3>
                <Bars
                  than={than}
                  rows={stats.timeByCategory.map((row) => ({
                    ...row,
                    name: capital(row.key),
                    icon: <CategoryIcon category={row.key as PlaceData["category"]} size={16} />,
                    value: duration(row.now),
                    earlier: duration(row.before),
                  }))}
                />
              </section>
            )}
            {stats.distanceByMode.length > 0 && (
              <section aria-label="Distance by mode">
                <h3>Distance</h3>
                <Bars
                  than={than}
                  rows={stats.distanceByMode.map((row) => ({
                    ...row,
                    name: capital(row.key),
                    icon: <ModeIcon mode={row.key as "walking"} size={16} />,
                    value: distance(row.now),
                    earlier: distance(row.before),
                  }))}
                />
              </section>
            )}
          </div>
        </>
      )}
    </section>
  );
}
