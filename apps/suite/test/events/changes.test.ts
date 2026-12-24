// AUTHORED-BY Claude Opus 5.6
import { type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { expect, it } from "vitest";
import { changedText, changesBetween } from "../../src/apps/events/lib/changes";
import { DateFieldError, inviteesFrom, readDates } from "../../src/apps/events/lib/forms";
import { guestListText } from "../../src/apps/events/lib/guest-list";
import { eventFolder } from "../../src/apps/events/lib/invitations";
import { changeEmail, guestsEmail, mapHref } from "../../src/apps/events/lib/links";
import { peopleIn } from "../../src/apps/events/lib/overview";

const before = { startDate: new Date("2099-02-01T18:00:00Z"), location: "The hall" };
const event = {
  ...before,
  name: "Supper",
  url: "https://host.example/events/e/index.ttl",
} as Invitation;

it("finds what a guest would plan around differently, with what it was", () => {
  expect(changesBetween(before, { ...before })).toEqual([]);
  const now = {
    startDate: before.startDate,
    endDate: new Date("2099-02-01T20:00:00Z"),
    location: "The hall",
    address: "Harbour steps",
    onlineUrl: "https://meet.example/a",
  };
  const changes = changesBetween(before, now);
  expect(changes.map(({ what }) => what)).toEqual(["time", "place", "online link"]);
  expect(changes[1]?.was).toBe("The hall");
  expect(changes[2]?.was).toBe("");
  expect(changedText(changes)).toBe("the time, place and online link");
  // The host of an address is enough to tell one meeting link from another.
  expect(changesBetween(now, { ...now, onlineUrl: undefined })[0]?.was).toBe("meet.example");
});
it("drafts an email with what is new and what it was, to each guest without the others", () => {
  const later = { ...event, startDate: new Date("2099-02-02T18:00:00Z"), onlineUrl: "https://a.b" };
  const draft = changeEmail(later, before, "https://suite.example/x", ["a@b.c", "d@e.f"]);
  expect(draft).toMatch(/^mailto:\?bcc=a%40b\.c%2Cd%40e\.f&/);
  const said = decodeURIComponent(draft);
  expect(said).toContain("(It was: ");
  expect(said).toContain("Where: The hall\n\nOnline: https://a.b");
  const moved = decodeURIComponent(changeEmail({ ...event, location: "Barn" }, before, "x"));
  expect(moved).toContain("Where: Barn\n(It was: The hall)");
  expect(moved.match(/It was/g)).toHaveLength(1);
  const { location: _, ...nowhere } = event;
  expect(decodeURIComponent(changeEmail(nowhere as Invitation, before, "x"))).not.toContain(
    "Where",
  );
  expect(decodeURIComponent(changeEmail(event, { startDate: event.startDate }, "x"))).not.toContain(
    "It was",
  );
  expect(decodeURIComponent(guestsEmail(event, "https://suite.example/x"))).toContain(
    "https://suite.example/x",
  );
  expect(mapHref("The hall & bar")).toBe(
    "https://www.openstreetmap.org/search?query=The+hall+%26+bar",
  );
});
it("writes who is coming as text, one line for each person", () => {
  const reply = (displayName: string, patch = {}) =>
    ({ displayName, additionalGuests: 0, response: RSVP_RESPONSE.yes, ...patch }) as never;
  const going = [reply("Cleo", { additionalGuests: 2, comment: "No nuts,\nplease" }), reply(" ")];
  const groups = [
    { response: RSVP_RESPONSE.yes, label: "Going", verified: going, unverified: [] },
    { response: RSVP_RESPONSE.no, label: "Can't go", verified: [], unverified: [reply("Tavi")] },
    { response: RSVP_RESPONSE.maybe, label: "Maybe", verified: [], unverified: [] },
  ];
  const waiting = [{ displayName: "Maya" }, { webId: "https://sam.example/me" }];
  const text = guestListText(event, { groups, waiting } as never, true);
  expect(text.split("\n\n").slice(1)).toEqual([
    "Going (4, including 2 extra guests)\n- Cleo +2: No nuts, please\n- Guest",
    "Can't go (1)\n- Tavi",
    expect.stringMatching(/^No answer yet \(2\)\n- Maya\n- .*sam\.example/),
  ]);
  const none = guestListText(event, { groups: [] } as never, false);
  expect(none).toContain("Nobody has replied yet.");
  expect(none).toContain("isn't complete");
  // Only somebody who is coming brings others.
  expect(peopleIn(RSVP_RESPONSE.maybe, [going[0] as never])).toEqual({ people: 1, extra: 0 });
});
it("says which date is wrong", () => {
  const at = (day: string, time = "18:00") => ({ day, time });
  const none = { day: "", time: "" };
  const wrong = (fields: Parameters<typeof readDates>[0]) => {
    try {
      readDates(fields, {});
    } catch (error) {
      return error instanceof DateFieldError ? [error.field, error.message] : error;
    }
  };
  const start = at("2099-02-01");
  expect(wrong({ start: none, end: none, deadline: none })?.[0 as never]).toBe("start");
  expect(wrong({ start, end: at("2099-02-01", ""), deadline: none })).toEqual([
    "end",
    "Add a time to the end.",
  ]);
  expect(wrong({ start, end: at("2099-01-31"), deadline: none })).toEqual([
    "end",
    "The end must be after the start.",
  ]);
  expect(wrong({ start, end: none, deadline: at("2099-02-03") })).toEqual([
    "deadline",
    "Replies must be due before the event starts.",
  ]);
  expect(readDates({ start, end: none, deadline: none }, {})).toEqual({
    start: new Date("2099-02-01T18:00"),
    end: undefined,
    deadline: undefined,
  });
});
it("counts only new people towards the most that can be invited in one go", () => {
  const people = Array.from({ length: 51 }, (_, index) => ({
    webId: `https://g${index}.example/`,
  }));
  expect(() => inviteesFrom(people)).toThrow("50 people");
  expect(inviteesFrom(people, new Date(), new Set(["https://g0.example/"]))).toHaveLength(51);
});
it("knows the folder of an event only where events are kept", () => {
  expect(eventFolder(event.url)).toBe("https://host.example/events/e/");
  expect(eventFolder("https://host.example/papers/supper.ttl")).toBeUndefined();
});
