// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  dayBounds,
  historyDays,
  type JourneyData,
  localDay,
  type PlacesSnapshot,
  type RecordValue,
  timelineForDay,
  type VisitData,
} from "@jeswr/solid-places";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { type CSSProperties, useMemo } from "react";
import {
  addDays,
  capital,
  dayTitle,
  distance,
  doubt,
  duration,
  journeyTitle,
  plural,
  time,
} from "../lib/format";
import { CategoryIcon, DayPicker, ModeIcon, placeMarker, useSubjects } from "./common";
import { type MapLine, PlaceMap } from "./place-map";

function RowMenu({
  name,
  edit,
  remove,
  offline,
}: {
  name: string;
  edit?: () => void;
  remove: () => void;
  offline: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton variant="ghost" label={`Options for ${name}`}>
          <MoreHorizontal size={16} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {edit && (
          <DropdownMenuItem disabled={offline} onSelect={edit}>
            <Pencil size={16} aria-hidden="true" />
            Edit visit
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={offline} onSelect={remove}>
          <Trash2 size={16} aria-hidden="true" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function TimelineView({
  webId,
  snapshot,
  day: chosen,
  setDay,
  selected,
  select,
  offline,
  editVisit,
  removeVisit,
  removeJourney,
  showImport,
}: {
  webId: string;
  snapshot: PlacesSnapshot;
  /** The most recent day with history when absent. */
  day: string | undefined;
  setDay: (day: string) => void;
  selected: string | undefined;
  select: (url: string) => void;
  offline: boolean;
  editVisit: (visit: RecordValue<VisitData>) => void;
  removeVisit: (visit: RecordValue<VisitData>, name: string) => void;
  removeJourney: (journey: RecordValue<JourneyData>, name: string) => void;
  showImport: () => void;
}) {
  const today = localDay(new Date());
  const days = useMemo(() => historyDays(snapshot), [snapshot]);
  const day = chosen ?? days.at(-1) ?? today;
  const rows = useMemo(() => timelineForDay(snapshot, day), [snapshot, day]);
  const bounds = dayBounds(day);
  const places = useSubjects(snapshot);
  const { markers, lines } = useMemo(() => {
    const seen = new Map<string, ReturnType<typeof placeMarker>>();
    const between: MapLine[] = [];
    for (const row of rows) {
      if (row.kind === "journey") {
        between.push({
          id: row.url,
          from: { latitude: row.data.startLatitude, longitude: row.data.startLongitude },
          to: { latitude: row.data.endLatitude, longitude: row.data.endLongitude },
        });
        continue;
      }
      const place = places.get(row.data.place);
      if (place) seen.set(place.url, placeMarker(place));
    }
    return { markers: [...seen.values()], lines: between };
  }, [rows, places]);
  const before = days.findLast((item) => item < day);
  const after = days.find((item) => item > day);
  const travelled = rows.reduce(
    (sum, row) => sum + (row.kind === "journey" ? row.data.distance : 0),
    0,
  );
  const visits = rows.filter(({ kind }) => kind === "visit").length;
  return (
    <section aria-label="Timeline by day">
      <div className="pl-day">
        <IconButton label="Previous day" variant="outline" onClick={() => setDay(addDays(day, -1))}>
          <ChevronLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
        </IconButton>
        <DayPicker label="Day" day={day} change={setDay} marked={days} />
        <IconButton
          label="Next day"
          variant="outline"
          disabled={day >= today}
          onClick={() => setDay(addDays(day, 1))}
        >
          <ChevronRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
        </IconButton>
        {/* Heard on every change of day, so it says which day it is about. */}
        <p role="status" className="pl-muted">
          <span className="sr-only">{dayTitle(day)}: </span>
          {rows.length > 0 ? (
            [
              ...(visits ? [plural(visits, "visit")] : []),
              ...(travelled > 0 ? [`${distance(travelled)} travelled`] : []),
            ].join(" · ")
          ) : (
            <span className="sr-only">nothing recorded</span>
          )}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          headingLevel={2}
          title={`Nothing recorded ${day === today ? "today" : `on ${dayTitle(day)}`}`.replace(
            "on Yesterday",
            "yesterday",
          )}
          body={
            days.length
              ? "Add a visit, or go to a day with history."
              : "Add a visit, or import your history from Google Maps."
          }
          primaryAction={
            before ? (
              <Button variant="outline" onClick={() => setDay(before)}>
                <ChevronLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
                {dayTitle(before)}
              </Button>
            ) : (
              !days.length && (
                <Button variant="outline" onClick={showImport}>
                  Import history
                </Button>
              )
            )
          }
          secondaryAction={
            after && (
              <Button variant="outline" onClick={() => setDay(after)}>
                {dayTitle(after)}
                <ChevronRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
              </Button>
            )
          }
        />
      ) : (
        <div className="pl-day-view">
          <ol
            className="pl-timeline"
            aria-label="Visits and journeys"
            // "12:30 AM" needs more room than "00:30".
            style={
              { "--pl-time": time(bounds.start).length > 5 ? "62px" : "44px" } as CSSProperties
            }
          >
            {rows.map((row) => {
              const start = new Date(Math.max(+row.data.startTime, +bounds.start));
              const end = new Date(Math.min(+row.data.endTime, +bounds.end));
              const whole = +row.data.endTime - +row.data.startTime;
              const part = +end - +start;
              const lasted =
                part < whole ? `${duration(part)} of ${duration(whole)}` : duration(whole);
              if (row.kind === "journey") {
                const title = journeyTitle(row.data);
                return (
                  <li key={row.url} className="pl-event pl-event-journey">
                    <span className="pl-event-time">
                      <time dateTime={start.toISOString()}>{time(start)}</time>
                    </span>
                    <span className="pl-event-icon">
                      <ModeIcon mode={row.data.activityType} size={16} />
                    </span>
                    <div className="pl-event-content">
                      <p>
                        {title} <span className="pl-muted">in {lasted}</span>
                      </p>
                    </div>
                    <RowMenu
                      name={`${capital(row.data.activityType)} at ${time(start)}`}
                      offline={offline}
                      remove={() => removeJourney(row, title)}
                    />
                  </li>
                );
              }
              const place = places.get(row.data.place);
              const name = place?.data.name ?? "A place that is no longer here";
              const uncertain = doubt(row.data);
              return (
                <li
                  key={row.url}
                  className="pl-event"
                  data-selected={(place && place.url === selected) || undefined}
                >
                  <span className="pl-event-time">
                    <time dateTime={start.toISOString()}>{time(start)}</time>
                    {whole > 0 && (
                      <>
                        <span className="sr-only">to</span>
                        <time dateTime={end.toISOString()}>{time(end)}</time>
                      </>
                    )}
                  </span>
                  <span className="pl-event-icon">
                    <CategoryIcon category={place?.data.category ?? "other"} />
                  </span>
                  <div className="pl-event-content">
                    <h2>
                      {place ? (
                        <button data-slot="plain" type="button" onClick={() => select(place.url)}>
                          {name}
                        </button>
                      ) : (
                        name
                      )}
                    </h2>
                    <p className="pl-muted">
                      {whole > 0 ? lasted : "Arrived"}
                      {place?.data.address && ` · ${place.data.address}`}
                    </p>
                    {row.data.notes && <p className="pl-event-notes">{row.data.notes}</p>}
                    {uncertain && <p className="pl-muted">{uncertain}</p>}
                    {whole === 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={offline}
                        onClick={() => editVisit(row)}
                      >
                        Add leaving time
                      </Button>
                    )}
                  </div>
                  <RowMenu
                    name={`${name} at ${time(start)}`}
                    offline={offline}
                    edit={() => editVisit(row)}
                    remove={() => removeVisit(row, name)}
                  />
                </li>
              );
            })}
          </ol>
          {(markers.length > 0 || lines.length > 0) && (
            <PlaceMap
              webId={webId}
              label={`Map of ${dayTitle(day)}`}
              markers={markers}
              lines={lines}
              selected={selected}
              onSelect={select}
              embedded
            />
          )}
        </div>
      )}
    </section>
  );
}
