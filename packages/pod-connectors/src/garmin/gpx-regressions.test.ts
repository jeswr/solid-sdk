// AUTHORED-BY Claude Fable 5.2
/**
 * Regressions of the first comment-aware GPX reader (a rewritten copy of the whole file handed
 * to the block reader), each pinned through the adapter's public import:
 *
 * - memory: reading a file must cost about the file, not a multiple of it;
 * - element names are compared whole, so `<trkö>` is not `<trk>`;
 * - a DOCTYPE internal subset is scanned with its processing instructions and comments;
 * - a file cut short by markup that never ends is reported, never a clean import.
 */
import { Worker } from "node:worker_threads";
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, ExerciseAction } from "../core/vocab.js";
import { garminFileAdapter } from "./file-adapter.js";

const EX_DOC = `${TEST_POD_ROOT}integrations/garmin/health/activities.ttl`;

function activities(ds: Store) {
  return [...ds]
    .filter((q) => q.predicate.value.endsWith("#type") && q.object.value === CLASSES.ExerciseAction)
    .map((q) => new ExerciseAction(q.subject.value, ds, DataFactory))
    .map((a) => ({
      name: a.name,
      type: a.exerciseType,
      start: a.startTime?.toISOString(),
      distance: a.distance,
    }))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

async function read(text: string) {
  const { pod, report } = await fileImport(garminFileAdapter, memoryFile("track.gpx", text));
  return {
    activities: activities(pod.dataset(EX_DOC)),
    skipped: report.skipped,
    unsupported: report.unsupported,
  };
}
const clean = { skipped: undefined, unsupported: undefined };
const cutShort = { skipped: 1, unsupported: ["Garmin unterminated-GPX-markup: 1 skipped."] };

const track = (name: string, lat = 1) =>
  `<trk><name>${name}</name><trkseg><trkpt lat="${lat}" lon="1"><time>2020-01-01T10:00:00Z</time></trkpt></trkseg></trk>`;
const bare = { type: undefined, distance: undefined };
const at10 = { ...bare, start: "2020-01-01T10:00:00.000Z" };

describe("garmin GPX header time is read like a point time", () => {
  it.each([
    ["white space in the end tag", "<time>2020-02-02T00:00:00Z</time >"],
    ["a CDATA section", "<time><![CDATA[2020-02-02T00:00:00Z]]></time>"],
    ["a trailing comment", "<time>2020-02-02T00:00:00Z<!-- c --></time>"],
  ])("starts an untimed track at a header time with %s", async (_name, time) => {
    const result = await read(
      `<gpx><metadata>${time}</metadata><trk><name>R</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk></gpx>`,
    );
    expect(result).toEqual({
      activities: [
        { name: "R", type: undefined, start: "2020-02-02T00:00:00.000Z", distance: "157.23 km" },
      ],
      ...clean,
    });
  });
  it("leaves the track without a start when the time is only in a comment", async () => {
    const result = await read(
      `<gpx><metadata><time><!-- 2020-02-02T00:00:00Z --></time></metadata><trk><name>R</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk></gpx>`,
    );
    expect(result.activities).toEqual([
      { name: "R", type: undefined, start: undefined, distance: "157.23 km" },
    ]);
  });
});

describe("garmin GPX element names are compared whole", () => {
  it("does not read an extension element whose name starts like <trk> as a track", async () => {
    // Well formed, and read this way before the reader knew about comments: one activity.
    const result = await read(
      `<gpx><trk><name>Real</name><trkseg><trkpt lat="1" lon="1"><extensions><trkö>x</trkö></extensions></trkpt><trkpt lat="2" lon="2"/></trkseg></trk><extensions><trké><name>Hidden</name><trkpté lat="5" lon="5"/></trké></extensions></gpx>`,
    );
    expect(result).toEqual({
      activities: [{ name: "Real", type: undefined, start: undefined, distance: "157.23 km" }],
      ...clean,
    });
  });

  it("does not take a track's name, type or time from a look-alike element", async () => {
    expect(
      await read(
        `<gpx><trk><extensions><nameé>Shadow</nameé><typeø>walk</typeø></extensions><name>Real</name><type>running</type><trkseg><trkpt lat="1" lon="1"><extensions><timeß>1999-01-01T00:00:00Z</timeß></extensions><time>2020-01-01T10:00:00Z</time></trkpt></trkseg></trk></gpx>`,
      ),
    ).toEqual({
      activities: [{ name: "Real", type: "running", start: "2020-01-01T10:00:00.000Z" }].map(
        (a) => ({ ...a, distance: undefined }),
      ),
      ...clean,
    });
  });

  it("reads look-alike names whole under a prefixed root too", async () => {
    expect(
      await read(
        `<g:gpx><g:trkö><g:name>Hidden</g:name><g:trkpt lat="5" lon="5"/></g:trkö><g:trk><g:nameé>Shadow</g:nameé><g:name>Real</g:name><g:trkptš lat="9" lon="9"/><g:trkpt lat="1" lon="1"><g:timeß>1999-01-01T00:00:00Z</g:timeß><g:time>2020-01-01T10:00:00Z</g:time></g:trkpt></g:trk></g:gpx>`,
      ),
    ).toEqual({ activities: [{ name: "Real", ...at10 }], ...clean });
  });
});

describe("garmin GPX DOCTYPE internal subset", () => {
  it("imports a file whose DOCTYPE holds a processing instruction with a quote", async () => {
    for (const subset of [
      "<?p don't ?>",
      '<?p say "hi ?>',
      "<!-- it's -->",
      `<!ENTITY a "it's"> <?p don't ?> <!ENTITY b 'say "hi'>`,
    ])
      expect(await read(`<!DOCTYPE gpx [ ${subset} ]><gpx>${track("Kept")}</gpx>`)).toEqual({
        activities: [{ name: "Kept", ...at10 }],
        ...clean,
      });
  });

  it("does not end the DOCTYPE at a ]> inside a processing instruction or comment", async () => {
    const hidden = track("Hidden", 5);
    for (const subset of [
      `<?p ]> ${hidden} ?>`,
      `<!-- ]> ${hidden} -->`,
      `<?p don't ]> ?> <!ENTITY t '${hidden}'> <?q ]> ${hidden} ?>`,
      `<!ENTITY % q "]>"> ${hidden}`,
    ])
      expect(await read(`<!DOCTYPE gpx [ ${subset} ]><gpx>${track("Real")}</gpx>`)).toEqual({
        activities: [{ name: "Real", ...at10 }],
        ...clean,
      });
  });
});

describe("garmin GPX cut short by markup that never ends", () => {
  it("imports what precedes the markup and reports the rest as skipped", async () => {
    for (const open of ["<!-- oops ", "<![CDATA[ oops ", "<?oops ", "<!DOCTYPE oops [ ", "<oops "])
      expect(await read(`<gpx>${track("A")}${open}${track("B")}${track("C")}</gpx>`)).toEqual({
        activities: [{ name: "A", ...at10 }],
        ...cutShort,
      });
  });

  it("keeps the points read before the markup when it opens inside a track", async () => {
    expect(
      await read(
        `<gpx><trk><name>Open</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/><!-- oops <trkpt lat="3" lon="3"/></trkseg></trk>${track("B")}</gpx>`,
      ),
    ).toEqual({
      activities: [{ name: "Open", type: undefined, start: undefined, distance: "157.23 km" }],
      ...cutShort,
    });
  });

  it("reports a stray quote inside a tag, which hides the rest of the file", async () => {
    // The apostrophe opens an attribute value that never closes: the tag never ends.
    expect(
      await read(`<gpx>${track("A")}<trk><trkpt lat="1" lon="1" o'clock></trkpt></trk></gpx>`),
    ).toEqual({ activities: [{ name: "A", ...at10 }], ...cutShort });
    // With nothing readable before it the report still says why, without a wrong-file error.
    expect(await read(`<gpx><trk><trkpt lat="1" lon="1" o'clock></trkpt></trk></gpx>`)).toEqual({
      activities: [],
      ...cutShort,
    });
  });

  it("reports a stray quote that pairs with a later one and swallows a track", async () => {
    // The apostrophe in <x> pairs with the one in <z>: H1 sits inside an "attribute value".
    // It is still not read, the tracks around it are, and the report no longer looks clean.
    expect(
      await read(`<gpx>${track("A")}<x y'>${track("H1")}<z a='>'/>${track("B")}</gpx>`),
    ).toEqual({
      activities: [
        { name: "A", ...at10 },
        { name: "B", ...at10 },
      ],
      ...cutShort,
    });
    // The same with nothing else to import: the note, not the wrong-file error.
    expect(await read(`<gpx><x y"/>${track("H1")}<z a=">"/></gpx>`)).toEqual({
      activities: [],
      ...cutShort,
    });
    // Under a prefixed root, with or without the prefix on the swallowed track.
    for (const hidden of ["<g:trk><g:name>H</g:name></g:trk>", track("H")])
      expect(await read(`<g:gpx><x y'>${hidden}<z a='>'/>${track("B")}</g:gpx>`)).toEqual({
        activities: [{ name: "B", ...at10 }],
        ...cutShort,
      });
  });

  it("reports swallowed track points and a swallowed end of a track", async () => {
    const point = (lat: number) => `<trkpt lat="${lat}" lon="1"/>`;
    expect(
      await read(
        `<gpx><trk><name>T</name><trkseg>${point(1)}<x y'/>${point(5)}<z a='>'/>${point(2)}</trkseg></trk></gpx>`,
      ),
    ).toEqual({
      activities: [{ name: "T", type: undefined, start: undefined, distance: "111.19 km" }],
      ...cutShort,
    });
    // Only the end of A is swallowed: B's points are read into A, and the report says so.
    const merged = await read(
      `<gpx><trk><name>A</name><trkseg>${point(1)}</trkseg><x y'></trk><z a='>'/><trk><name>B</name><trkseg>${point(2)}</trkseg></trk></gpx>`,
    );
    expect(merged).toEqual({
      activities: [{ name: "A", type: undefined, start: undefined, distance: "111.19 km" }],
      ...cutShort,
    });
  });

  it("reports a single-quoted export whose root tag lost a quote", async () => {
    const result = await read(
      `<gpx creator='App version='1.1'>\n<trk><name>R</name><trkseg>\n<trkpt lat='1' lon='1'></trkpt>\n<trkpt lat='2' lon='2'></trkpt>\n</trkseg></trk></gpx>`,
    );
    expect(result).toEqual({ activities: [], ...cutShort });
  });

  it("adds no note for a < in an attribute value that starts no track or point", async () => {
    for (const value of [
      "a<b",
      "<",
      "<trkö>",
      "<trks>",
      "<trkp>",
      "<trkpts>",
      "<name>N</name>",
      "<x:trk>",
      "< trk>",
      "<Trk>",
      "</trkseg>",
      "<trk",
      "<trkpt",
      "</trk",
    ])
      expect(await read(`<gpx><link href="${value}" text='${value}'/>${track("A")}</gpx>`)).toEqual(
        {
          activities: [{ name: "A", ...at10 }],
          ...clean,
        },
      );
    // A track start in text, a comment or CDATA is not in an attribute value.
    expect(
      await read(
        `<gpx><!-- " ${track("H")} " --><desc><![CDATA[ ' ${track("H")} ' ]]></desc>${track("A")}</gpx>`,
      ),
    ).toEqual({ activities: [{ name: "A", ...at10 }], ...clean });
  });

  it("notes every form of a track or point start held by an attribute value", async () => {
    for (const value of [
      "<trk>",
      "<trk a=1>",
      "<trk/>",
      "<trk\n>",
      "<trkpt\t",
      "</trk>",
      "</trkpt >",
    ])
      for (const quote of ['"', "'"])
        expect(
          await read(`<gpx><link href=${quote}x ${value} y${quote}/>${track("A")}</gpx>`),
        ).toEqual({ activities: [{ name: "A", ...at10 }], ...cutShort });
    for (const value of ["<g:trk>", "<trk>", "</g:trkpt>"])
      expect(await read(`<g:gpx><link href="${value}"/>${track("A")}</g:gpx>`)).toEqual({
        activities: [{ name: "A", ...at10 }],
        ...cutShort,
      });
    // The root tag's own attributes are checked with the prefix that tag binds.
    expect(await read(`<g:gpx a="<g:trk>">${track("A")}</g:gpx>`)).toEqual({
      activities: [{ name: "A", ...at10 }],
      ...cutShort,
    });
    expect(await read(`<g:gpx a="<x:trk>">${track("A")}</g:gpx>`)).toEqual({
      activities: [{ name: "A", ...at10 }],
      ...clean,
    });
  });

  it("checks attribute values in linear time", { timeout: 60_000 }, async () => {
    // Two million quoted values with no "<" after them for megabytes: one search, not one each.
    const text = `<gpx>${track("A")}<x${' a="b"'.repeat(2_000_000)}>${"t".repeat(4_000_000)}</x>${track("B")}<y${" a='<q>'".repeat(500_000)}/></gpx>`;
    const started = performance.now();
    const result = await read(text);
    expect(result).toEqual({
      activities: [
        { name: "A", ...at10 },
        { name: "B", ...at10 },
      ],
      ...clean,
    });
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  it("still refuses a file with no track and no unfinished markup", async () => {
    await expect(read("<gpx><wpt lat='1' lon='1'/></gpx>")).rejects.toThrow(
      /No importable records/,
    );
  });
});

describe("garmin GPX memory", () => {
  const MiB = 1024 * 1024;
  const size = 16 * MiB;
  const fill = (unit: string, head: string, tail: string) =>
    head + unit.repeat(Math.floor((size - head.length - tail.length) / unit.length)) + tail;
  const point = `
      <trkpt lat="51.500000" lon="-0.120000">
        <ele>12.4</ele>
        <time>2026-06-08T06:30:00.000Z</time>
        <extensions>
          <gpxtpx:TrackPointExtension>
            <gpxtpx:atemp>21.0</gpxtpx:atemp>
            <gpxtpx:hr>140</gpxtpx:hr>
            <gpxtpx:cad>84</gpxtpx:cad>
          </gpxtpx:TrackPointExtension>
        </extensions>
      </trkpt>`;
  const head = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Garmin Connect" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata><time>2026-06-08T06:29:55.000Z</time></metadata>
  <trk>
    <name>Long ride</name>
    <type>cycling</type>
    <trkseg>`;

  /**
   * Peak growth of the process's resident set while `work` runs, in MiB. The import is one
   * synchronous pass, so a worker thread samples the resident set every 2 ms into shared
   * memory. Growth is measured from the size just before the work, with the input already
   * built, so only what the import itself allocates counts.
   */
  async function peakGrowthMiB(work: () => Promise<unknown>): Promise<number> {
    const peak = new Float64Array(new SharedArrayBuffer(8));
    const sampler = new Worker(
      `const { workerData } = require("node:worker_threads");
       setInterval(() => {
         const rss = process.memoryUsage.rss();
         if (rss > workerData[0]) workerData[0] = rss;
       }, 2);`,
      { eval: true, workerData: peak },
    );
    try {
      await new Promise((resolve) => sampler.once("online", resolve));
      const before = process.memoryUsage.rss();
      peak[0] = before;
      await work();
      return (Math.max(peak[0] as number, process.memoryUsage.rss()) - before) / MiB;
    } finally {
      await sampler.terminate();
    }
  }

  it.each([
    ["a realistic track with extensions", fill(point, head, "\n    </trkseg>\n  </trk>\n</gpx>\n")],
    ["empty elements", fill("<a/>", "<gpx>", `${track("Real")}</gpx>`)],
    ["one tag of attributes", fill(' b=""', `<gpx>${track("Real")}<a`, "/></gpx>")],
    ["bare < characters", fill("<", `<gpx>${track("Real")}`, "")],
    ["a name cut into comments", fill("a<!---->", "<gpx><trk><name>", `</name></trk></gpx>`)],
    ["a name made of references", fill("&amp;", "<gpx><trk><name>", `</name></trk></gpx>`)],
  ])(
    "reads 16 MiB of %s without multiplying its size",
    { timeout: 120_000 },
    async (_name, text) => {
      expect(text.length).toBeGreaterThan(size - 1024);
      const file = memoryFile("big.gpx", text);
      let imported = 0;
      const grown = await peakGrowthMiB(async () => {
        try {
          const { report } = await fileImport(garminFileAdapter, file);
          imported = report.written.length;
        } catch (error) {
          // The two all-name files hold a track with no point: nothing to import.
          expect(String(error)).toMatch(/No importable records/);
        }
      });
      expect(imported).toBe(text.includes("<trkpt") ? 1 : 0);
      // The import copies the text once (the bounded reader joins its chunks): 16 to 39 MiB
      // measured across these shapes over three runs. The rewritten-copy reader took 160 to
      // 600 MiB for the first four. 8x the file leaves room for collector timing.
      expect(grown).toBeLessThan(128);
    },
  );
});
