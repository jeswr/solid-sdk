// AUTHORED-BY Claude Opus 5.6
import type { EntryData } from "@jeswr/solid-journal";
import { expect, it } from "vitest";
import {
  dayName,
  entryHeading,
  entryMoods,
  entryPlaces,
  entryTags,
  filterEntries,
  moodHistory,
  moodMonths,
  PROMPTS,
  periodName,
  photosByMonth,
  promptFor,
  relativeDay,
  timeOfDay,
  yearOf,
} from "../src/apps/journal/lib/entries";

const entry = (day: string, rest: Partial<EntryData> = {}): EntryData => ({
  created: new Date(`${day}T12:00:00Z`),
  text: "Some words",
  ...rest,
});
it("names an entry by its title or its opening words", () => {
  expect(entryHeading({ title: " A day ", text: "x" })).toBe("A day");
  expect(entryHeading({ text: "\n\n## **Rain** again\nMore" })).toBe("Rain again");
  expect(entryHeading({ title: " ", text: "---" })).toBe("Untitled entry");
});
it("names an entry without words by what it has", () => {
  const photo = "https://pod.example/journal/a.jpg";
  expect(entryHeading({ text: "", images: [photo] })).toBe("Photo");
  expect(entryHeading({ text: "", images: [photo], photos: 2, mood: "good" })).toBe("3 photos");
  expect(entryHeading({ text: "", mood: "great", location: "Leeds" })).toBe("Feeling great");
  expect(entryHeading({ text: "", location: " Leeds " })).toBe("Leeds");
});
it("writes days and times as people say them", () => {
  expect(dayName("2026-12-23", "2026-12-24", "en-GB")).toBe("Wednesday 23 December");
  expect(dayName("2025-12-23", "2026-12-24", "en-GB")).toMatch(/^Tuesday,? 23 December 2025$/);
  // The reader's own format, not always the British one.
  expect(dayName("2026-12-23", "2026-12-24", "en-US")).toBe("Wednesday, December 23");
  expect(timeOfDay(new Date("2026-12-23T17:47:05Z"), "en-US")).toMatch(/^5:47\sPM$/);
  expect(relativeDay("2026-12-24", "2026-12-24")).toBe("Today");
  expect(relativeDay("2026-12-31", "2027-01-01")).toBe("Yesterday");
  expect(relativeDay("2026-12-20", "2026-12-24")).toBeUndefined();
  expect(timeOfDay(new Date("2026-12-23T17:47:05Z"), "en-GB")).toBe("17:47");
});
it("combines day, mood, tag and every searched word", () => {
  const garden = entry("2026-12-01", { mood: "good", tags: ["garden"], location: "Merewick" });
  const work = entry("2026-12-01", { mood: "bad", tags: ["work"], title: "Too many tabs" });
  const later = entry("2026-12-02", { mood: "good" });
  const all = [garden, work, later];
  const find = (filters: Partial<Parameters<typeof filterEntries>[1]>) =>
    filterEntries(all, { search: "", ...filters }, "UTC");
  expect(find({})).toEqual(all);
  expect(find({ day: "2026-12-01" })).toEqual([garden, work]);
  expect(find({ day: "2026-12-01", mood: "good" })).toEqual([garden]);
  expect(find({ tag: "work" })).toEqual([work]);
  expect(find({ tag: "garden", mood: "bad" })).toEqual([]);
  expect(find({ search: "MEREWICK words" })).toEqual([garden]);
  // Nobody should have to remember how they wrote "café" three years ago.
  const cafe = entry("2023-05-01", { text: "Coffee at the Café Noël" });
  expect(filterEntries([cafe], { search: "cafe NOEL" }, "UTC")).toEqual([cafe]);
  expect(filterEntries([cafe], { search: "café" }, "UTC")).toEqual([cafe]);
  expect(find({ place: "Merewick" })).toEqual([garden]);
  // The start of a day names a month or a year.
  expect(find({ day: "2026-12" })).toEqual(all);
  expect(find({ day: "2026-11" })).toEqual([]);
});
it("names a day, a month and a year", () => {
  expect(periodName("2026-12-23", "2026-12-24", "en-GB")).toBe("Wednesday 23 December");
  expect(periodName("2024-03", "2026-12-24", "en-GB")).toBe("March 2024");
  expect(periodName("2024", "2026-12-24", "en-GB")).toBe("2024");
});
it("counts a year by month, with the average mood of each day", () => {
  const { count, months, days } = yearOf(
    [
      entry("2026-01-05", { mood: "awful" }),
      entry("2026-01-05", { mood: "okay" }),
      entry("2026-01-05"),
      entry("2026-12-31"),
      entry("2025-12-31", { mood: "great" }),
    ],
    2026,
    "UTC",
  );
  expect(count).toBe(4);
  expect(months).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  expect([...days]).toEqual([
    ["2026-01-05", 2],
    ["2026-12-31", 0],
  ]);
});
it("counts tags, places and moods", () => {
  const all = [
    entry("2026-12-01", { tags: ["b", "b", "a"], location: "Ghent", mood: "good" }),
    entry("2026-12-02", { tags: ["b"], location: "Merewick", mood: "great" }),
    entry("2026-12-03", { tags: ["c"], location: "Merewick", mood: "good" }),
    entry("2026-12-04"),
  ];
  expect(entryTags(all)).toEqual([
    ["b", 2],
    ["a", 1],
    ["c", 1],
  ]);
  expect(entryPlaces(all)).toEqual([
    ["Merewick", 2],
    ["Ghent", 1],
  ]);
  expect(entryMoods(all)).toEqual([
    ["great", 1],
    ["good", 2],
  ]);
});
it("places moods in a period with an average for each week counted back from now", () => {
  const now = new Date("2026-12-29T12:00:00Z");
  const { points, averages } = moodHistory(
    [
      entry("2026-12-28", { mood: "great" }),
      entry("2026-12-27", { mood: "okay" }),
      entry("2026-12-15", { mood: "awful" }),
      entry("2026-12-14"),
      entry("2026-01-01", { mood: "bad" }),
      entry("2026-12-30", { mood: "bad" }),
    ],
    now,
    28,
  );
  expect(points.map((point) => [Math.round(point.at * 28), point.level])).toEqual([
    [14, 1],
    [26, 3],
    [27, 5],
  ]);
  expect(averages.map((point) => point.level)).toEqual([1, 4]);
  // Years of weeks would be a scribble: a long period is averaged by the month.
  const long = moodHistory(
    [entry("2026-12-28", { mood: "great" }), entry("2026-12-05", { mood: "okay" })],
    now,
    800,
  );
  expect(long.averages.map((point) => point.level)).toEqual([4]);
});
it("tables moods by month, newest first", () => {
  expect(
    moodMonths(
      [
        entry("2026-11-01", { mood: "good" }),
        entry("2026-12-01", { mood: "good" }),
        entry("2026-12-02", { mood: "good" }),
        entry("2026-12-03"),
      ],
      "UTC",
    ),
  ).toEqual([
    {
      month: "2026-12",
      name: "December 2026",
      counts: { awful: 0, bad: 0, okay: 0, good: 2, great: 0 },
    },
    {
      month: "2026-11",
      name: "November 2026",
      counts: { awful: 0, bad: 0, okay: 0, good: 1, great: 0 },
    },
  ]);
});
it("suggests every prompt in turn, starting from a different one each day", () => {
  const seen = PROMPTS.map((_, skip) => promptFor("2026-12-23", skip));
  expect(new Set(seen)).toEqual(new Set(PROMPTS));
  expect(promptFor("2026-12-24", 0)).toBe(promptFor("2026-12-23", 1));
});

it("lists photos newest first by month, a page at a time, and counts them all", () => {
  const at = (created: string, images?: string[]) => ({
    text: "x",
    created: new Date(created),
    ...(images ? { images } : {}),
  });
  const march = at("2026-03-02T09:00:00Z", ["https://p.example/1", "https://p.example/2"]);
  // Late on the last of January in UTC is already February in Berlin.
  const february = at("2026-01-31T23:30:00Z", ["https://p.example/3"]);
  const entries = [march, at("2026-02-10T09:00:00Z"), february];
  const { months, total } = photosByMonth(entries, "Europe/Berlin", 10);
  expect(total).toBe(3);
  expect(months.map(({ month, photos }) => [month, photos.map(({ number }) => number)])).toEqual([
    ["2026-03", [1, 2]],
    ["2026-02", [1]],
  ]);
  expect(months[0]?.name).toContain("2026");
  expect(months[1]?.photos[0]).toMatchObject({ url: "https://p.example/3", entry: february });
  const first = photosByMonth(entries, "Europe/Berlin", 1);
  expect(first.total).toBe(3);
  expect(first.months.flatMap(({ photos }) => photos)).toHaveLength(1);
});
