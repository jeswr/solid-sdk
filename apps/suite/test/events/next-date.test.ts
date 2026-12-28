// AUTHORED-BY Codex GPT-6
import { EVENT_STATUS, type EventData, entities } from "@jeswr/solid-events";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invitationData, meetingWords, scheduledEvent } from "../../src/apps/events/lib/agenda";
import type { DomainItem } from "../../src/apps/home/lib/model/discovery";
import { classificationForClass } from "../../src/apps/home/lib/model/domains";
import { listsOn, todayLists, weekEvents } from "../../src/apps/home/state/today";
import { typedViewData } from "../../src/components/typed-view-data";
import { PodIndex } from "../../src/shell/search/pod-index";

const pod = "https://alice.example/";
const url = `${pod}events/games/index.ttl`;
const entry = {
  url,
  kind: "resource" as const,
  modified: new Date("2026-12-01"),
  size: null,
  types: [],
  contentType: "text/turtle",
};
const now = new Date("2026-12-30T19:00:00Z");
function game(details: Partial<EventData> = {}): DomainItem {
  const event: EventData = {
    name: "Board games",
    startDate: new Date("2026-12-29T18:00:00Z"),
    endDate: new Date("2026-12-29T19:00:00Z"),
    timeZone: "UTC",
    repeats: "FREQ=DAILY;COUNT=5",
    skippedDates: [new Date("2026-12-31")],
    eventStatus: EVENT_STATUS.scheduled,
    visibility: "link",
    publication: "published",
    organizer: `${pod}me`,
    guestListVisible: false,
    created: now,
    modified: now,
    ...details,
  };
  return {
    ...classificationForClass(`${NS.SCHEMA}Event`),
    url,
    subject: DataFactory.namedNode(entities.Event.subject(url)),
    title: event.name,
    containerUrl: pod,
    etag: null,
    dataset: entities.Event.build(url, event),
  };
}
beforeEach(() => {
  vi.stubEnv("TZ", "UTC");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(+now + 1) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("Home has the next meeting even after midnight with no new read", () => {
  const item = game();
  const lists = todayLists([item], new Date(+now + 1), "UTC", pod);
  expect(lists.partial).toBe(false);
  expect(lists.events.map(({ day }) => day)).toEqual(["2027-01-01", "2027-01-02"]);
  const on = listsOn(lists, new Date("2027-01-01T20:00:00Z"));
  expect(on.events).toMatchObject([
    {
      title: "Board games",
      start: new Date("2027-01-02T18:00:00Z"),
      end: new Date("2027-01-02T19:00:00Z"),
      href: expect.stringContaining("/events?event="),
    },
  ]);
  for (const details of [
    { eventStatus: EVENT_STATUS.cancelled },
    { publication: "draft" },
  ] as const)
    expect(weekEvents([game(details)], now, "UTC")).toEqual({ events: [], unread: false });
});

it("the Home card and its search text have the next date but the original data still starts in December", async () => {
  const { dataset, subject } = game();
  const view = await typedViewData(dataset, subject, { locale: "en-GB", timeZone: "UTC" });
  const text = (key: string) => view.properties.find((field) => field.key === key)?.values[0];
  expect(text("start")).toMatch(/1 Jan 2027.*18:00/);
  expect(text("end")).toMatch(/1 Jan 2027.*19:00/);
  expect(entities.Event.parse(url, dataset)?.startDate).toEqual(new Date("2026-12-29T18:00:00Z"));
});

it("search finds a series by its next date and advances when that date passes", async () => {
  const index = new PodIndex(pod);
  await index.describe(entry, game().dataset);
  expect(index.search("January")).toMatchObject([{ title: "Board games" }]);
  expect(index.search("Friday")).toHaveLength(1);
  expect(index.search("Board")[0]?.snippet).toContain("January");
  vi.setSystemTime(new Date("2027-01-01T19:01:00Z"));
  expect(index.search("Friday")).toEqual([]);
  expect(index.search("Saturday")).toHaveLength(1);
  index.remove(url);
  vi.setSystemTime(new Date("2027-01-08T18:00:00Z"));
  expect(index.search("Board")).toEqual([]);
});

it("summaries keep the final date, and never substitute an unrelated subject or a cancelled meeting", () => {
  const { dataset, subject } = game();
  expect(invitationData(`${url}#guest`, dataset)).toBeUndefined();
  const event = invitationData(subject.value, dataset) as EventData;
  const final = new Date("2027-01-03T01:00:00Z");
  expect(scheduledEvent(event, final)?.startDate).toEqual(new Date("2027-01-02T18:00:00Z"));
  expect(meetingWords(event, final).through).toEqual(Infinity);
  expect(meetingWords({ ...event, eventStatus: EVENT_STATUS.cancelled }).text).toBe("");
  const { repeats: _rule, endDate: _end, skippedDates: _skips, ...once } = event;
  expect(scheduledEvent(once)).toBe(once);
  expect(meetingWords(once).through).toBe(Infinity);
  expect(
    meetingWords({
      ...event,
      repeats: "FREQ=DAILY;COUNT=2",
      skippedDates: [new Date("2026-12-29"), new Date("2026-12-30")],
    }).text,
  ).toBe("");
});
