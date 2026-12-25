// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { inviteHref, inviteNote } from "../src/apps/calendar/state/invite";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import { readNewEvent } from "../src/apps/events/lib/links";

const storage = "https://pod.example/";
const own = {};
const fields = (href: string | undefined) => {
  expect(href).toMatch(/^\/events\?new=1&/);
  return new URL(href as string, "https://suite.example").searchParams;
};
const start = new Date("2027-01-04T18:00Z");

describe("inviting people to an event", () => {
  it("fills in the form of Events, which reads the same details back", () => {
    const query = fields(
      inviteHref(
        {
          name: "Tea & cake",
          start,
          end: new Date("2027-01-04T20:00Z"),
          location: "The Blue Door",
          description: "Bring a chair.\nAnd a cup?",
        },
        own,
        storage,
      ),
    );
    expect(query.get("start")).toBe("2027-01-04T18:00:00.000Z");
    expect(readNewEvent(query)).toEqual({
      name: "Tea & cake",
      startDate: start,
      endDate: new Date("2027-01-04T20:00Z"),
      location: "The Blue Door",
      description: "Bring a chair.\nAnd a cup?",
    });
  });
  it("leaves out what the event doesn't say", () => {
    expect([...fields(inviteHref({ name: "Tea", start }, own, storage)).keys()]).toEqual([
      "new",
      "name",
      "start",
    ]);
  });
  it("asks for a morning hour on the first of whole days, on this device's clock", () => {
    const event = { name: "Fair", start: "2027-07-10", end: "2027-07-12" };
    const query = fields(inviteHref(event, own, storage));
    // British Summer Time.
    expect(query.get("start")).toBe("2027-07-10T08:00:00.000Z");
    expect(query.get("end")).toBe("2027-07-10T09:00:00.000Z");
  });
  it("shortens very long texts as they are written in an address, by whole characters", () => {
    const long = (text: string) => ({
      name: text.repeat(3000),
      start,
      location: text.repeat(3000),
      description: text.repeat(3000),
    });
    for (const text of ["a", "会", "👩‍👩‍👧"]) {
      const href = inviteHref(long(text), own, storage) as string;
      expect(href.length).toBeLessThan(5200);
      for (const field of ["name", "place", "description"])
        expect(fields(href).get(field)).toMatch(new RegExp(`^(?:${text}){5,}…$`));
    }
  });
  it("says what the new event doesn't take over", () => {
    expect(inviteNote({ name: "Tea", start })).toBeUndefined();
    expect(inviteNote({ name: "Tea", start, recurrence: { frequency: "WEEKLY" } })).toContain(
      "without the repeats",
    );
    const day = { name: "Fair", start: "2027-07-10" };
    for (const end of [undefined, "2027-07-11"])
      expect(inviteNote({ ...day, ...(end ? { end } : {}) })).toBe(
        "The new one is from 9:00 to 10:00 until you change it.",
      );
    expect(inviteNote({ ...day, recurrence: { frequency: "YEARLY" } })).toBe(
      "Only one date goes there, without the repeats. The new one is from 9:00 to 10:00 until you change it.",
    );
    expect(inviteNote({ ...day, end: "2027-07-13" })).toContain("Only the first day");
  });
  it("is not offered for what isn't theirs to give away, or is in Events already", () => {
    const event = { name: "Tea", start };
    const shared = { shared: {} } as Pick<CalendarInfo, "shared">;
    for (const calendar of [shared, { imported: true }, { hosted: true }] as const)
      expect(inviteHref(event, calendar, storage)).toBeUndefined();
    const hosted = { ...event, uid: `${storage}events/tea/index.ttl#it` };
    expect(inviteHref(hosted, own, storage)).toBeUndefined();
    const flight = { ...event, uid: `${storage}trips/reservations/one.ttl#it` };
    expect(inviteHref(flight, own, storage)).toBeDefined();
  });
});
