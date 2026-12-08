// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it } from "vitest";
import type { CalendarEvent } from "../src/apps/calendar/lib/model";
import {
  editedInstant,
  eventZoneTime,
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
  it("shows and reads wall-clock time in the zone, both directions and across DST", () => {
    const winter = new Date("2027-01-04T14:00:00Z");
    const field = zoneFieldDate(winter, "America/New_York");
    expect([field.getHours(), field.getMinutes()]).toEqual([9, 0]);
    expect(zoneInstant(field, "America/New_York").toISOString()).toBe("2027-01-04T14:00:00.000Z");
    const summer = zoneInstant(new Date(2027, 6, 5, 9), "America/New_York");
    expect(summer.toISOString()).toBe("2027-07-05T13:00:00.000Z");
    const tokyo = zoneInstant(new Date(2027, 0, 4, 9), "Asia/Tokyo");
    expect(tokyo.toISOString()).toBe("2027-01-04T00:00:00.000Z");
    expect(zoneFieldDate(tokyo, "Asia/Tokyo").getHours()).toBe(9);
  });
  it("passes dates and zoneless values through, and refuses skipped times", () => {
    const date = new Date("2027-01-04T14:00:00Z");
    expect(zoneFieldDate(date, undefined)).toBe(date);
    expect(zoneInstant(date, undefined)).toBe(date);
    expect(zoneFieldDate("2027-01-04", "Asia/Tokyo")).toBe("2027-01-04");
    expect(zoneInstant(undefined, "Asia/Tokyo")).toBeUndefined();
    expect(() => zoneInstant(new Date(2027, 2, 14, 2, 30), "America/New_York")).toThrow(
      SKIPPED_TIME,
    );
  });
  it("keeps the stored instant of an untouched field in the browser's clock-change gap (N2)", () => {
    // 01:30 in New York on the night the browser's zone (Europe/London) skips 01:00 to 02:00.
    const stored = new Date("2027-03-28T05:30:00Z");
    const zone = "America/New_York";
    const field = zoneFieldDate(stored, zone);
    // The browser-local carrier cannot hold 01:30 that night: read back, it is an hour late.
    expect(zoneInstant(field, zone).toISOString()).toBe("2027-03-28T06:30:00.000Z");
    expect(editedInstant(field, zone, stored, zone)).toBe(stored);
    expect(editedInstant(new Date(+field), zone, stored, zone)).toBe(stored);
    // An edited field, a changed zone, or a value that was not an instant is read as typed.
    const edited = new Date(2027, 2, 28, 9, 0);
    expect(editedInstant(edited, zone, stored, zone).toISOString()).toBe(
      "2027-03-28T13:00:00.000Z",
    );
    expect(editedInstant(field, "Asia/Tokyo", stored, zone).toISOString()).toBe(
      "2027-03-27T17:30:00.000Z",
    );
    expect(editedInstant(field, zone, "2027-03-28", zone).toISOString()).toBe(
      "2027-03-28T06:30:00.000Z",
    );
    expect(editedInstant("2027-03-28", zone, stored, zone)).toBe("2027-03-28");
    expect(editedInstant(undefined, zone, stored, zone)).toBeUndefined();
  });
});
