// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { DataFactory, Parser, Store } from "n3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEvent } from "../src/apps/calendar/lib/model";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../src/apps/home/lib/model/domains";
import {
  dueTasks,
  headline,
  mayMissToday,
  openIn,
  recentWork,
  stillOn,
  weekEvents,
} from "../src/apps/home/state/today";
import { createTask } from "../src/apps/tasks/lib/model/task";
import { encodeRef } from "../src/lib/refs";

const pod = "https://pod.example/alice/";
const now = new Date(2026, 11, 23, 15, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();

function item(path: string, domainId: string, typeId: string, body: string, modified = at(23, 9)) {
  const url = `${pod}${path}`;
  const domain = DOMAINS.find((entry) => entry.id === domainId);
  const dataType = domain?.dataTypes.find((entry) => entry.id === typeId);
  if (!domain || !dataType) throw new Error("Unknown type");
  const dataset = new Store(
    new Parser({ baseIRI: url }).parse(`
      @prefix schema: <https://schema.org/>. @prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
      @prefix dct: <http://purl.org/dc/terms/>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
      @prefix sched: <https://jeswr.org/ns/sectors/scheduling#>.
      ${body}`),
  );
  return {
    url,
    subject: DataFactory.namedNode(`${url}#it`),
    title: path,
    modified,
    containerUrl: pod,
    dataset,
    etag: null,
    domain,
    dataType,
  } as unknown as DomainItem;
}
const event = (name: string, start: string, end?: string, extra = "") => {
  const date = (value: string) => `"${value}"^^xsd:${value.length === 10 ? "date" : "dateTime"}`;
  return item(
    `calendar/${name}.ttl`,
    "calendar",
    "agenda",
    `<#it> a schema:Event; schema:name "${name}"; schema:startDate ${date(start)} ${
      end ? `; schema:endDate ${date(end)}` : ""
    } ${extra}.`,
  );
};
const task = (name: string, due?: string, state = "Open") =>
  item(
    `tasks/${name}.ttl`,
    "calendar",
    "tasks",
    `<#it> a wf:Task, wf:${state}; dct:title "${name}" ${
      due ? `; wf:dateDue "${due}"^^xsd:dateTime` : ""
    }.`,
  );

beforeEach(() => vi.stubEnv("TZ", "America/New_York"));
afterEach(() => vi.unstubAllEnvs());

const upcomingEvents = (items: DomainItem[], when: Date, zone: string) =>
  weekEvents(items, when, zone).events.filter((entry) => stillOn(entry, when));

describe("Home's today", () => {
  it("lists running and coming events by local day, and leaves out what is over", () => {
    const events = upcomingEvents(
      [
        event("next-week", at(30, 9), at(30, 10)),
        event("dinner", at(23, 19), at(23, 21), '; schema:location "Our place"'),
        event("breakfast", at(23, 8), at(23, 9)),
        event("workshop", at(23, 14), at(23, 16)),
        event("holiday", "2026-12-23"),
        event("trip", "2026-12-20", "2026-12-26"),
        event("yesterday", "2026-12-22", "2026-12-23"),
        event("christmas", "2026-12-25"),
        event("broken", at(23, 18), at(23, 17)),
      ],
      now,
      "America/New_York",
    );
    expect(events.map(({ day, title }) => `${day} ${title}`)).toEqual([
      "2026-12-23 holiday",
      "2026-12-23 trip",
      "2026-12-23 workshop",
      "2026-12-23 dinner",
      "2026-12-25 christmas",
    ]);
    expect(events.at(-2)).toMatchObject({ location: "Our place", start: new Date(at(23, 19)) });
    expect(events.at(-1)?.start).toBeUndefined();
  });

  it("lists open tasks that are due or overdue, oldest first", () => {
    const tasks = dueTasks(
      [
        task("tonight", at(23, 20)),
        task("late", at(21, 10)),
        task("tomorrow", at(24, 9)),
        task("someday"),
        task("done", at(23, 9), "Closed"),
      ],
      now,
    );
    expect(tasks.map(({ title, overdue }) => [title, overdue])).toEqual([
      ["late", true],
      ["tonight", false],
    ]);
  });

  it("marks timed tasks late on the day they fall due and keeps all-day tasks current", () => {
    const domain = DOMAINS.find(({ id }) => id === "calendar");
    const dataType = domain?.dataTypes.find(({ id }) => id === "tasks");
    if (!domain || !dataType) throw new Error("Missing tasks");
    const dueTimes = [
      ["Call", 18],
      ["Collect", 19],
      ["Buy", 0],
    ] as const;
    const tasks = dueTimes.map(([title, hour]): DomainItem => {
      const url = `${pod}tasks/${title}.ttl`;
      const dueDate = new Date(2026, 11, 23, hour);
      return {
        title,
        url,
        domain,
        dataType,
        etag: null,
        containerUrl: pod,
        subject: DataFactory.namedNode(`${url}#it`),
        dataset: createTask(url, {
          title,
          state: "open",
          dueDate,
          ...(title === "Buy" ? { allDay: "2026-12-23" } : {}),
        }),
      };
    });
    const evening = new Date(2026, 11, 23, 19);
    expect(dueTasks(tasks, evening).map(({ title, overdue }) => [title, overdue])).toEqual([
      ["Buy", false],
      ["Call", true],
      ["Collect", false],
    ]);
  });

  it("recalls the latest documents, not events, tasks or contacts", () => {
    const docs = ["a", "b", "c"].map((name, index) =>
      item(`docs/${name}.ttl`, "documents", "docs", "<#it> a schema:Thing.", at(20 + index, 9)),
    );
    const recent = recentWork(
      [
        ...docs,
        event("dinner", at(23, 19)),
        task("late", at(21, 10)),
        item("bookmarks/link", "documents", "bookmarks", "", at(23, 14)),
      ],
      pod,
      2,
    );
    expect(recent.map((entry) => entry.item.title)).toEqual(["docs/c.ttl", "docs/b.ttl"]);
  });

  it("opens a record in its own app, and anything else on Home's page for it", () => {
    const late = task("late", at(21, 10));
    expect(openIn(late, pod)).toEqual({
      app: "tasks",
      href: `/tasks/inbox?task=${encodeRef(late.url)}`,
    });
    const other = item("x/y", "media", "music", "<#it> a schema:MusicRecording.");
    expect(openIn(other, pod).href).toBe(`/home/media/i/${encodeRef(other.url)}`);
  });

  it("reads every event of an import, opening each on Home's own page", () => {
    const calendar = item(
      "integrations/google/calendar.ttl",
      "calendar",
      "agenda",
      `<#event-a> a schema:Event; schema:name "Standup"; schema:startDate "${at(24, 9)}"^^xsd:dateTime.
       <#event-b> a schema:Event; schema:name "Review"; schema:startDate "${at(24, 11)}"^^xsd:dateTime.`,
    );
    const records = ["a", "b"].map((id) => ({
      ...calendar,
      subject: DataFactory.namedNode(`${calendar.url}#event-${id}`),
    }));
    const events = upcomingEvents(records, now, "America/New_York");
    expect(events.map(({ title }) => title)).toEqual(["Standup", "Review"]);
    expect(new Set(events.map(({ key }) => key)).size).toBe(2);
    expect(openIn(records[0] as DomainItem, pod)).toMatchObject({
      app: "home",
      href: expect.stringMatching(/^\/home\/calendar\/i\//),
    });
  });

  it("repeats a series on its wall-clock time across the end of daylight saving", () => {
    vi.stubEnv("TZ", "America/New_York");
    const series = event("standup", at(1, 9));
    const events = upcomingEvents(
      [
        {
          ...series,
          dataset: buildEvent(series.url, {
            name: "standup",
            start: new Date(2026, 9, 1, 9),
            end: new Date(2026, 9, 1, 10),
            timeZone: "America/New_York",
            recurrence: { frequency: "DAILY" },
          }),
        },
      ],
      new Date(2026, 9, 30, 12),
      "America/New_York",
    );
    // Clocks go back on 1 November 2026.
    expect(events.map(({ day }) => day)).toEqual([
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
    ]);
    for (const entry of events) expect(entry.start?.getHours()).toBe(9);
  });

  it("keeps meetings in view when all-day events fill the day", () => {
    const days = ["a", "b", "c"].map((name) => event(name, "2026-12-23"));
    const events = upcomingEvents(
      [...days, event("meeting", at(23, 16), at(23, 17)), event("call", at(23, 18), at(23, 19))],
      now,
      "America/New_York",
    );
    expect(headline(events, 3).map(({ title }) => title)).toEqual(["a", "meeting", "call"]);
  });

  it("repeats an imported series in the zone its rule names", () => {
    vi.stubEnv("TZ", "Europe/London");
    const series = item(
      "integrations/google/calendar.ttl",
      "calendar",
      "agenda",
      `<#it> a schema:Event; schema:name "Class";
         schema:startDate "2026-12-15T01:00:00Z"^^xsd:dateTime;
         schema:endDate "2026-12-15T02:00:00Z"^^xsd:dateTime; sched:recurrence <#rule> .
       <#rule> sched:frequency "WEEKLY"; schema:byDay schema:Monday;
         schema:scheduleTimezone "America/New_York" .`,
    );
    const { events, unread } = weekEvents([series], now, "Europe/London");
    expect(unread).toBe(false);
    // Mondays at 20:00 in New York are Tuesdays at 01:00 in London.
    expect(events.map(({ start }) => start?.toISOString())).toEqual(["2026-12-29T01:00:00.000Z"]);
  });

  it("repeats a series in the reader's zone when its rule names no real zone", () => {
    const series = item(
      "integrations/outlook/calendar.ttl",
      "calendar",
      "agenda",
      `<#it> a schema:Event; schema:name "Class";
         schema:startDate "2026-12-15T09:00:00Z"^^xsd:dateTime;
         schema:endDate "2026-12-15T10:00:00Z"^^xsd:dateTime; sched:recurrence <#rule> .
       <#rule> sched:frequency "WEEKLY"; schema:byDay schema:Tuesday;
         schema:scheduleTimezone "Romance Standard Time" .`,
    );
    const { events, unread } = weekEvents([series], now, "Europe/London");
    expect(unread).toBe(false);
    expect(events.map(({ start }) => start?.toISOString())).toEqual(["2026-12-29T09:00:00.000Z"]);
  });

  it("reports an event it cannot read instead of calling the week clear", () => {
    expect(weekEvents([event("moment", at(23, 18), at(23, 18))], now, "America/New_York")).toEqual({
      events: [],
      unread: true,
    });
  });

  it("counts missing data only where events or tasks may be missing", () => {
    const meeting = event("meeting", at(23, 16));
    const song = item("music.ttl", "media", "music", "");
    const read = {
      status: "ready",
      items: [meeting, song],
      failures: [],
      truncated: false,
      limited: new Map<string, unknown>(),
    };
    expect(mayMissToday(read)).toBe(false);
    expect(mayMissToday({ ...read, limited: new Map([[song.url, {}]]) })).toBe(false);
    expect(mayMissToday({ ...read, limited: new Map([[meeting.url, {}]]) })).toBe(true);
    expect(mayMissToday({ ...read, limited: new Map([["https://pod.example/x", {}]]) })).toBe(true);
    expect(mayMissToday({ ...read, failures: [{}] })).toBe(true);
    expect(mayMissToday({ ...read, truncated: true })).toBe(true);
    expect(mayMissToday({ ...read, status: "loading" })).toBe(true);
  });
});
