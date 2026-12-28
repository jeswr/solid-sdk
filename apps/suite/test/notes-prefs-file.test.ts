// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { serializeTurtle } from "@jeswr/solid-docs";
import type { DatasetCore } from "@rdfjs/types";
import { Store } from "n3";
import { expect, it } from "vitest";
import type { NoteLook } from "../src/apps/notes/lib/prefs/changes";
import { looksPrefixes, readLooks, withLooks } from "../src/apps/notes/lib/prefs/file";

const URL_ = "https://pod.example/settings/suite/notes.ttl";
const A = "https://pod.example/notes/a.ttl";
const B = "https://pod.example/notes/b.ttl";
const read = (text: string) => parseRdf(text, "text/turtle", { baseIRI: URL_ });
const look = (value: Partial<NoteLook> = {}): NoteLook => ({
  pinned: false,
  colour: "default",
  position: undefined,
  modified: Date.UTC(2026, 11, 25),
  ...value,
});
const write = (dataset: DatasetCore, looks: Record<string, NoteLook>) =>
  withLooks(dataset, URL_, new Map(Object.entries(looks)));

it("writes pins, colours and places with existing terms, and reads them back", async () => {
  const looks = {
    [A]: look({ pinned: true, colour: "red", position: "V" }),
    [B]: look({ position: "k" }),
  };
  const text = await serializeTurtle(write(new Store(), looks), looksPrefixes(URL_));
  expect(text).toContain("n:pinned a schema:ItemList;\n    schema:itemListElement n:n1.");
  expect(text).toContain(`schema:item <${A}>`);
  expect(text).toContain('dct:modified "2026-12-25T00:00:00.000Z"^^xsd:dateTime');
  expect(Object.fromEntries(readLooks(await read(text), URL_))).toEqual(looks);
});

it("does not change the document it was given, and takes entries out when nothing is left", () => {
  const first = write(new Store(), { [A]: look({ pinned: true, colour: "red", position: "V" }) });
  const size = first.size;
  const none = write(first, { [A]: look(), [B]: look() });
  expect(first.size).toBe(size);
  expect(readLooks(none, URL_).size).toBe(0);
  // Only what says that this is a settings file with a list is left.
  expect(none.size).toBe(2);
  const again = write(first, { [B]: look({ colour: "teal" }) });
  expect(readLooks(again, URL_).get(B)?.colour).toBe("teal");
  expect(readLooks(again, URL_).get(A)?.pinned).toBe(true);
});

it("keeps what someone else added", async () => {
  const dataset = await read(`
    @prefix schema: <https://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.
    <> dct:title "Mine"; <https://other.example/likes> 3.
    <#n2> a schema:ListItem; schema:item <${A}>; schema:color "magenta"; schema:position 10;
      schema:description "why"; dct:modified "last week".
    <#n3> schema:item <${B}>.
    [] a schema:ListItem; schema:item <${A}>.
    <#pinned> schema:itemListElement <#n2>, <#elsewhere>.
  `);
  expect([...readLooks(dataset, URL_)]).toEqual([[A, look({ modified: 0 })]]);
  // Another change leaves the colour and position it doesn't know.
  const text = await serializeTurtle(
    write(dataset, { [A]: look({ pinned: true }), [B]: look({ colour: "blue" }) }),
  );
  for (const kept of ["magenta", "why", "Mine", "likes", "elsewhere"]) expect(text).toContain(kept);
  const next = await read(text);
  expect(readLooks(next, URL_)).toEqual(
    new Map([
      [A, look({ pinned: true })],
      [B, look({ colour: "blue" })],
    ]),
  );
  const cleared = write(next, { [A]: look(), [B]: look() });
  expect([...cleared].map(({ object }) => object.value)).toContain("why");
  expect(readLooks(cleared, URL_).get(A)).toMatchObject({ pinned: false, colour: "default" });
  expect(readLooks(cleared, URL_).has(B)).toBe(false);
});

it("takes the later of two entries for one note", async () => {
  const dataset = await read(`
    @prefix schema: <https://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.
    <#a> a schema:ListItem; schema:item <${A}>; schema:color "red"; dct:modified "2026-12-02T00:00:00Z".
    <#b> a schema:ListItem; schema:item <${A}>; schema:color "blue"; dct:modified "2026-12-01T00:00:00Z".
  `);
  expect(readLooks(dataset, URL_).get(A)?.colour).toBe("red");
});
