// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { zipSync } from "fflate";
import { expect, it } from "vitest";
import {
  ExportFileError,
  exportChunks,
  openAppleExport,
} from "../src/apps/health/lib/browser/apple-export";
import { MAX_HEALTH_BODY_BYTES } from "../src/apps/health/lib/model";

const text = (value: string) => new TextEncoder().encode(value);
const XML = `<HealthData>${"<Record/>".repeat(200_000)}é</HealthData>`;
const read = async (bytes: Uint8Array<ArrayBuffer>, name = "export.zip") =>
  (await Array.fromAsync(exportChunks(new File([bytes], name)))).join("");
const zip = (level: 0 | 6 = 6) =>
  zipSync(
    {
      "apple_health_export/workout-routes/route_1.gpx": text("<gpx/>"),
      "apple_health_export/export_cda.xml": text("x".repeat(XML.length * 2)),
      // A phone in another language gives the export another name.
      "apple_health_export/Exportieren.xml": text(XML),
      "apple_health_export/small.xml": text("<other/>"),
    },
    { level },
  ) as Uint8Array<ArrayBuffer>;
const only = (name: string, content: string) =>
  zipSync({ [name]: text(content) }) as Uint8Array<ArrayBuffer>;
/** A ZIP with other bytes, `at` so far after the last place where `find`, a signature, is. */
function altered(find: number, at: number, value: number, size: 2 | 4 = 4) {
  const bytes = only("export.xml", XML);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let place = bytes.length - 4;
  while (view.getUint32(place, true) !== find) place--;
  if (size === 4) view.setUint32(place + at, value, true);
  else view.setUint16(place + at, value, true);
  return bytes;
}
const END = 0x06054b50;
const ENTRY = 0x02014b50;
const FILE = 0x04034b50;

const GPX = '<gpx><trk><trkseg><trkpt lat="48" lon="1"/></trkseg></trk></gpx>';
const routePath = "/workout-routes/run.gpx";
const archive = (entries: Record<string, Uint8Array>, level: 0 | 6 = 6) =>
  zipSync(
    { "apple/export.xml": text("<HealthData/>"), ...entries },
    { level },
  ) as Uint8Array<ArrayBuffer>;
const opened = (bytes: Uint8Array<ArrayBuffer>) => openAppleExport(new File([bytes], "export.zip"));
const damage = (
  bytes: Uint8Array<ArrayBuffer>,
  signature: number,
  offset: number,
  value: number,
  size: 2 | 4 = 4,
) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = bytes.length - 4;
  while (view.getUint32(at, true) !== signature) at--;
  if (size === 4) view.setUint32(at + offset, value, true);
  else view.setUint16(at + offset, value, true);
  return bytes;
};
it.each([
  0, 6,
] as const)("lists lazy, repeatable route readers for safe, unique suffixes, compression %i", async (level) => {
  const bytes = archive(
    {
      [`parent/apple${routePath}`]: text(GPX),
      "workout-routes/résumé.GPX": text("accent"),
      "workout-routes/extra/bad.gpx": text("x"),
      "apple/../workout-routes/traversal.gpx": text("x"),
      "apple/workout-routes/../bad.gpx": text("x"),
      "apple/workout-routes/..\\other.gpx": text("x"),
      "apple/workout-routes/..%2fbad.gpx": text("x"),
      "apple/workout-routes/wrong.xml.gpx.txt": text("x"),
      "apple/workout-routes/duplicate.gpx": text("a"),
      "other/workout-routes/duplicate.gpx": text("b"),
      "third/workout-routes/duplicate.gpx": text("c"),
      "other/routes/missing.gpx": text("x"),
    },
    level,
  );
  const files = await opened(bytes);
  expect([...(files.routes?.keys() ?? [])]).toEqual([routePath, "/workout-routes/résumé.GPX"]);
  const route = files.routes?.get(routePath);
  expect(route?.size).toBe(text(GPX).length);
  expect(await route?.read()).toBe(GPX);
  expect(await route?.read()).toBe(GPX);
  expect(await files.routes?.get("/workout-routes/résumé.GPX")?.read()).toBe("accent");
  expect((await Array.fromAsync(files.chunks())).join("")).toBe("<HealthData/>");
  expect((await openAppleExport(new File(["<HealthData/>"], "export.xml"))).routes).toBeUndefined();
});
it.each([
  [ENTRY, 24, 0xffffffff, 4],
  [ENTRY, 20, 0xffffffff, 4],
  [ENTRY, 42, 0xffffffff, 4],
  [ENTRY, 16, 0, 4],
  [ENTRY, 24, 3, 4],
  [ENTRY, 10, 7, 2],
  [ENTRY, 8, 1, 2],
  [FILE, 0, 7, 4],
  [FILE, 8, 7, 2],
  [FILE, 30, 0, 2],
  [FILE, 28, 65535, 2],
] as const)("doesn't open a damaged or ZIP64 route until asked (%i, %i)", async (sig, offset, value, size) => {
  const bytes = damage(archive({ [`apple${routePath}`]: text(GPX) }), sig, offset, value, size);
  const files = await opened(bytes);
  expect((await Array.fromAsync(files.chunks())).join("")).toBe("<HealthData/>");
  await expect(files.routes?.get(routePath)?.read()).rejects.toThrow();
});
it("counts unpacked bytes even when a route claims to fit", async () => {
  const bytes = archive({ [`apple${routePath}`]: new Uint8Array(MAX_HEALTH_BODY_BYTES + 1) });
  const files = await opened(damage(bytes, ENTRY, 24, 10));
  await expect(files.routes?.get(routePath)?.read()).rejects.toThrow("too large");
});
it("rejects a ZIP64 directory count", async () => {
  await expect(opened(damage(archive({}), END, 10, 0xffff, 2))).rejects.toThrow("too large");
});
it.each([1, 3])("rejects a two-file ZIP that claims to have %i entries", async (count) => {
  const bytes = archive({ [`apple${routePath}`]: text(GPX) });
  damage(bytes, END, 8, count, 2);
  damage(bytes, END, 10, count, 2);
  await expect(opened(bytes)).rejects.toThrow("Couldn't read");
});
it("rejects a split ZIP or a directory overlapping the end record before offering routes", async () => {
  await expect(opened(damage(archive({}), END, 4, 1, 2))).rejects.toThrow("Couldn't read");
  await expect(opened(damage(archive({}), END, 16, 0x7fffffff))).rejects.toThrow("Couldn't read");
});

it("reads export.xml in bounded chunks", async () => {
  const chunks = await Array.fromAsync(exportChunks(new File([XML], "export.xml")));
  expect(chunks.join("")).toBe(XML);
  expect(Math.max(...chunks.map(({ length }) => length))).toBeLessThanOrEqual(16_384);
});
it("lets the page go on while it reads a large file", async () => {
  let turns = 0;
  const timer = setInterval(() => turns++, 0);
  for await (const _ of exportChunks(new File([zip()], "export.zip")));
  clearInterval(timer);
  expect(turns).toBeGreaterThan(0);
});
// The size was that of the ZIP, whose routes are never read, so the bar stopped short of the end.
it.each([
  ["export.zip", () => zip(6)],
  ["export.zip", () => zip(0)],
  ["export.xml", () => text(XML)],
] as const)("tells how much of the export in %s has been read, up to all of it", async (name, bytes) => {
  const seen: [number, number][] = [];
  const file = new File([bytes()], name);
  for await (const _ of exportChunks(file, (read, size) => seen.push([read, size])));
  const [first, last] = [seen[0], seen.at(-1)];
  expect(first?.[0]).toBe(0);
  expect(last?.[0]).toBe(last?.[1]);
  expect(first?.[1]).toBe(last?.[1]);
  expect(last?.[1]).toBeGreaterThan(0);
  if (name.endsWith("zip")) expect(last?.[1]).toBeLessThan(file.size);
  else expect(last?.[1]).toBe(file.size);
});
it.each([0, 6] as const)("finds the export in a ZIP packed at level %i", async (level) => {
  expect(await read(zip(level), "EXPORT.ZIP")).toBe(XML);
});
it.each([
  ["no ZIP", text("zip"), "Couldn't read"],
  ["a longer file that is no ZIP", text("z".repeat(70_000)), "Couldn't read"],
  ["a ZIP of something else", only("notes.txt", "Hello"), "no Apple Health export"],
  ["clinical documents alone", only("export_cda.xml", "<a/>"), "no Apple Health export"],
  ["a list elsewhere", altered(END, 16, 0xffffffff), "too large"],
  ["a list that is too long", altered(END, 12, 0x7fffffff), "too large"],
  ["a list that isn't one", altered(ENTRY, 0, 7), "Couldn't read"],
  ["a name past the end", altered(ENTRY, 28, 0xffff, 2), "Couldn't read"],
  ["an export of 4 GB or more", altered(ENTRY, 24, 0xffffffff), "too large"],
  ["an export in no known packing", altered(ENTRY, 10, 99, 2), "Couldn't read"],
  ["an export that isn't where the list says", altered(FILE, 0, 7), "Couldn't read"],
  ["an export past the end", altered(ENTRY, 42, 0x7fffffff), "Couldn't read"],
])("says what is wrong with %s", async (_, bytes, message) => {
  const failure = await read(bytes).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ExportFileError);
  expect((failure as Error).message).toContain(message);
});
