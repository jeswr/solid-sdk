// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it } from "vitest";
import type { CalendarEvent } from "../src/apps/calendar/lib/model";
import {
  eventZoneTime,
  localZone,
  zoneChoices,
  zoneLabel,
} from "../src/apps/calendar/state/time-zone";

const timed = (zone: string | undefined, start: string, end?: string): CalendarEvent => ({
  name: "Call",
  start: new Date(start),
  end: end ? new Date(end) : undefined,
  timeZone: zone,
});

describe("zone choices", () => {
  const original = Intl.supportedValuesOf;
  afterEach(() => {
    Intl.supportedValuesOf = original;
  });
  it("adds the local and current zones to the runtime list, sorted and unique", () => {
    expect(localZone()).toBe("Europe/London");
    expect(zoneChoices(undefined, ["Asia/Tokyo", "Europe/London"])).toEqual([
      "Asia/Tokyo",
      "Europe/London",
    ]);
    expect(zoneChoices("America/New_York", [])).toEqual(["America/New_York", "Europe/London"]);
    expect(zoneChoices(undefined).length).toBeGreaterThan(100);
  });
  it("falls back to the local zone when the runtime cannot list zones", () => {
    (Intl as { supportedValuesOf?: unknown }).supportedValuesOf = undefined;
    expect(zoneChoices(undefined)).toEqual(["Europe/London"]);
  });
  it("labels zones by city", () => {
    expect(zoneLabel("UTC")).toBe("UTC");
    expect(zoneLabel("America/New_York")).toBe("New York (America)");
    expect(zoneLabel("America/Argentina/Buenos_Aires")).toBe("Buenos Aires (America / Argentina)");
  });
});

describe("event zone time", () => {
  it("shows the event's own clock when it differs from the viewer's", () => {
    expect(
      eventZoneTime(
        timed("America/New_York", "2026-11-01T14:00:00Z", "2026-11-01T15:00:00Z"),
        "Europe/London",
      ),
    ).toBe("Sun 1 Nov, 09:00–10:00 New York time (5 hours behind)");
    expect(
      eventZoneTime(
        timed("Asia/Tokyo", "2026-11-01T14:00:00Z", "2026-11-01T16:00:00Z"),
        "Europe/London",
      ),
    ).toBe("Sun 1 Nov, 23:00–Mon 2 Nov, 01:00 Tokyo time (9 hours ahead)");
    expect(eventZoneTime(timed("Europe/Paris", "2026-11-01T14:00:00Z"), "Europe/London")).toBe(
      "Sun 1 Nov, 15:00 Paris time (1 hour ahead)",
    );
    expect(eventZoneTime(timed("Asia/Kathmandu", "2026-11-01T14:00:00Z"), "Europe/London")).toBe(
      "Sun 1 Nov, 19:45 Kathmandu time (5 hours 45 min ahead)",
    );
    expect(eventZoneTime(timed("Asia/Kathmandu", "2026-11-01T14:00:00Z"), "Asia/Kolkata")).toBe(
      "Sun 1 Nov, 19:45 Kathmandu time (15 min ahead)",
    );
  });
  it("stays quiet for all-day, zoneless, same-offset and unsupported events", () => {
    expect(
      eventZoneTime({ name: "Day", start: "2026-11-01", timeZone: "Asia/Tokyo" }, "Europe/London"),
    ).toBeUndefined();
    expect(
      eventZoneTime(timed(undefined, "2026-11-01T14:00:00Z"), "Europe/London"),
    ).toBeUndefined();
    expect(
      eventZoneTime(timed("Europe/Lisbon", "2026-11-01T14:00:00Z"), "Europe/London"),
    ).toBeUndefined();
    expect(
      eventZoneTime(timed("Mars/Base", "2026-11-01T14:00:00Z"), "Europe/London"),
    ).toBeUndefined();
    expect(
      eventZoneTime(timed("Asia/Tokyo", "1990-11-01T14:00:00Z"), "Europe/London"),
    ).toBeUndefined();
  });
});
