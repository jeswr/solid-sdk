// AUTHORED-BY Claude Fable 5.2
/** Activity file edges: hostile archives, tampered stored state, text-only hosts, malformed
 * XML structure and uncommon FIT base types. Synthetic tracks only. */
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  END,
  FIT_EPOCH,
  FIT_START,
  FitEncoder,
  GARMIN_TCX,
  S32,
  START,
  STRAVA_GPX,
  semi,
  U8,
  U16,
  U32,
} from "../../test/activity-fixtures.js";
import { type ImportFile, runFileImport } from "../core/file-import.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  fileImport,
  memoryFile,
  ownerOnlyFixtureChecks,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import { SCHEMA } from "../core/vocab.js";
import { activityFilesAdapter, createActivityFilesAdapter } from "./file-adapter.js";
import { fitActivities } from "./fit.js";
import { ActivityBudget, numeric, sport, timestamp } from "./model.js";
import { xmlActivities } from "./xml.js";

const encoder = new TextEncoder();
type Pod = ReturnType<typeof createMemoryPod>;
function streamed(bytes: Uint8Array, name = "export.bin", slice = true): ImportFile {
  const stream = (data: Uint8Array) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        if (data.length) controller.enqueue(data);
        controller.close();
      },
    });
  return {
    name,
    type: "",
    size: bytes.length,
    text: async () => {
      throw new Error("Do not decode binary through text().");
    },
    stream: () => stream(bytes),
    ...(slice && {
      slice: (start: number, end: number) => ({ stream: () => stream(bytes.subarray(start, end)) }),
    }),
  };
}
const docs = (pod: Pod) => pod.urls().filter((u) => /\/activities\/[a-f0-9]{64}\.ttl$/.test(u));
const line = (pod: Pod) =>
  [...pod.dataset(docs(pod)[0] as string)]
    .filter((q) => q.predicate.value === `${SCHEMA}line`)
    .map((q) => q.object.value);
const gpx = encoder.encode(STRAVA_GPX);
const shifted = (hours: number) =>
  encoder.encode(
    STRAVA_GPX.replaceAll("2026-06-01T06", `2026-06-01T${String(6 + hours).padStart(2, "0")}`),
  );

describe("activity archives", () => {
  it("ignores directory entries", async () => {
    const zip = zipSync({ "tracks/": new Uint8Array(0), "tracks/run.gpx": gpx });
    const { pod, report } = await fileImport(activityFilesAdapter, streamed(zip, "a.zip"));
    expect(report.warnings).toEqual([]);
    expect(report.skipped ?? 0).toBe(0);
    expect(docs(pod)).toHaveLength(1);
  });
  it("reads an archive through its ranged port while a cancellation signal is attached", async () => {
    const pod = createMemoryPod();
    const zip = zipSync({ "run.gpx": gpx });
    const file = streamed(zip, "a.zip");
    const ranges: [number, number][] = [];
    const report = await runFileImport({
      adapter: activityFilesAdapter,
      file: {
        ...file,
        slice: (start, end) => {
          ranges.push([start, end]);
          return (file.slice as NonNullable<ImportFile["slice"]>)(start, end);
        },
      },
      signal: new AbortController().signal,
      podWriter: createFetchPodWriter({
        ...ownerOnlyFixtureChecks,
        adapterId: "activity-files",
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: pod.fetch,
      }),
    });
    expect(report.warnings).toEqual([]);
    expect(docs(pod)).toHaveLength(1);
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges.every(([start, end]) => start >= 0 && end <= zip.length)).toBe(true);
  });
  it("refuses an entry nested 17 levels deep and imports the rest", async () => {
    const zip = zipSync({ [`${"d/".repeat(16)}run.gpx`]: gpx, "ok/run.gpx": shifted(2) });
    const { pod, report } = await fileImport(activityFilesAdapter, streamed(zip, "a.zip"));
    expect(report.warnings).toEqual(["unsafe-archive-path"]);
    expect(report.skipped).toBe(1);
    expect(docs(pod)).toHaveLength(1);
  });
  it("skips entries once the activity cap is spent", async () => {
    const zip = zipSync({ "a.gpx": gpx, "b.gpx": shifted(2), "c.gpx": shifted(4) });
    const { pod, report } = await fileImport(
      createActivityFilesAdapter({ activities: 1 }),
      streamed(zip, "a.zip"),
    );
    expect(report.warnings).toEqual(["archive-work-cap-exceeded"]);
    expect(report.skipped).toBe(2);
    expect(docs(pod)).toHaveLength(1);
  });
  it("skips an entry whose declared size exceeds what is left of the archive budget", async () => {
    const padded = (bytes: Uint8Array) =>
      encoder.encode(
        new TextDecoder().decode(bytes).replace("<trk>", `${" ".repeat(50_000)}<trk>`),
      );
    const zip = zipSync({ "a.gpx": padded(gpx), "b.gpx": padded(shifted(2)) });
    expect(zip.length).toBeLessThan(60_000);
    const { pod, report } = await fileImport(
      createActivityFilesAdapter({ totalBytes: 60_000 }),
      streamed(zip, "a.zip"),
    );
    expect(report.warnings).toEqual(["archive-entry-skipped"]);
    expect(report.skipped).toBe(1);
    expect(docs(pod)).toHaveLength(1);
  });
  it("stops at an entry that inflates past its declared size and the archive budget", async () => {
    const padded = encoder.encode(STRAVA_GPX.replace("<trk>", `${" ".repeat(200_000)}<trk>`));
    const zip = zipSync({ "bomb.gpx": padded });
    expect(zip.length).toBeLessThan(4096);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Understate the uncompressed size in the local header and the central directory.
    view.setUint32(22, 1000, true);
    for (let i = 0; i < zip.length - 4; i++)
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 1000, true);
    const { pod, report } = await fileImport(
      createActivityFilesAdapter({ totalBytes: 4096 }),
      streamed(zip, "a.zip"),
    );
    expect(report.warnings).toEqual(["archive-byte-cap-exceeded"]);
    expect(report.skipped).toBe(1);
    expect(docs(pod)).toEqual([]);
  });
});

describe("Pod port failures", () => {
  const failing = (reason: unknown) => ({
    ...activityFilesAdapter,
    importFile: (file: ImportFile, ctx: Parameters<typeof activityFilesAdapter.importFile>[1]) =>
      activityFilesAdapter.importFile(file, { ...ctx, write: () => Promise.reject(reason) }),
  });
  it.each([
    ["a plain file", () => memoryFile("run.gpx", STRAVA_GPX)],
    ["an archive entry", () => streamed(zipSync({ "run.gpx": gpx }), "a.zip")],
  ])("fails the run when a write rejects with a non-Error reason in %s", async (_name, file) => {
    const pod = createMemoryPod();
    await expect(fileImport(failing("pod offline"), file(), { pod })).rejects.toBe("pod offline");
    expect(docs(pod)).toEqual([]);
  });
});

describe("constrained hosts and sizes", () => {
  it("bounds a text-only file by its declared size, then by its actual bytes", async () => {
    const adapter = createActivityFilesAdapter({ fileBytes: 64 });
    const textOnly = (size: number): ImportFile => ({
      name: "run.gpx",
      type: "",
      size,
      text: async () => STRAVA_GPX,
    });
    for (const size of [65, 1]) {
      const { pod, report } = await fileImport(adapter, textOnly(size));
      expect(report.warnings).toEqual(["file-byte-cap-exceeded"]);
      expect(docs(pod)).toEqual([]);
    }
  });
  it("reads a file shorter than a ZIP signature as an invalid activity file", async () => {
    for (const bytes of [new Uint8Array(0), encoder.encode("PK")]) {
      const { pod, report } = await fileImport(activityFilesAdapter, streamed(bytes));
      expect(report.warnings).toEqual(["invalid-activity-file"]);
      expect(docs(pod)).toEqual([]);
    }
  });
  it("keeps only the final point at a one-point track cap", async () => {
    const { pod } = await fileImport(
      createActivityFilesAdapter({ trackPoints: 1 }),
      memoryFile("run.gpx", STRAVA_GPX),
    );
    expect(line(pod)).toEqual(["51.501 -0.12"]);
  });
});

describe("tampered stored state", () => {
  const put = (pod: Pod, url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  const bucketOf = (pod: Pod) =>
    pod
      .urls()
      .find((u) => u.endsWith(`/indexes/${Math.floor(Date.parse(START) / 1000)}.ttl`)) as string;
  const many = Array.from({ length: 4097 }, (_, i) => `<urn:x:s> <${SCHEMA}name> "${i}" .`).join(
    "\n",
  );
  /** Import once, tamper with a stored document, re-import: the activity is skipped. */
  async function reimport(tamper: (pod: Pod) => Promise<string>) {
    const { pod } = await fileImport(activityFilesAdapter, memoryFile("a.gpx", STRAVA_GPX));
    const url = await tamper(pod);
    const before = pod.get(url);
    const { report } = await fileImport(activityFilesAdapter, memoryFile("a.gpx", STRAVA_GPX), {
      pod,
    });
    expect(report.warnings).toEqual(["activity-import-failed"]);
    expect(report.skipped).toBe(1);
    expect(pod.get(url)).toBe(before);
    return pod;
  }
  it("refuses an oversized deduplication bucket", async () => {
    await reimport(async (pod) => {
      await put(pod, bucketOf(pod), many);
      return bucketOf(pod);
    });
  });
  /** Rewrite a stored document triple by triple; `object` returns a replacement or null. */
  async function rewrite(
    pod: Pod,
    url: string,
    object: (predicate: string) => string | null | undefined,
  ) {
    const body = [...pod.dataset(url)]
      .flatMap((q) => {
        const replaced = object(q.predicate.value);
        if (replaced === null) return [];
        const original =
          q.object.termType === "NamedNode"
            ? `<${q.object.value}>`
            : `"${q.object.value}"${"datatype" in q.object ? `^^<${q.object.datatype.value}>` : ""}`;
        return [`<${q.subject.value}> <${q.predicate.value}> ${replaced ?? original} .`];
      })
      .join("\n");
    await put(pod, url, body);
  }
  it("refuses a deduplication entry that points outside the activities container", async () => {
    const pod = await reimport(async (pod) => {
      await rewrite(pod, bucketOf(pod), (predicate) =>
        predicate === `${SCHEMA}mainEntity`
          ? "<https://elsewhere.example.test/activities/x.ttl#activity>"
          : undefined,
      );
      expect(pod.get(bucketOf(pod))).toContain("elsewhere.example.test");
      return bucketOf(pod);
    });
    expect(docs(pod)).toHaveLength(1);
  });
  it.each([
    ["no duration", null],
    ["a duration that is not plain seconds", '"P1M"'],
  ])("never merges into a deduplication entry with %s", async (_name, duration) => {
    const { pod } = await fileImport(activityFilesAdapter, memoryFile("a.gpx", STRAVA_GPX));
    const merged = await fileImport(activityFilesAdapter, memoryFile("a.tcx", GARMIN_TCX), {
      pod: (await fileImport(activityFilesAdapter, memoryFile("a.gpx", STRAVA_GPX))).pod,
    });
    // Untampered, the TCX of the same workout merges into the GPX activity.
    expect(docs(merged.pod)).toHaveLength(1);
    await rewrite(pod, bucketOf(pod), (predicate) =>
      predicate === `${SCHEMA}duration` ? duration : undefined,
    );
    await fileImport(activityFilesAdapter, memoryFile("a.tcx", GARMIN_TCX), { pod });
    expect(docs(pod)).toHaveLength(2);
  });
  it("refuses an oversized stored activity graph", async () => {
    await reimport(async (pod) => {
      const [url] = docs(pod) as [string];
      await put(pod, url, many);
      return url;
    });
  });
  it.each(["5000", "-1", "1.5"])("refuses a stored track count of %s", async (count) => {
    await reimport(async (pod) => {
      const [url] = docs(pod) as [string];
      await put(pod, url, `<${url}#track> <${SCHEMA}numberOfItems> ${count} .`);
      return url;
    });
  });
});

describe("activity XML structure", () => {
  async function drain(xml: string) {
    async function* chunks() {
      yield xml;
    }
    const activities = [];
    for await (const activity of xmlActivities(chunks(), new ActivityBudget()))
      activities.push(activity);
    return activities;
  }
  const tcx = (body: string) =>
    `<TrainingCenterDatabase><Activities>${body}</Activities></TrainingCenterDatabase>`;
  it.each([
    [
      "an unsupported GPX version",
      '<gpx version="2.0"><trk></trk></gpx>',
      "Unsupported GPX version.",
    ],
    [
      "a nested activity",
      tcx("<Activity><Activities><Activity></Activity></Activities></Activity>"),
      "Nested activity.",
    ],
    [
      "a nested trackpoint",
      '<gpx><trk><trkseg><trkpt lat="0" lon="0"><trkseg><trkpt lat="1" lon="1"></trkpt></trkseg></trkpt></trkseg></trk></gpx>',
      "Nested trackpoint.",
    ],
    [
      "a leaf value split by comments past 64 KiB",
      `<gpx><trk><name>${"x".repeat(40_000)}<!-- c -->${"x".repeat(40_000)}</name></trk></gpx>`,
      "Activity XML value limit exceeded.",
    ],
  ])("refuses %s", async (_name, xml, message) => {
    await expect(drain(xml)).rejects.toThrow(message);
  });
  it("starts a TCX activity whose trailing Id is unreadable at its earliest trackpoint", async () => {
    const point = (time: string) => `<Trackpoint><Time>${time}</Time></Trackpoint>`;
    const [activity] = await drain(
      tcx(
        `<Activity Sport="Running"><Lap StartTime="${START}"><Track>${point(END)}${point(START)}</Track></Lap><Id>not a time</Id></Activity>`,
      ),
    );
    expect(activity?.start).toBe(Date.parse(START));
    expect(activity?.duration).toBe((Date.parse(END) - Date.parse(START)) / 1000);
  });
  it("takes the maximum heart rate from lap summaries when no trackpoint has one", async () => {
    const lap = (max: number) =>
      `<Lap StartTime="${START}"><TotalTimeSeconds>30</TotalTimeSeconds><MaximumHeartRateBpm><Value>${max}</Value></MaximumHeartRateBpm></Lap>`;
    const [activity] = await drain(
      tcx(`<Activity Sport="Running">${lap(150)}${lap(171)}${lap(160)}</Activity>`),
    );
    expect(activity?.maxHr).toBe(171);
  });
  it("rejects a lap summary that ends after the supported range", async () => {
    const start = "2099-12-31T23:00:00Z";
    const budget = new ActivityBudget();
    async function* chunks() {
      yield tcx(
        `<Activity Sport="Running"><Id>${start}</Id><Lap StartTime="${start}"><TotalTimeSeconds>7200</TotalTimeSeconds></Lap></Activity>`,
      );
    }
    const activities = [];
    for await (const activity of xmlActivities(chunks(), budget)) activities.push(activity);
    expect(activities[0]?.invalid).toBe(true);
    expect([...budget.warnings]).toEqual(["activity-time-out-of-range"]);
  });
});

describe("value normalisation", () => {
  it.each([
    ["Hiking", "walking"],
    [" walk ", "walking"],
    ["Swim", "swimming"],
    ["swimming", "swimming"],
    ["", "workout"],
  ])("maps sport %j to %s", (raw, expected) => {
    expect(sport(raw)).toBe(expected);
  });
  it("drops out-of-range, non-numeric and blank numbers", () => {
    expect(numeric("90", -90, 90)).toBe(90);
    expect(numeric("90.0001", -90, 90)).toBeUndefined();
    expect(numeric("-1")).toBeUndefined();
    expect(numeric("1e13")).toBeUndefined();
    expect(numeric("12abc")).toBeUndefined();
    expect(numeric("  ")).toBeUndefined();
  });
  it("drops a well-shaped timestamp that names no real instant", () => {
    expect(timestamp(END)).toBe(Date.parse(END));
    expect(timestamp("2026-13-45T99:99:99Z")).toBeUndefined();
    expect(timestamp("2026-06-01 06:30:00Z")).toBeUndefined();
  });
});

describe("FIT base types and message order", () => {
  const parse = (bytes: Uint8Array) => fitActivities(bytes, new ActivityBudget());
  const position = [U32(253), S32(0), S32(1)];
  const at = (seconds: number) => ({ 253: FIT_START + seconds, 0: semi(1), 1: semi(2) });
  it("refuses an empty file", () => {
    expect(() => parse(new Uint8Array(0))).toThrow("Invalid FIT header.");
  });
  it("decodes enum, sint16, float32 and float64 fields", () => {
    const bytes = new FitEncoder()
      .definition(0, 20, [
        ...position,
        { id: 3, size: 1, type: 0 },
        { id: 13, size: 2, type: 131 },
        { id: 7, size: 4, type: 136 },
        { id: 4, size: 8, type: 137 },
      ])
      .data(0, { ...at(0), 3: 140, 13: -5, 7: 250.5, 4: 90 })
      .file();
    expect(parse(bytes)[0]?.track[0]).toMatchObject({
      hr: 140,
      temperature: -5,
      power: 250.5,
      cadence: 90,
    });
  });
  it("drops invalid sentinels and types it cannot read as a number", () => {
    const bytes = new FitEncoder()
      .definition(0, 20, [
        ...position,
        { id: 3, size: 1, type: 10 },
        { id: 13, size: 2, type: 131 },
        { id: 4, size: 8, type: 142 },
      ])
      .data(0, { ...at(0), 3: 0, 13: 32767 })
      .data(0, { ...at(1), 3: 5, 13: 20 })
      .file();
    const [activity] = parse(bytes);
    expect(activity?.track).toHaveLength(2);
    const [first, second] = activity?.track ?? [];
    expect([first?.hr, first?.temperature, first?.cadence]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect([second?.hr, second?.temperature, second?.cadence]).toEqual([5, 20, undefined]);
  });
  it("applies a late file_id to the activity already started", () => {
    const bytes = new FitEncoder()
      .definition(0, 20, position)
      .data(0, at(0))
      .definition(1, 0, [U8(0), U16(1), U16(2), U32(3)])
      .data(1, { 0: 4, 1: 1, 2: 100, 3: 77 })
      .data(0, at(60))
      .file();
    const [activity] = parse(bytes);
    expect(activity?.serial).toBe("77");
    expect(activity?.creator).toBe("1:100");
  });
  it("reads an unknown session sport as a generic workout", () => {
    const bytes = new FitEncoder()
      .definition(0, 18, [U32(253), U32(2), U8(5)])
      .data(0, { 253: FIT_START + 60, 2: FIT_START, 5: 99 })
      .file();
    expect(parse(bytes)[0]?.sport).toBe("workout");
  });
  it("keeps record-derived values when a session names only its end time", () => {
    const bytes = new FitEncoder()
      .definition(0, 20, position)
      .data(0, at(0))
      .definition(1, 18, [U32(253)])
      .data(1, { 253: FIT_START + 60 })
      .file();
    const [activity] = parse(bytes);
    expect(activity?.start).toBe(FIT_EPOCH + FIT_START * 1000);
    expect(activity?.sport).toBe("workout");
    expect(activity?.duration).toBe(60);
  });
});
