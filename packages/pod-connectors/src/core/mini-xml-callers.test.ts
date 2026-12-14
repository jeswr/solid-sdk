// AUTHORED-BY Claude Fable 5.2
/**
 * The two callers of `parseAttrs` that read a whole tag (Apple Health workouts and Pocket's
 * legacy HTML export) ask only for the attributes they use: a tag carrying thousands of other
 * attributes builds no map of them, and what the callers read is what the unfiltered map gave.
 */
import { DataFactory } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as main from "../../test/mini-xml-main.js";
import { appleHealthFileAdapter } from "../apple-health/file-adapter.js";
import { pocketHtmlItems } from "../pocket/ril-export.js";
import * as miniXml from "./mini-xml.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "./testing.js";
import { ExerciseAction } from "./vocab.js";

vi.mock("./mini-xml.js", async (original) => {
  const actual = await original<typeof import("./mini-xml.js")>();
  return { ...actual, parseAttrs: vi.fn(actual.parseAttrs) };
});
const parseAttrs = vi.mocked(miniXml.parseAttrs);
beforeEach(() => parseAttrs.mockClear());

/** The attribute names of every map `parseAttrs` returned, and the largest map's size. */
function maps(): { names: Set<string>; largest: number } {
  const names = new Set<string>();
  let largest = 0;
  for (const result of parseAttrs.mock.results) {
    const keys = Object.keys(result.value as object);
    largest = Math.max(largest, keys.length);
    for (const key of keys) names.add(key);
  }
  return { names, largest };
}

/** 1,500 distinct attributes, about 27 KiB: two fit the 64 KiB tag bound both readers apply. */
const NOISE = Array.from({ length: 1500 }, (_, i) => ` n${i}="&amp;${i}"`).join("");

describe("apple-health reads only the workout attributes it uses", () => {
  const Doc = `${TEST_POD_ROOT}integrations/apple-health/health/workouts.ttl`;
  const Used = [
    "workoutActivityType",
    "startDate",
    "duration",
    "durationUnit",
    "totalDistance",
    "totalDistanceUnit",
  ];
  async function workouts(xml: string) {
    const { pod } = await fileImport(appleHealthFileAdapter, memoryFile("export.xml", xml));
    const dataset = pod.dataset(Doc);
    const subjects = new Set(
      Array.from(dataset, (quad) => quad.subject.value).filter((iri) => iri.includes("#workout-")),
    );
    return Array.from(subjects, (iri) => {
      const ex = new ExerciseAction(iri, dataset, DataFactory);
      return [
        iri.slice(Doc.length),
        ex.name,
        ex.startTime?.toISOString(),
        ex.duration,
        ex.distance,
      ];
    }).sort();
  }

  it("keeps no map of a workout's other attributes", async () => {
    const attrs = `workoutActivityType="HKWorkoutActivityTypeRunning" duration="30.5" durationUnit="min" totalDistance="5.2" totalDistanceUnit="km" startDate="2023-02-14 09:00:00 +0000"`;
    const noisy = await workouts(
      `<HealthData><Workout${NOISE} ${attrs} endDate="2023-02-14 09:30:30 +0000" sourceName="Watch"${NOISE}/></HealthData>`,
    );
    const seen = maps();
    expect(seen.largest).toBe(Used.length);
    expect([...seen.names].sort()).toEqual([...Used].sort());
    expect(noisy).toEqual(await workouts(`<HealthData><Workout ${attrs}/></HealthData>`));
    expect(noisy).toHaveLength(1);
    expect(noisy[0]?.slice(1)).toEqual([
      "Running",
      "2023-02-14T09:00:00.000Z",
      "PT30M30S",
      "5.2 km",
    ]);
  });

  it("reads each used attribute as the unfiltered map gave it", async () => {
    // Repeats (the last wins), both quote styles, references, look-alike names and case.
    const tags = [
      `<Workout workoutActivityType="HKWorkoutActivityTypeYoga" workoutActivityType='HKWorkoutActivityTypeHiking' duration="1" duration='12' durationUnit = "min" startDate="2023-03-01 10:00:00 +0000"/>`,
      `<Workout xworkoutActivityType="HKWorkoutActivityTypeRowing" WorkoutActivityType="x" startdate="1999-01-01 00:00:00 +0000" a:duration="9" duration.x="8" totalDistance="3&#46;5" totalDistanceUnit="k&amp;m" startDate="2023-03-02 10:00:00 +0000"/>`,
      `<Workout decoy="duration='99' startDate='1999-01-01 00:00:00 +0000'" workoutActivityType="HKWorkoutActivityTypeSwimming" duration="20" durationUnit="hr" startDate="2023-03-03 10:00:00 +0000">`,
      "<Workout/>",
    ];
    await workouts(`<HealthData>${tags.join("\n")}</HealthData>`);
    expect(parseAttrs.mock.calls).toHaveLength(tags.length);
    for (const [index, [chunk]] of parseAttrs.mock.calls.entries()) {
      const full = main.parseAttrs(chunk);
      const got = parseAttrs.mock.results[index]?.value as Record<string, string>;
      for (const name of Used) expect(got[name]).toBe(full[name]);
    }
  });
});

describe("pocket reads only the anchor attributes it uses", () => {
  async function* one(text: string): AsyncGenerator<string> {
    yield text;
  }
  const items = (html: string) => Array.fromAsync(pocketHtmlItems(one(html), vi.fn()));
  const Used = ["href", "time_added", "tags"];
  /** What the caller read before: every attribute, names lower-cased, later names winning. */
  const before = (rest: string) =>
    new Map(
      Object.entries(main.parseAttrs(rest)).map(([key, value]) => [key.toLowerCase(), value]),
    );

  it("keeps no map of an anchor's other attributes", async () => {
    const found = await items(
      `<h1>Unread</h1><a${NOISE} href="https://example.org/a?x=1&amp;y=2" time_added="1600000000" tags="a,b" class="c"${NOISE}>Title</a>`,
    );
    expect(found).toEqual([
      {
        url: "https://example.org/a?x=1&y=2",
        title: "Title",
        timeAdded: "1600000000",
        tags: "a,b",
        archived: false,
      },
    ]);
    const seen = maps();
    expect(seen.largest).toBe(Used.length);
    expect([...seen.names].sort()).toEqual([...Used].sort());
  });

  it("reads each used attribute as the unfiltered map gave it, in any case", async () => {
    const anchors = [
      `<a HREF="https://example.org/1" Time_Added='1' TAGS="x">`,
      // The same name in several cases: the unfiltered map's order decides, as before.
      `<a href="https://example.org/first" HREF="https://example.org/upper" href="https://example.org/last" Href='https://example.org/mixed' tags="a" TAGS="b" tags="c">`,
      `<A HREF="https://example.org/upper-last" href="https://example.org/lower" HREF="https://example.org/upper-again">`,
      `<a xhref="no" data-href="no" href.x="no" a:href="no" time_added="2" time-added="3" TIME_ADDED="4" tag="no" tagss="no">`,
      `<a title="href='https://example.org/decoy' tags='decoy'" href='https://example.org/real' tags="">`,
      "<a>",
    ];
    const found = await items(anchors.join("t</a>"));
    expect(found).toHaveLength(anchors.length);
    for (const [index, anchor] of anchors.entries()) {
      const expected = before(anchor.slice(2, -1));
      expect(found[index]).toMatchObject({
        url: expected.get("href"),
        timeAdded: expected.get("time_added"),
        tags: expected.get("tags"),
      });
      expect(found[index]?.url).toBe(expected.get("href"));
    }
    expect(found[1]?.url).toBe("https://example.org/mixed");
    expect(found[1]?.tags).toBe("b");
    expect(found[2]?.url).toBe("https://example.org/lower");
    // Every map held only the three names, in whatever case they were written.
    expect([...maps().names].every((name) => Used.includes(name.toLowerCase()))).toBe(true);
  });
});
