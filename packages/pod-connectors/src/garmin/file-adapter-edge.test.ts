// AUTHORED-BY Claude Fable 5.2
/**
 * Sparse and malformed single-file Garmin exports: missing columns, tracks without times or
 * coordinates, laps without totals. Nothing absent from the file may be invented.
 */
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, ExerciseAction, TravelAction } from "../core/vocab.js";
import {
  garminFileAdapter,
  gpxHeaderTime,
  MAX_GPX_HEADER_DEPTH,
  parseGarminCsvDate,
} from "./file-adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/garmin/`;
const EX_DOC = `${ROOT}health/activities.ttl`;
const TRAVEL_DOC = `${ROOT}mobility/journeys.ttl`;

function exercises(ds: Store): ExerciseAction[] {
  return [...ds]
    .filter((q) => q.predicate.value.endsWith("#type") && q.object.value === CLASSES.ExerciseAction)
    .map((q) => new ExerciseAction(q.subject.value, ds, DataFactory))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}
const summary = (a: ExerciseAction | TravelAction) => ({
  name: a.name,
  start: a.startTime?.toISOString(),
  duration: a.duration,
  distance: a.distance,
  calories: a.calories,
});
const gpx = (body: string) => `<gpx creator="synthetic">${body}</gpx>`;
const tcx = (body: string) =>
  `<TrainingCenterDatabase><Activities>${body}</Activities></TrainingCenterDatabase>`;

describe("garmin Activities.csv with missing columns", () => {
  it("imports rows that have only a type or only a title and invents no other field", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      memoryFile("Activities.csv", "Activity Type\nRunning\n\nYoga"),
    );
    expect(exercises(pod.dataset(EX_DOC)).map(summary)).toEqual([
      { name: "Running" },
      { name: "Yoga" },
    ]);
    const titled = await fileImport(
      garminFileAdapter,
      memoryFile(
        "Activities.csv",
        "Title,Date\nEvening stretch,2026-06-01 19:05\n ,2026-06-02 19:05",
      ),
    );
    const [only, ...rest] = exercises(titled.pod.dataset(EX_DOC));
    expect(rest).toEqual([]);
    expect(only && summary(only)).toEqual({
      name: "Evening stretch",
      start: "2026-06-01T19:05:00.000Z",
    });
    expect(only?.exerciseType).toBeUndefined();
  });

  it("refuses a CSV whose rows name neither a type nor a title", async () => {
    await expect(
      fileImport(garminFileAdapter, memoryFile("Activities.csv", "Activity Type,Title\n,\n , ")),
    ).rejects.toThrow(/No importable records/);
  });

  it("stops at the shared row cap, counting only activity rows", async () => {
    const adapter: FileImportAdapter = {
      ...garminFileAdapter,
      importFile: (file, ctx) => garminFileAdapter.importFile(file, { ...ctx, maxRows: 2 }),
    };
    const { pod } = await fileImport(
      adapter,
      memoryFile("Activities.csv", "Activity Type,Title\nRunning,A\n,\nRunning,B\nRunning,C"),
    );
    expect(exercises(pod.dataset(EX_DOC)).map((a) => a.name)).toEqual(["A", "B"]);
  });

  it("reads a start without seconds and rejects an impossible calendar time", () => {
    expect(parseGarminCsvDate("2026-06-01 06:30")?.toISOString()).toBe("2026-06-01T06:30:00.000Z");
    expect(parseGarminCsvDate("2026-06-01T06:30:15")?.toISOString()).toBe(
      "2026-06-01T06:30:15.000Z",
    );
    expect(parseGarminCsvDate("2026-13-01 06:30:00")).toBeUndefined();
    expect(parseGarminCsvDate("2026-06-01 25:61:00")).toBeUndefined();
  });
});

describe("garmin GPX with sparse tracks", () => {
  it("never gives an untimed track another track's start time", async () => {
    const track = (name: string, times: (string | undefined)[]) =>
      `<trk><name>${name}</name><trkseg>${times
        .map(
          (time, i) =>
            `<trkpt lat="51.5${i}" lon="-0.12">${time ? `<time>${time}</time>` : ""}</trkpt>`,
        )
        .join("")}</trkseg></trk>`;
    const { pod } = await fileImport(
      garminFileAdapter,
      memoryFile(
        "two-tracks.gpx",
        gpx(
          track("Timed", ["2020-01-01T10:00:00Z", "2020-01-01T11:00:00Z"]) +
            track("Untimed", [undefined, undefined]),
        ),
      ),
    );
    expect(exercises(pod.dataset(EX_DOC)).map((a) => [a.name, a.startTime?.toISOString()])).toEqual(
      [
        ["Timed", "2020-01-01T10:00:00.000Z"],
        ["Untimed", undefined],
      ],
    );
  });
  const untimed =
    '<trk><name>Untimed</name><trkseg><trkpt lat="51.5" lon="-0.12"></trkpt><trkpt lat="51.6" lon="-0.12"></trkpt></trkseg></trk>';
  const timedAs = (tag: string) =>
    `<${tag}><name>Other</name><trkseg><trkpt lat="1" lon="1"><time>2017-01-01T00:00:00Z</time></trkpt></trkseg></${tag}>`;
  const starts = async (body: string) => {
    const { pod } = await fileImport(garminFileAdapter, memoryFile("shape.gpx", gpx(body)));
    return exercises(pod.dataset(EX_DOC)).map((a) => [a.name, a.startTime?.toISOString()]);
  };
  const Meta = "<metadata><time>2021-03-04T05:06:07Z</time></metadata>";
  const MetaStart = "2021-03-04T05:06:07.000Z";
  it.each([
    ["a comment", "<!-- one <trk> per ride, see <wpt> and <rte > -->"],
    ["a CDATA section", "<desc><![CDATA[<trk> and <rte>]]></desc>"],
    ["a stray track point", '<trkpt lat="1" lon="1"></trkpt>'],
    ["a stray route point", '<rtept lat="1" lon="1"/>'],
  ])("keeps the header time when %s comes before it", async (_name, lead) => {
    expect(await starts(`${lead}${Meta}${untimed}`)).toEqual([["Untimed", MetaStart]]);
  });
  it.each([
    "gpx:trk",
    "TRK",
    "Trk",
    "gpx:wpt",
    "RTE",
    "ns1.a-b:rte",
  ])("ends the header at <%s>, so its time is not the fallback", async (tag) => {
    expect(await starts(`${timedAs(tag)}${untimed}`)).toEqual([["Untimed", undefined]]);
  });
  it("ends the header at a self-closing or attribute-bearing track", async () => {
    expect(await starts(`<trk/>${timedAs("gpx:trk")}${untimed}`)).toEqual([["Untimed", undefined]]);
    expect(
      await starts(`<wpt lat="1" lon="1"><time>2017-01-01T00:00:00Z</time></wpt>${untimed}`),
    ).toEqual([["Untimed", undefined]]);
  });
  it("does not use a metadata block placed after the first track (not schema-valid)", async () => {
    expect(await starts(`${untimed}${Meta}`)).toEqual([["Untimed", undefined]]);
  });
  it.each([
    "<!-- ",
    "<![CDATA[ ",
  ])("treats everything after an unterminated %s as outside the track list", async (open) => {
    // The block reader is comment-blind and still imports the track; the header is then
    // the whole file, so the metadata time applies.
    expect(await starts(`${Meta}${open}${untimed}`)).toEqual([["Untimed", MetaStart]]);
  });
  const Other = "<time>2017-01-01T00:00:00Z</time>";
  it.each([
    ["a comment", `<!-- ${Other} -->`],
    ["a CDATA section", `<desc><![CDATA[${Other}]]></desc>`],
    ["a processing instruction", `<?note ${Other}?>`],
    ["a DOCTYPE", `<!DOCTYPE gpx [ <!ENTITY t "${Other}"> ]>`],
    ["an attribute value", `<link href="${Other}"/>`],
    ["a stray timed track point", `<trkpt lat="1" lon="1">${Other}</trkpt>`],
    ["an extensions block", `<extensions><x:seen>${Other}</x:seen></extensions>`],
    ["a metadata child", `<metadata><author>${Other}</author></metadata>`],
    ["an empty time element", "<time/>"],
  ])("never takes the fallback time from %s in the header", async (_name, lead) => {
    expect(await starts(`${lead}${untimed}`)).toEqual([["Untimed", undefined]]);
    expect(await starts(`${lead}${Meta}${untimed}`)).toEqual([["Untimed", MetaStart]]);
  });
  it.each([
    ["an attribute value", "<link href=\"a>b <trk> <wpt lat=1> <rte>\" text='<gpx:trk>'/>"],
    ["a processing instruction", "<?note <trk> <wpt> <rte>?>"],
    ["a DOCTYPE", "<!DOCTYPE gpx SYSTEM \"<trk>\" [ <!-- ]> <wpt> it's --> <!ENTITY t '<rte>'> ]>"],
    ["text", "<desc>1 < 2 and <3</desc>"],
  ])("does not end the header at a track name inside %s", async (_name, lead) => {
    expect(await starts(`${lead}${Meta}${untimed}`)).toEqual([["Untimed", MetaStart]]);
  });
  it("takes no header time from markup, a wrong end tag or an unfinished header", () => {
    const time = "2021-03-04T05:06:07Z";
    expect(gpxHeaderTime(`<gpx><metadata><time>${time}</time></metadata><trk>`)).toBe(time);
    expect(gpxHeaderTime(`<gpx><time a="1"> 2021&#45;03-04 </time>`)).toBe("2021-03-04");
    expect(gpxHeaderTime(`<time>${time}</time>`)).toBe(time);
    expect(gpxHeaderTime(`<metadata><time>${time}</time>`)).toBe(time);
    // Markup inside the element, or no end tag at all.
    expect(gpxHeaderTime(`<gpx><time>${time}<!-- c --></time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><time><b>${time}</b></time>`)).toBeUndefined();
    expect(gpxHeaderTime(`</time><gpx><time>${time}`)).toBeUndefined();
    // An end tag that closes nothing, or the wrong element.
    expect(gpxHeaderTime(`<gpx><trkpt></gpx><time>${time}</time>`)).toBeUndefined();
    expect(gpxHeaderTime(`</trkpt><time>${time}</time>`)).toBeUndefined();
    // Markup that never ends hides the rest of the file.
    for (const open of ["<!--", "<![CDATA[", "<?pi", "<!DOCTYPE gpx [", '<link href="', "<link"])
      expect(gpxHeaderTime(`<gpx>${open} <time>${time}</time>`)).toBeUndefined();
    expect(gpxHeaderTime("no markup")).toBeUndefined();
    // Too deep, or under another root.
    expect(gpxHeaderTime(`<gpx><metadata><x><time>${time}</time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<a><b><c><time>${time}</time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<html><time>${time}</time>`)).toBeUndefined();
  });
  it("reads a multi-megabyte hostile header in linear time", { timeout: 30_000 }, () => {
    const time = "2021-03-04T05:06:07Z";
    const tail = `<time>${time}</time>`;
    const n = 400_000;
    const hostile = [
      "<a>".repeat(n) + "<time>x</time>".repeat(n / 4),
      "<a ".repeat(n),
      '<a b="'.repeat(n),
      `<a b="<trk>">${"</a>"}`.repeat(n / 2),
      "<!DOCTYPE x [".repeat(n / 2),
      `<!DOCTYPE x [${"<!--".repeat(n)}`,
      "<".repeat(4 * n),
      "<a:".repeat(n),
      `<${"a".repeat(2 * n)}:`.repeat(2),
      "<!-- <trk> -->".repeat(n / 2) + "<?p <wpt> ?>".repeat(n / 2),
    ];
    for (const lead of hostile) {
      expect(lead.length).toBeGreaterThan(1_000_000);
      gpxHeaderTime(`<gpx>${lead}${tail}`);
    }
    // The last two are well formed: the header time after them is still found.
    expect(gpxHeaderTime(`<gpx>${hostile.at(-1)}${tail}`)).toBe(time);
    expect(gpxHeaderTime(`<gpx>${hostile[3]}${tail}`)).toBe(time);
  });
  it("takes no header time once the header nests deeper than its bound", {
    timeout: 10_000,
  }, () => {
    const time = "2021-03-04T05:06:07Z";
    const tail = `<time>${time}</time>`;
    const nested = (depth: number) => `<gpx>${"<a>".repeat(depth - 1)}${"</a>".repeat(depth - 1)}`;
    expect(MAX_GPX_HEADER_DEPTH).toBe(32);
    expect(gpxHeaderTime(`${nested(MAX_GPX_HEADER_DEPTH)}${tail}`)).toBe(time);
    expect(gpxHeaderTime(`${nested(MAX_GPX_HEADER_DEPTH + 1)}${tail}`)).toBeUndefined();
    // 18 MiB of well-formed nesting two million deep: the scan stops at the bound instead of
    // keeping one entry per open element, so the time after it is not used.
    const n = 2_000_000;
    const deep = `<gpx>${"<ab>".repeat(n)}${"</ab>".repeat(n)}${tail}`;
    expect(deep.length).toBeGreaterThan(18_000_000);
    expect(gpxHeaderTime(deep)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx>${"<ab>".repeat(2 * n)}${tail}`)).toBeUndefined();
  });
  it("uses a GPX 1.0 top-level time, before the first track, as the fallback", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      memoryFile(
        "gpx10.gpx",
        gpx(
          `<time>2021-03-04T05:06:07Z</time><trk><name>Untimed</name><trkseg>
             <trkpt lat="51.5" lon="-0.12"></trkpt><trkpt lat="51.6" lon="-0.12"></trkpt>
           </trkseg></trk>`,
        ),
      ),
    );
    expect(exercises(pod.dataset(EX_DOC)).map((a) => a.startTime?.toISOString())).toEqual([
      "2021-03-04T05:06:07.000Z",
    ]);
  });
  it("names an untitled track, skips an empty one and falls back to the metadata time", async () => {
    const { pod, report } = await fileImport(
      garminFileAdapter,
      memoryFile(
        "track.gpx",
        gpx(
          `<metadata><time>2026-06-08T06:29:55Z</time></metadata>
           <trk><name>Empty</name><trkseg></trkseg></trk>
           <trk><trkseg>
             <trkpt><ele>1</ele></trkpt>
             <trkpt lat="91" lon="0"></trkpt>
             <trkpt lat="10" lon="181"></trkpt>
             <trkpt lat="north" lon="east"><time>yesterday</time></trkpt>
           </trkseg></trk>`,
        ),
      ),
    );
    expect(report.written.map((w) => w.url)).toEqual([EX_DOC]);
    const [only, ...rest] = exercises(pod.dataset(EX_DOC));
    expect(rest).toEqual([]);
    // No point carries a time or a valid position: no duration or distance is derived.
    expect(only && summary(only)).toEqual({
      name: "Garmin activity",
      start: "2026-06-08T06:29:55.000Z",
    });
    expect(only?.exerciseType).toBeUndefined();
  });

  it("derives no duration from a single timed point and no start from unreadable times", async () => {
    const single = await fileImport(
      garminFileAdapter,
      memoryFile(
        "track.gpx",
        gpx(
          `<trk><name>One point</name><type>running</type><trkseg>
             <trkpt lat="51.5" lon="-0.12"><time>2026-06-08T06:30:00Z</time></trkpt>
           </trkseg></trk>`,
        ),
      ),
    );
    expect(exercises(single.pod.dataset(EX_DOC)).map(summary)).toEqual([
      { name: "One point", start: "2026-06-08T06:30:00.000Z" },
    ]);
    const unreadable = await fileImport(
      garminFileAdapter,
      memoryFile(
        "track.gpx",
        gpx(
          `<trk><name>Unreadable</name><trkseg>
             <trkpt lat="51.5" lon="-0.12"><time>2026-99-99T99:99:99Z</time></trkpt>
             <trkpt lat="51.5" lon="-0.12"><time> </time></trkpt>
           </trkseg></trk>`,
        ),
      ),
    );
    expect(exercises(unreadable.pod.dataset(EX_DOC)).map(summary)).toEqual([
      { name: "Unreadable" },
    ]);
  });

  it("refuses a GPX file holding only empty tracks", async () => {
    await expect(
      fileImport(garminFileAdapter, memoryFile("track.gpx", gpx("<trk><name>Empty</name></trk>"))),
    ).rejects.toThrow(/No importable records/);
  });
});

describe("garmin TCX with sparse laps", () => {
  it("keeps an activity without sport, laps or totals as a bare named record", async () => {
    const { pod, report } = await fileImport(
      garminFileAdapter,
      memoryFile(
        "activity.tcx",
        tcx(
          `<Activity><Id>not a date</Id><Lap><TotalTimeSeconds>-5</TotalTimeSeconds>
             <DistanceMeters>none</DistanceMeters><Calories>0</Calories></Lap><Lap></Lap></Activity>
           <Activity Sport="Running"><Name>Named Run</Name><Id>2026-06-09T11:45:00Z</Id>
             <Lap><Track><Trackpoint><DistanceMeters>900</DistanceMeters></Trackpoint></Track></Lap>
           </Activity>`,
        ),
      ),
    );
    expect(report.written.map((w) => w.url)).toEqual([EX_DOC]);
    // Trackpoint distances inside <Track> never stand in for missing lap totals.
    expect(exercises(pod.dataset(EX_DOC)).map(summary)).toEqual([
      { name: "Garmin activity" },
      { name: "Named Run", start: "2026-06-09T11:45:00.000Z" },
    ]);
  });

  it("keeps a ride without totals in Mobility", async () => {
    const { pod, report } = await fileImport(
      garminFileAdapter,
      memoryFile("ride.tcx", tcx(`<Activity Sport="Biking"><Id></Id></Activity>`)),
    );
    expect(report.written.map((w) => w.url)).toEqual([TRAVEL_DOC]);
    const ds = pod.dataset(TRAVEL_DOC);
    const [subject] = [...ds].map((q) => q.subject.value);
    expect(summary(new TravelAction(subject as string, ds, DataFactory))).toEqual({
      name: "Garmin Biking",
    });
  });
});
