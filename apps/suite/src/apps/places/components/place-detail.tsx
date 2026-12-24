// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  entities,
  localDay,
  mapLinks,
  type PlaceData,
  type PlacePatch,
  type PlacesSnapshot,
  type RecordValue,
  type VisitData,
} from "@jeswr/solid-places";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { ArrowUpRight, CalendarPlus, Navigation, Pencil, Star, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { capital, duration, plural, shortDate, time } from "../lib/format";
import { directions } from "../lib/position";
import { splitTags } from "../lib/tags";
import { CategoryIcon, placeMarker } from "./common";
import { PlaceForm } from "./place-form";
import { PlaceMap } from "./place-map";

const FIRST_VISITS = 8;
export function PlaceDetail({
  webId,
  place,
  snapshot,
  offline,
  editing,
  edit,
  save,
  logVisit,
  editVisit,
  removeVisit,
  remove,
  showDay,
  showTag,
}: {
  webId: string;
  place: RecordValue<PlaceData>;
  snapshot: PlacesSnapshot;
  offline: boolean;
  /** Set while the form is open; `place` is then the version it was opened with. */
  editing?:
    | {
        save: (patch: PlacePatch) => Promise<void>;
        cancel: () => void;
        onUnsaved: (unsaved: boolean) => void;
        question: ReactNode;
      }
    | undefined;
  edit: () => void;
  save: (patch: PlacePatch) => void;
  logVisit: () => void;
  editVisit: (visit: RecordValue<VisitData>) => void;
  removeVisit: (visit: RecordValue<VisitData>) => void;
  remove: () => void;
  showDay: (day: string) => void;
  showTag: (tag: string) => void;
}) {
  const open = !!editing;
  const wasEditing = useRef(false);
  const section = useRef<HTMLElement>(null);
  // The button and the form replace each other: hand the keyboard over.
  useEffect(() => {
    if (open === wasEditing.current) return;
    wasEditing.current = open;
    section.current?.querySelector<HTMLElement>(open ? "input" : "[data-edit]")?.focus();
  }, [open]);
  const [all, setAll] = useState(false);
  const marker = useMemo(() => [placeMarker(place)], [place]);
  const subject = entities.Place.subject(place.url);
  const visits = useMemo(
    () =>
      snapshot.visits
        .filter(({ data }) => data.place === subject)
        .sort((a, b) => +b.data.startTime - +a.data.startTime),
    [snapshot.visits, subject],
  );
  const { data } = place;
  if (editing)
    return (
      <section ref={section} className="pl-detail" aria-label="Edit place">
        <h2>Edit place</h2>
        <PlaceForm
          webId={webId}
          snapshot={snapshot}
          place={data}
          offline={offline}
          submitLabel="Save changes"
          cancel={editing.cancel}
          onUnsaved={editing.onUnsaved}
          submit={(next) =>
            editing.save(
              Object.fromEntries(
                Object.entries(next).filter(
                  ([key, value]) => data[key as keyof PlaceData] !== value,
                ),
              ) as PlacePatch,
            )
          }
        />
        {editing.question}
      </section>
    );
  const total = visits.reduce(
    (sum, { data: visit }) => sum + (+visit.endTime - +visit.startTime),
    0,
  );
  const last = visits[0]?.data.startTime;
  return (
    <section ref={section} className="pl-detail" aria-label="Place details">
      <header>
        <span className="pl-row-icon">
          <CategoryIcon category={data.category} />
        </span>
        <div>
          <h2>{data.name}</h2>
          <p className="pl-muted">{data.address ?? capital(data.category)}</p>
        </div>
      </header>
      <div className="pl-actions">
        <Button variant="outline" size="sm" disabled={offline} onClick={logVisit}>
          <CalendarPlus size={16} aria-hidden="true" />
          New visit
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Navigation size={16} aria-hidden="true" />
              Directions
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="pl-directions">
            <DropdownMenuLabel>The one you choose is told this position.</DropdownMenuLabel>
            {directions(data).map(({ name, href }) => (
              <DropdownMenuItem key={name} asChild>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {name}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="pl-actions">
          <IconButton
            label={data.saved ? "Remove from saved places" : "Add to saved places"}
            size="icon-sm"
            variant="outline"
            disabled={offline}
            aria-pressed={data.saved}
            onClick={() => save({ saved: !data.saved })}
          >
            <Star size={16} aria-hidden="true" fill={data.saved ? "currentColor" : "none"} />
          </IconButton>
          <IconButton
            label="Edit place"
            data-edit=""
            size="icon-sm"
            variant="outline"
            disabled={offline}
            onClick={edit}
          >
            <Pencil size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Delete place"
            size="icon-sm"
            variant="outline"
            disabled={offline}
            onClick={remove}
          >
            <Trash2 size={16} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {data.notes && (
        <p className="pl-notes">
          {splitTags(data.notes).map(({ text, tag }, index) =>
            tag ? (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text have no other identity
                key={index}
                data-slot="plain"
                type="button"
                className="pl-tag"
                aria-label={`Show places tagged ${text}`}
                onClick={() => showTag(tag)}
              >
                {text}
              </button>
            ) : (
              text
            ),
          )}
        </p>
      )}
      <PlaceMap webId={webId} label={`Map of ${data.name}`} markers={marker} embedded />
      <a
        className="pl-link"
        href={mapLinks(data.latitude, data.longitude).open}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open in OpenStreetMap <ArrowUpRight size={14} aria-hidden="true" />
      </a>
      <h3>{visits.length ? plural(visits.length, "visit") : "No visits yet"}</h3>
      {last && (
        <p className="pl-muted">
          Last on {shortDate(last)}
          {total > 0 && ` · ${duration(total)} in all`}
        </p>
      )}
      <ol className="pl-visits">
        {(all ? visits : visits.slice(0, FIRST_VISITS)).map((visit) => {
          const { startTime, endTime, notes } = visit.data;
          const lasted = +endTime - +startTime;
          return (
            <li key={visit.url}>
              <div>
                <button
                  data-slot="plain"
                  type="button"
                  aria-label={`${shortDate(startTime)}, show this day`}
                  onClick={() => showDay(localDay(startTime))}
                >
                  {shortDate(startTime)}
                </button>
                <p className="pl-muted">
                  {lasted > 0
                    ? `${time(startTime)} to ${time(endTime)} · ${duration(lasted)}`
                    : `Arrived ${time(startTime)}`}
                </p>
                {notes && <p>{notes}</p>}
              </div>
              <IconButton
                label={`Edit visit on ${shortDate(startTime)}`}
                size="icon-sm"
                variant="ghost"
                disabled={offline}
                onClick={() => editVisit(visit)}
              >
                <Pencil size={14} aria-hidden="true" />
              </IconButton>
              <IconButton
                label={`Delete visit on ${shortDate(startTime)}`}
                size="icon-sm"
                variant="ghost"
                disabled={offline}
                onClick={() => removeVisit(visit)}
              >
                <Trash2 size={14} aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ol>
      {!all && visits.length > FIRST_VISITS && (
        <Button variant="outline" size="sm" onClick={() => setAll(true)}>
          Show all {visits.length} visits
        </Button>
      )}
    </section>
  );
}
