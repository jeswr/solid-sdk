// AUTHORED-BY Claude Opus 5.6
"use client";
import type { TripsStore } from "@jeswr/solid-trips";
import { Button, ErrorState, IconButton, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useState } from "react";
import { formatDays } from "@/lib/dates";
import { tripFor } from "../lib/address";
import { useTrips } from "../state/trips-context";
import { ReadNotice } from "./read-notice";

type Found = Awaited<ReturnType<TripsStore["scan"]>>;
export type Scan = { status: "running" } | { status: "failed" } | { status: "done"; found: Found };

/** Bookings that other apps, such as Mail, left in the pod, grouped into trips to accept. */
export function ScanResults({
  scan,
  again,
  close,
}: {
  scan: Scan;
  again: () => void;
  close: () => void;
}) {
  const { trips, state } = useTrips();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  if (scan.status === "running")
    return <LoadingSkeleton preset="list" label="Looking for bookings in your pod" />;
  if (scan.status === "failed")
    return (
      <ErrorState error="unknown">
        <p>Trips couldn't read the list of bookings in your pod. Check your connection.</p>
        <Button onClick={again}>Try again</Button>
      </ErrorState>
    );
  const { found } = scan;
  const suggestions = found.suggestions.filter(
    (item) =>
      !dismissed.has(item.id) &&
      !item.reservations.some((id) => trips.some((entry) => entry.reservations.includes(id))),
  );
  return (
    <section className="tr-suggestions" aria-label="Bookings found in your pod">
      <div className="tr-day-head">
        <h2>Bookings found in your pod</h2>
        <IconButton variant="ghost" label="Close the bookings found" onClick={close}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      <ReadNotice notice={found.notice} scan />
      {!suggestions.length && (
        <p>
          {found.notice.skipped || found.notice.capped
            ? "Nothing new in what could be read."
            : found.sources
              ? "Nothing new. Every booking is on a trip already."
              : "There are no bookings from other apps yet. When Mail finds a confirmation, it will show here. You can also paste one."}
        </p>
      )}
      {suggestions.map((suggestion) => {
        const count = suggestion.reservations.length;
        const fits = tripFor(trips, suggestion);
        const items = found.reservations.filter((item) =>
          suggestion.reservations.includes(item.id),
        );
        return (
          <article key={suggestion.id}>
            <div>
              <h3 dir="auto">{suggestion.name}</h3>
              <p className="tr-muted">
                {formatDays(suggestion.startDate, suggestion.endDate)} · {count}{" "}
                {count === 1 ? "booking" : "bookings"}
              </p>
            </div>
            <div className="tr-actions">
              {fits && (
                <Button
                  onClick={() => {
                    state.link(fits.id, items);
                    toast.success(`Added to ${fits.name}`);
                  }}
                >
                  Add to {fits.name}
                </Button>
              )}
              <Button
                variant={fits ? "outline" : "default"}
                onClick={() => state.accept(suggestion, items)}
              >
                Make a new trip
              </Button>
              <Button
                variant="ghost"
                onClick={() => setDismissed((old) => new Set([...old, suggestion.id]))}
              >
                Dismiss
              </Button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
