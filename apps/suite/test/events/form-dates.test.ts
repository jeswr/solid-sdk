// AUTHORED-BY Claude Opus 5.6
import { type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { expect, it } from "vitest";
import { DateFieldError, inviteesFrom, readDates } from "../../src/apps/events/lib/forms";
import { guestListText } from "../../src/apps/events/lib/guest-list-text";
import { mapHref } from "../../src/apps/events/lib/links";
import { peopleIn } from "../../src/apps/events/lib/overview";

const event = {
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  url: "https://host.example/events/e/index.ttl",
} as Invitation;

it("opens an address on a map", () => {
  expect(mapHref("The hall & bar")).toBe(
    "https://www.openstreetmap.org/search?query=The+hall+%26+bar",
  );
});
it("writes who is coming as text, one line for each person", () => {
  const reply = (displayName?: string, patch = {}) =>
    ({ displayName, additionalGuests: 0, response: RSVP_RESPONSE.yes, ...patch }) as never;
  const going = [reply("Cleo", { additionalGuests: 2, comment: "No nuts,\nplease" }), reply(" ")];
  const groups = [
    { response: RSVP_RESPONSE.yes, label: "Going", verified: going, unverified: [] },
    {
      response: RSVP_RESPONSE.no,
      label: "Can't go",
      verified: [],
      unverified: [reply("Tavi"), reply()],
    },
    { response: RSVP_RESPONSE.maybe, label: "Maybe", verified: [], unverified: [] },
  ];
  const waiting = [{ displayName: "Maya" }, { webId: "https://sam.example/me" }];
  const text = guestListText(event, { groups, waiting } as never, true);
  expect(text.split("\n\n").slice(1)).toEqual([
    "Going (4, including 2 extra guests)\n- Cleo +2: No nuts, please\n- Guest",
    "Can't go (2)\n- Tavi\n- Guest",
    expect.stringMatching(/^No answer yet \(2\)\n- Maya\n- .*sam\.example/),
  ]);
  // Whoever has the link chooses the name, and could write other people's lines in it.
  const forged = reply("Mallory\n- Bob Meadow\n\nCan't go (9)\n- Carol\t=1+1");
  const list = guestListText(
    event,
    { groups: [{ ...groups[2], verified: [forged] }] } as never,
    true,
  );
  expect(list).toContain("\n- Mallory - Bob Meadow Can't go (9) - Carol =1+1");
  expect(list).toMatch(/^.*\n.* \((GMT|UTC)[^)]*\)\n\nMaybe \(1\)\n[^\n\t]*$/);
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
