// AUTHORED-BY Claude Opus 5.6
"use client";
/** Every place of a trip on one map. Nothing is looked up until the person says so. */
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { useMemo, useRef, useState } from "react";
import { PlaceMap } from "@/apps/places/components/place-map";
import { lookup } from "@/apps/places/lib/lookup";
import type { Position } from "@/apps/places/lib/map";
import "@/apps/places/components/places.css";
import { mapStops } from "../lib/map-stops";
import { shortDay } from "../lib/when";
import { kindIcons } from "./booking-card";

const places = (count: number) => (count === 1 ? "1 place" : `${count} places`);

export default function TripMap({
  trip,
  bookings,
  webId,
  close,
}: {
  trip: Trip;
  bookings: readonly Reservation[];
  webId: string;
  close: () => void;
}) {
  const { stops, legs, placeless } = useMemo(() => mapStops(bookings), [bookings]);
  /** Where each was found; null when the search knows no such place. */
  const [found, setFound] = useState<ReadonlyMap<string, Position | null>>(new Map());
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string>();
  const open = useRef(true);
  const markers = stops.flatMap(({ query, name, booking }) => {
    const at = found.get(query);
    const Icon = kindIcons[booking.kind];
    return at ? [{ id: query, name, ...at, icon: <Icon size={16} /> }] : [];
  });
  const lines = legs.flatMap(({ id, from, to }) => {
    const [a, b] = [found.get(from), found.get(to)];
    return a && b ? [{ id, from: a, to: b }] : [];
  });
  async function find() {
    setFinding(true);
    setError("");
    try {
      for (const { query } of stops) {
        if (found.has(query)) continue;
        const [first] = await lookup.search(query);
        // Closing the map stops the rest.
        if (!open.current) return;
        const at = first && { latitude: first.latitude, longitude: first.longitude };
        setFound((before) => new Map(before).set(query, at ?? null));
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setFinding(false);
    }
  }
  const left = stops.filter(({ query }) => !found.has(query)).length;
  return (
    <Dialog
      open
      onOpenChange={() => {
        open.current = false;
        close();
      }}
    >
      <DialogContent className="tr-dialog tr-map">
        <DialogTitle>Map of {trip.name}</DialogTitle>
        <DialogDescription>
          {stops.length
            ? left && !finding
              ? `To find ${places(left)}, their names and addresses are sent to OpenStreetMap. Nothing else about your trip is.`
              : `${places(markers.length)} on the map`
            : "Add an address to a booking, or where a journey starts and ends, to see it here."}
        </DialogDescription>
        {error && (
          <p role="alert" className="tr-error">
            {error}
          </p>
        )}
        {stops.length > 0 && left > 0 && (
          <Button onClick={() => void find()} disabled={finding}>
            {finding
              ? `Finding ${stops.length - left + 1} of ${stops.length}`
              : found.size
                ? "Try again"
                : `Find ${places(left)}`}
          </Button>
        )}
        {markers.length > 0 && (
          <PlaceMap
            webId={webId}
            label={`Map of ${trip.name}`}
            markers={markers}
            lines={lines}
            selected={selected}
            onSelect={setSelected}
            embedded
          />
        )}
        {stops.length > 0 && (
          <ol className="tr-stops">
            {stops.map(({ query, name, booking }) => {
              const Icon = kindIcons[booking.kind];
              const at = found.get(query);
              const about = [
                booking.start && shortDay(booking.start),
                name !== query && !query.startsWith(name) && query,
                at === null && "Not found on the map",
              ].filter(Boolean);
              const content = (
                <>
                  <Icon size={18} aria-hidden="true" />
                  <span>
                    <strong>{name}</strong>
                    <small>{about.join(" · ")}</small>
                  </span>
                </>
              );
              return (
                <li key={query}>
                  {at ? (
                    <button
                      data-slot="plain"
                      type="button"
                      aria-pressed={selected === query}
                      onClick={() => setSelected(query)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div>{content}</div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {stops.length > 0 && placeless.length > 0 && (
          <p className="tr-hint">
            {placeless.length === 1 ? "1 booking has" : `${placeless.length} bookings have`} no
            address, so {placeless.length === 1 ? "it isn't" : "they aren't"} here.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
