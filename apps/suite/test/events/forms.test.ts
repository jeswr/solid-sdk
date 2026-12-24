// AUTHORED-BY Codex (GPT-6.1 Sol)

import { EVENT_STATUS, type Invitation } from "@jeswr/solid-events";
import { expect, it } from "vitest";
import {
  dateFields,
  defaultTimes,
  duplicateOf,
  filterInvitations,
  invitationForm,
  inviteesFrom,
  moveStart,
  readDate,
} from "../../src/apps/events/lib/forms";

function form() {
  const value = new FormData();
  value.set("name", "  Supper  ");
  value.set("startDate", "2027-02-01T18:00");
  return value;
}
const owner = "https://host.example/me";
it("parses form dates, trims text, supports optional fields and preserves creation/sharing on edit", () => {
  const value = form();
  const now = new Date("2026-11-11T12:00:00Z");
  const data = invitationForm(value, owner, undefined, now);
  expect(data).toMatchObject({
    name: "Supper",
    visibility: "invitees",
    guestListVisible: false,
    publication: "published",
    created: now,
    modified: now,
  });
  value.set("description", "A lovely time");
  value.set("capacity", "12");
  value.set("endDate", "2027-02-01T22:00");
  value.set("rsvpDeadline", "2027-01-31T12:00");
  value.set("location", "Kitchen");
  value.set("address", "12 Lantern Lane");
  value.set("onlineUrl", "https://meeting.example/room");
  value.set("image", "https://images.example/a.jpg");
  value.set("visibility", "link");
  value.set("guestListVisible", "on");
  value.set("publication", "draft");
  const detailed = invitationForm(value, owner, undefined, now);
  // Shown to guests only because the host ticked it.
  expect(detailed).toMatchObject({
    capacity: 12,
    description: "A lovely time",
    publication: "draft",
    visibility: "link",
    guestListVisible: true,
  });
  value.set("visibility", "invitees");
  expect(invitationForm(value, owner, undefined, now)).toMatchObject({
    visibility: "invitees",
    guestListVisible: true,
  });
  value.set("visibility", "link");
  const existing = { ...data, url: "https://host.example/event", etag: '"a"' };
  expect(invitationForm(value, owner, existing)).toMatchObject({
    created: now,
    visibility: "invitees",
    guestListVisible: false,
    publication: "published",
  });
  // Only a draft for anyone with the link still has the choice in its form.
  const stored = { ...detailed, url: "https://host.example/event", etag: '"a"' };
  value.delete("guestListVisible");
  expect(invitationForm(value, owner, stored).guestListVisible).toBe(false);
  expect(
    invitationForm(value, owner, { ...stored, publication: "published" }).guestListVisible,
  ).toBe(true);
  expect(invitationForm(value, owner, { ...stored, visibility: "invitees" }).guestListVisible).toBe(
    true,
  );
  value.set("capacity", "1.2");
  expect(() => invitationForm(value, owner)).toThrow();
});
it("turns chosen people into guest records: validated, deduplicated, named and capped", () => {
  expect(inviteesFrom([])).toEqual([]);
  const now = new Date("2026-11-11T12:00:00Z");
  expect(
    inviteesFrom(
      [
        { webId: owner },
        { webId: owner, displayName: " Host " },
        { webId: "https://friend.example/me", displayName: " " },
      ],
      now,
    ),
  ).toEqual([
    { webId: owner, displayName: "Host", event: expect.any(String), invitedAt: now },
    { webId: "https://friend.example/me", event: expect.any(String), invitedAt: now },
  ]);
  expect(() => inviteesFrom([{ webId: "javascript:evil" }])).toThrow();
  expect(() =>
    inviteesFrom(Array.from({ length: 51 }, (_, i) => ({ webId: `https://guest.example/${i}` }))),
  ).toThrow("50");
});
it("starts a new event on a Saturday evening at least two days away, for three hours", () => {
  for (let day = 1; day <= 14; day++) {
    const now = new Date(2026, 10, day, 15, 20);
    const { start, end } = defaultTimes(now);
    expect([start.getDay(), start.getHours(), start.getMinutes()]).toEqual([6, 19, 0]);
    expect(+start - +now).toBeGreaterThan(2 * 86400000);
    expect(+start - +now).toBeLessThan(10 * 86400000);
    expect(+end - +start).toBe(3 * 3600000);
  }
});
it("moves the end with the start, also when the start is cleared to type another", () => {
  const at = (hour: number, day = 1) => dateFields(new Date(2027, 1, day, hour));
  const seven = new Date(2027, 1, 1, 19);
  expect(moveStart(at(18, 3), at(21), seven)).toEqual({
    end: at(20, 3),
    last: new Date(2027, 1, 3, 18),
  });
  // No end stays no end, and a half-filled one is left for the person to finish.
  const none = dateFields(undefined);
  expect(moveStart(at(18), none, seven).end).toEqual(none);
  expect(moveStart(at(18), { ...none, day: "2027-02-01" }, seven).end.time).toBe("");
  const cleared = moveStart({ ...at(19), day: "" }, at(21), seven);
  expect(cleared).toEqual({ end: at(21), last: seven });
  expect(moveStart(at(19, 9), cleared.end, cleared.last).end).toEqual(at(21, 9));
  // An end that was not after the start stays if it now is, and becomes three hours if not.
  expect(moveStart(at(10), at(12), seven).end).toEqual(at(12));
  expect(moveStart(at(18), at(12), seven).end).toEqual(at(21));
});
it("reads a date and time pair, and keeps an untouched one to the second", () => {
  const stored = new Date(2027, 1, 1, 9, 5, 42);
  const fields = dateFields(stored);
  expect(fields).toEqual({ day: "2027-02-01", time: "09:05" });
  expect(readDate(fields, "the start", stored)).toBe(stored);
  expect(readDate({ ...fields, time: "09:06" }, "the start", stored)).toEqual(
    new Date(2027, 1, 1, 9, 6),
  );
  expect(readDate(fields, "the start")).toEqual(new Date(2027, 1, 1, 9, 5));
  expect(readDate({ day: "", time: "" }, "the end", stored)).toBeUndefined();
  expect(() => readDate({ ...fields, time: "" }, "the end")).toThrow("Add a time to the end.");
  expect(() => readDate({ ...fields, day: "" }, "the end")).toThrow("Add a date to the end.");
});
it("duplicates an event onto the same weekday and time in the future, moving its other dates", () => {
  const now = new Date(2026, 10, 11, 12);
  const event: Invitation = {
    ...invitationForm(form(), owner, undefined, now),
    startDate: new Date(2026, 9, 3, 19),
    endDate: new Date(2026, 9, 3, 22),
    rsvpDeadline: new Date(2026, 9, 1, 12),
    url: "https://host.example/events/a/index.ttl",
    etag: '"a"',
  };
  const copy = duplicateOf(event, now);
  expect(copy).toMatchObject({
    name: "Supper",
    startDate: new Date(2026, 10, 14, 19),
    endDate: new Date(2026, 10, 14, 22),
    rsvpDeadline: new Date(2026, 10, 12, 12),
  });
  expect(copy).not.toHaveProperty("url");
  expect(copy).not.toHaveProperty("etag");
  const { endDate: _end, rsvpDeadline: _deadline, ...plain } = event;
  const next = duplicateOf({ ...plain, startDate: new Date(2026, 11, 5, 19) }, now);
  expect(next.startDate).toEqual(new Date(2026, 11, 12, 19));
  expect(next).not.toHaveProperty("endDate");
  expect(next).not.toHaveProperty("rsvpDeadline");
});
it("partitions upcoming, past, draft, cancelled and postponed invitations", () => {
  const now = new Date("2026-11-11T12:00:00Z");
  const base = invitationForm(form(), owner);
  const entries = [
    { ...base, url: "a", startDate: new Date(+now + 1000) },
    { ...base, url: "b", startDate: new Date(+now - 1000) },
    { ...base, url: "c", publication: "draft" as const },
    { ...base, url: "d", eventStatus: EVENT_STATUS.cancelled },
    { ...base, url: "e", eventStatus: EVENT_STATUS.postponed },
    { ...base, url: "f", startDate: new Date(+now - 1000), endDate: new Date(+now + 1000) },
  ].map((e) => ({ ...e, etag: null })) satisfies Invitation[];
  expect(filterInvitations(entries, "upcoming", now).map((e) => e.url)).toEqual(["f", "a", "e"]);
  expect(filterInvitations(entries, "past", now).map((e) => e.url)).toEqual(["b"]);
  expect(filterInvitations(entries, "drafts", now).map((e) => e.url)).toEqual(["c"]);
  expect(filterInvitations(entries, "cancelled", now).map((e) => e.url)).toEqual(["d"]);
});

it("orders past invitations newest first, using an explicit end where present", () => {
  const now = new Date("2026-11-11T12:00:00Z");
  const data = invitationForm(form(), owner);
  const rows: Invitation[] = [
    { ...data, url: "older", etag: null, startDate: new Date(+now - 20000) },
    {
      ...data,
      url: "newer",
      etag: null,
      startDate: new Date(+now - 10000),
      endDate: new Date(+now - 5000),
    },
  ];
  expect(filterInvitations(rows, "past", now).map((row) => row.url)).toEqual(["newer", "older"]);
});

it("allows a saved draft to be published from the form", () => {
  const existing = {
    ...invitationForm(form(), owner),
    publication: "draft" as const,
    url: "https://host.example/event",
    etag: '"a"',
  };
  const value = form();
  value.set("publication", "published");
  expect(invitationForm(value, owner, existing).publication).toBe("published");
});
