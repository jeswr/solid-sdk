// AUTHORED-BY Claude Opus 5.6
import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { ExportFileError, exportChunks } from "../src/apps/health/lib/browser/apple-export";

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
