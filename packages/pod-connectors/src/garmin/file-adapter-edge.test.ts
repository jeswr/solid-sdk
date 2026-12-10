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
  detectShape,
  GPX_UNTERMINATED_NOTE,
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
  /** As `starts`, with what the report says about the rest of the file. */
  const partial = async (body: string) => {
    const { pod, report } = await fileImport(garminFileAdapter, memoryFile("shape.gpx", gpx(body)));
    return {
      starts: exercises(pod.dataset(EX_DOC)).map((a) => [a.name, a.startTime?.toISOString()]),
      written: report.written.length,
      skipped: report.skipped,
      unsupported: report.unsupported,
    };
  };
  const cutShort = { skipped: 1, unsupported: [GPX_UNTERMINATED_NOTE] };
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
    // Markup that never ends hides the rest of the file from the header scan and from the
    // track reader alike: the track before it is imported, the one after it is not, and the
    // report says the file was cut short instead of claiming a clean import.
    expect(await partial(`${Meta}${untimed}${open}${timedAs("trk")}`)).toEqual({
      starts: [["Untimed", MetaStart]],
      written: 1,
      ...cutShort,
    });
    // With nothing readable before it, the same note replaces the wrong-file error.
    expect(await partial(`${Meta}${open}${untimed}`)).toEqual({
      starts: [],
      written: 0,
      ...cutShort,
    });
  });
  it.each([
    ["a comment", (trk: string) => `<!-- ${trk} -->`],
    ["a CDATA section holding a comment opener", (trk: string) => `<![CDATA[<!-- ${trk}]]>`],
    ["a CDATA section", (trk: string) => `<desc><![CDATA[${trk}]]></desc>`],
    ["a processing instruction", (trk: string) => `<?note ${trk}?>`],
    ["a DOCTYPE", (trk: string) => `<!DOCTYPE gpx [ <!-- ]> --> <!ENTITY t '${trk}'> ]>`],
    [
      "a double-quoted attribute value",
      (trk: string) => `<link href="${trk.replace(/"/g, "'")}"/>`,
    ],
    ["a single-quoted attribute value", (trk: string) => `<link href='${trk}'></link>`],
    ["an extension element of the same local name", () => timedAs("x:trk")],
    ["an unterminated tag", (trk: string) => `<link href="${trk.replace(/"/g, "'")}`],
    ["an unterminated declaration", (trk: string) => `<!DOCTYPE gpx [ ${trk}`],
    ["an unterminated processing instruction", (trk: string) => `<?note ${trk}`],
  ])("does not read a track written inside %s", async (name, hide) => {
    const hidden = hide(timedAs("trk"));
    const ends = /-->|\]\]>|\?>|\/>|<\/link>|x:trk>$/.test(hidden);
    // A track inside an attribute value is not read either, and is reported: no well-formed
    // file has a "<" there, so it is what a mispaired quote leaves behind.
    const noted = name.endsWith("attribute value");
    const report = noted ? cutShort : { skipped: undefined, unsupported: undefined };
    // Before the real track, and (for markup that ends) after it. Markup that never ends is
    // reported: a clean report means the whole file was read.
    expect(await partial(`${untimed}${hidden}`)).toEqual({
      starts: [["Untimed", undefined]],
      written: 1,
      ...(ends ? report : cutShort),
    });
    expect(await partial(`${hidden}${untimed}`)).toEqual(
      ends
        ? { starts: [["Untimed", undefined]], written: 1, ...report }
        : { starts: [], written: 0, ...cutShort },
    );
  });
  it("reads track text from CDATA and points whose attributes hold markup characters", async () => {
    const { pod } = await fileImport(
      garminFileAdapter,
      memoryFile(
        "cdata.gpx",
        gpx(
          `<trk><!-- <name>Hidden</name> --><name><![CDATA[Hills & <trk> "loops"]]></name>
           <type><?x <type>?>running</type><trkseg>
           <trkpt lon='-0.12' note="a>b <time>2001-01-01T00:00:00Z</time>" lat = "51.50" junk =5 "q">
             <!-- <time>2002-02-02T00:00:00Z</time> --><time>2020-01-01T10:00:00Z</time></trkpt>
           <trkpt lat="51.51" lon="-0.12"><time><![CDATA[2020-01-01T10:30:00Z]]></time></trkpt>
           </trkseg></trk>`,
        ),
      ),
    );
    const [only, ...rest] = exercises(pod.dataset(EX_DOC));
    expect(rest).toEqual([]);
    expect(only && summary(only)).toEqual({
      name: 'Hills & <trk> "loops"',
      start: "2020-01-01T10:00:00.000Z",
      duration: "PT30M",
      distance: "1.11 km",
    });
    expect(only?.exerciseType).toBe("running");
  });
  const prefixed = (p: string, body: string) =>
    `<?xml version="1.0"?><${p}:gpx xmlns:${p}="http://www.topografix.com/GPX/1/1" creator="synthetic">${body}</${p}:gpx>`;
  it("imports a GPX file whose every element carries the root's namespace prefix", async () => {
    const body = `<gpx:metadata><gpx:time>2021-03-04T05:06:07Z</gpx:time></gpx:metadata>
      <gpx:trk><gpx:name>Prefixed</gpx:name><gpx:type>running</gpx:type><gpx:trkseg>
        <gpx:trkpt lat="51.50" lon="-0.12"><gpx:extensions><x:time>1999-01-01T00:00:00Z</x:time></gpx:extensions><gpx:time>2020-01-01T10:00:00Z</gpx:time></gpx:trkpt>
        <gpx:trkpt lat="51.51" lon="-0.12"><gpx:time>2020-01-01T10:30:00Z</gpx:time></gpx:trkpt>
      </gpx:trkseg></gpx:trk>
      <gpx:trk><x:name>Not the name</x:name><gpx:trkseg>
        <gpx:trkpt lat="1" lon="1"><x:time>1999-01-01T00:00:00Z</x:time></gpx:trkpt>
        <trkpt lat="1" lon="1.01"/>
      </gpx:trkseg></gpx:trk>
      <x:trk><x:name>Extension</x:name><x:trkpt lat="1" lon="1"/></x:trk>`;
    const file = prefixed("gpx", body);
    // Content sniffing recognises the prefixed root without a file extension.
    expect(detectShape("export", file)).toBe("gpx");
    expect(detectShape("export", "<x:gpxx>")).toBe("unknown");
    const { pod } = await fileImport(garminFileAdapter, memoryFile("export", file));
    expect(exercises(pod.dataset(EX_DOC)).map(summary)).toEqual([
      { name: "Garmin activity", start: "2021-03-04T05:06:07.000Z", distance: "1.11 km" },
      {
        name: "Prefixed",
        start: "2020-01-01T10:00:00.000Z",
        duration: "PT30M",
        distance: "1.11 km",
      },
    ]);
    // Any prefix name works, including one with dots and dashes.
    const other = await fileImport(
      garminFileAdapter,
      memoryFile("other.gpx", prefixed("ns1.a-b", body.replaceAll("gpx:", "ns1.a-b:"))),
    );
    expect(exercises(other.pod.dataset(EX_DOC)).map((a) => a.name)).toEqual([
      "Garmin activity",
      "Prefixed",
    ]);
  });
  it("reads a prefixed element as GPX only under a root that binds that prefix", async () => {
    // An unprefixed root: <gpx:trk> is not this file's track element.
    expect(await starts(`${timedAs("gpx:trk")}${untimed}`)).toEqual([["Untimed", undefined]]);
    // A root that is not <gpx> binds nothing.
    const { pod } = await fileImport(
      garminFileAdapter,
      memoryFile("fragment.gpx", `<a:doc>${timedAs("a:trk")}${untimed}</a:doc>`),
    );
    expect(exercises(pod.dataset(EX_DOC)).map((a) => a.name)).toEqual(["Untimed"]);
  });
  it("takes the header time of a prefixed root with or without the prefix", () => {
    const time = "2021-03-04T05:06:07Z";
    expect(gpxHeaderTime(`<g:gpx><g:metadata><g:time>${time}</g:time></g:metadata>`)).toBe(time);
    expect(gpxHeaderTime(`<g:gpx><g:time>${time}</g:time>`)).toBe(time);
    expect(gpxHeaderTime(`<g:gpx><metadata><g:time>${time}</g:time>`)).toBe(time);
    expect(gpxHeaderTime(`<g:gpx><g:metadata/><time>${time}</time>`)).toBe(time);
    expect(gpxHeaderTime(`<g:gpx><g:metadata></g:metadata><g:time>${time}</g:time>`)).toBe(time);
    // Another prefix is an extension element, under either kind of root.
    expect(gpxHeaderTime(`<g:gpx><x:time>${time}</x:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<g:gpx><x:metadata><g:time>${time}</g:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><g:time>${time}</g:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<gpx><g:metadata><time>${time}</time>`)).toBeUndefined();
    // Only the first start tag binds the prefix, and only when it is <gpx>.
    expect(gpxHeaderTime(`<x:doc><g:gpx><g:time>${time}</g:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<x/><g:gpx><g:time>${time}</g:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<g:metadata><g:time>${time}</g:time>`)).toBeUndefined();
    // The end tag is the element's own name, and a prefixed track still ends the header.
    expect(gpxHeaderTime(`<g:gpx><g:time>${time}</time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<g:gpx><g:metadata></metadata><g:time>${time}</g:time>`)).toBeUndefined();
    expect(gpxHeaderTime(`<g:gpx><g:trk/><g:time>${time}</g:time>`)).toBeUndefined();
  });
  it("reads multi-megabyte hostile track markup in linear time", { timeout: 30_000 }, async () => {
    const n = 400_000;
    const point = '<trkpt lat="1" lon="1"><time>2020-01-01T00:00:00Z</time></trkpt>';
    const hostile = [
      "<trk>".repeat(n),
      "<trk ".repeat(n),
      '<trk a="'.repeat(n),
      `<trk ${"a".repeat(4 * n)}>`,
      `<trk ${"a ".repeat(2 * n)}>`,
      `<trk ${"a=".repeat(2 * n)}>`,
      `<trk ${"a='".repeat(2 * n)}>`,
      `<trk><trkpt ${" ".repeat(4 * n)}x>`,
      `<trk>${"<trkpt ".repeat(n)}`,
      `<trk>${"<trkpt>".repeat(n)}`,
      `<trk>${"<trkpt><time>".repeat(n / 2)}`,
      `<trk>${"<name>".repeat(n)}`,
      `<trk a="<trk>">`.repeat(n / 2),
      "<!-- <trk> -->".repeat(n / 2),
      "<![CDATA[<trk>]]>".repeat(n / 2),
      "<!--".repeat(n),
      "<![CDATA[".repeat(n),
      "<!DOCTYPE x [".repeat(n / 2),
      "<?p <trk> ?>".repeat(n / 2),
      "<".repeat(4 * n),
      "<g:".repeat(n),
      `<trk b>${"x".repeat(n)}`.repeat(8),
      "</trk>".repeat(n),
    ];
    for (const lead of hostile) {
      expect(lead.length).toBeGreaterThan(1_000_000);
      // The whole import: a real track before the hostile text is still the only one read.
      const body = `<trk><name>Real</name>${point}</trk>${lead}`;
      const names = (await starts(body)).map(([name]) => name);
      expect(names[names.indexOf("Real")]).toBe("Real");
      expect(names.length).toBeLessThanOrEqual(50);
    }
    // Well-formed bulk is still read: 50 tracks at most, each with its points.
    const many = `<g:gpx>${`<g:trk><g:name>T</g:name>${point.replaceAll("<t", "<g:t").replaceAll("</t", "</g:t")}</g:trk>`.repeat(20_000)}</g:gpx>`;
    expect(many.length).toBeGreaterThan(2_000_000);
    const { pod } = await fileImport(garminFileAdapter, memoryFile("many.gpx", many));
    expect(exercises(pod.dataset(EX_DOC)).map((a) => a.name)).toEqual(["T"]);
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
    // A comment inside the element is dropped (it used to hide the time).
    expect(gpxHeaderTime(`<gpx><time>${time}<!-- c --></time>`)).toBe(time);
    // An element inside it, or no end tag at all.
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
