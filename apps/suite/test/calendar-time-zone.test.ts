// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import "./helpers/british-dates";
import { afterEach, describe, expect, it } from "vitest";
import type { CalendarEvent } from "../src/apps/calendar/lib/model";
import {
  editedInstant,
  eventZoneTime,
  fieldDay,
  fieldMidnight,
  localZone,
  SKIPPED_TIME,
  zoneChoices,
  zoneFieldDate,
  zoneInstant,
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

describe("editor fields in the event's zone", () => {
  const wall = (text: string) => new Date(`${text}Z`);
  it("shows and reads wall-clock time in the zone, both directions and across DST", () => {
    const winter = new Date("2027-01-04T14:00:00Z");
    const field = zoneFieldDate(winter, "America/New_York");
    expect(field.toISOString()).toBe("2027-01-04T09:00:00.000Z");
    expect(zoneInstant(field, "America/New_York").toISOString()).toBe("2027-01-04T14:00:00.000Z");
    const summer = zoneInstant(wall("2027-07-05T09:00:00"), "America/New_York");
    expect(summer.toISOString()).toBe("2027-07-05T13:00:00.000Z");
    const tokyo = zoneInstant(wall("2027-01-04T09:00:00"), "Asia/Tokyo");
    expect(tokyo.toISOString()).toBe("2027-01-04T00:00:00.000Z");
    expect(zoneFieldDate(tokyo, "Asia/Tokyo").toISOString()).toBe("2027-01-04T09:00:00.000Z");
  });
  it("uses the viewer's zone for an event without one, passes dates through, and refuses skipped times", () => {
    // The tests run in Europe/London: an hour ahead of UTC in July.
    const date = new Date("2027-07-05T14:00:00Z");
    expect(zoneFieldDate(date, undefined).toISOString()).toBe("2027-07-05T15:00:00.000Z");
    expect(zoneInstant(wall("2027-07-05T15:00:00"), undefined).toISOString()).toBe(
      "2027-07-05T14:00:00.000Z",
    );
    expect(zoneFieldDate("2027-01-04", "Asia/Tokyo")).toBe("2027-01-04");
    expect(zoneFieldDate(undefined, "Asia/Tokyo")).toBeUndefined();
    expect(zoneInstant("2027-01-04", "Asia/Tokyo")).toBe("2027-01-04");
    expect(zoneInstant(undefined, "Asia/Tokyo")).toBeUndefined();
    expect(() => zoneInstant(wall("2027-03-14T02:30:00"), "America/New_York")).toThrow(
      SKIPPED_TIME,
    );
    // The viewer's own skipped hour is refused too, where it used to move by an hour.
    expect(() => zoneInstant(wall("2027-03-28T01:30:00"), undefined)).toThrow(SKIPPED_TIME);
  });
  it("gives the day a field shows and the wall midnight of a day", () => {
    expect(fieldDay("2027-01-04")).toBe("2027-01-04");
    // 23:30 on the wall in July: a browser-local reading in London would be the next day.
    expect(fieldDay(wall("2027-07-05T23:30:00"))).toBe("2027-07-05");
    expect(fieldMidnight("2027-07-05").toISOString()).toBe("2027-07-05T00:00:00.000Z");
    expect(zoneInstant(fieldMidnight("2027-07-05"), "Asia/Tokyo").toISOString()).toBe(
      "2027-07-04T15:00:00.000Z",
    );
  });
  it("holds a time inside the browser's own clock-change gap exactly (N2)", () => {
    // 01:30 in New York on the night the browser's zone (Europe/London) skips 01:00 to 02:00.
    const stored = new Date("2027-03-28T05:30:00Z");
    const zone = "America/New_York";
    const field = zoneFieldDate(stored, zone);
    expect(field.toISOString()).toBe("2027-03-28T01:30:00.000Z");
    // A browser-local carrier could not hold 01:30 that night and read back an hour late.
    expect(new Date(2027, 2, 28, 1, 30).getHours()).toBe(2);
    expect(zoneInstant(field, zone).toISOString()).toBe("2027-03-28T05:30:00.000Z");
    // The user can also type a time in that hour as a real change.
    expect(editedInstant(wall("2027-03-28T01:45:00"), zone, stored, zone).toISOString()).toBe(
      "2027-03-28T05:45:00.000Z",
    );
  });
  it("keeps the stored instant of an untouched field, and reads a changed one as typed", () => {
    // The second 01:30 in New York on the night its clocks go back: the wall time alone is
    // ambiguous and reads as the first.
    const stored = new Date("2027-11-07T06:30:00Z");
    const zone = "America/New_York";
    const field = zoneFieldDate(stored, zone);
    expect(zoneInstant(field, zone).toISOString()).toBe("2027-11-07T05:30:00.000Z");
    expect(editedInstant(field, zone, stored, zone)).toBe(stored);
    expect(editedInstant(new Date(+field), zone, stored, zone)).toBe(stored);
    // An edited field, a changed zone, or a value that was not an instant is read as typed.
    expect(editedInstant(wall("2027-11-07T09:00:00"), zone, stored, zone).toISOString()).toBe(
      "2027-11-07T14:00:00.000Z",
    );
    expect(editedInstant(field, "Asia/Tokyo", stored, zone).toISOString()).toBe(
      "2027-11-06T16:30:00.000Z",
    );
    expect(editedInstant(field, zone, "2027-11-07", zone).toISOString()).toBe(
      "2027-11-07T05:30:00.000Z",
    );
    expect(editedInstant("2027-11-07", zone, stored, zone)).toBe("2027-11-07");
    expect(editedInstant(undefined, zone, stored, zone)).toBeUndefined();
  });
});
