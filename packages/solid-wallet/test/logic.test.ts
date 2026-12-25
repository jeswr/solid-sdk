// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import model from "../src/generated/model.js";
import {
  expiryStatus,
  filterItems,
  groupItems,
  ITEM_KINDS,
  inputDate,
  KIND_LABELS,
  sortItems,
  type WalletItemData,
  walletItem,
} from "../src/index.js";

const today = new Date("2026-11-11T23:59:00Z");
const item: WalletItemData = { name: "Example", kind: "passport", created: today, modified: today };
describe("expiry status", () => {
  it.each([
    [undefined, "no-expiry"],
    ["2026-11-10", "expired"],
    ["2026-11-11", "expiring-soon"],
    ["2026-12-11", "expiring-soon"],
    ["2026-12-12", "valid"],
  ])("classifies %s inclusively", (date, status) =>
    expect(expiryStatus({ expires: date ? new Date(date) : undefined }, today)).toBe(status));
  it("uses UTC calendar days and configurable windows", () => {
    expect(expiryStatus({ expires: new Date("2026-11-12") }, today, 0)).toBe("valid");
    expect(expiryStatus({ expires: new Date("2026-11-11") }, today, 0)).toBe("expiring-soon");
  });
  it.each([-1, 0.1, Infinity, NaN])("refuses a bad window %s", (days) =>
    expect(() => expiryStatus({}, today, days)).toThrow());
  it("rejects invalid dates even without expiry", () => {
    expect(() => expiryStatus({}, new Date(NaN))).toThrow();
    expect(() => expiryStatus({ expires: new Date(NaN) }, today)).toThrow();
  });
});
it("sorts without mutating, favours favourites, sorts missing dates last and groups in enum order", () => {
  const entries = [
    { ...item, name: "Zulu" },
    { ...item, name: "Birch", kind: "insurance" as const, favourite: true },
    { ...item, name: "Ash", expires: new Date("2026-11-12") },
    { ...item, name: "Early", expires: new Date("2026-11-11") },
  ];
  expect(sortItems(entries).map((x) => x.name)).toEqual(["Birch", "Ash", "Early", "Zulu"]);
  expect(sortItems(entries, "expiry").map((x) => x.name)).toEqual([
    "Early",
    "Ash",
    "Birch",
    "Zulu",
  ]);
  expect(entries[0]?.name).toBe("Zulu");
  expect(groupItems(entries).map((x) => x.kind)).toEqual(["passport", "insurance"]);
  expect(groupItems([])).toEqual([]);
});
it("searches all display fields case-insensitively and combines the kind filter", () => {
  const entry = {
    ...item,
    identifier: "DEMO42",
    issuerName: "Meadow",
    holderName: "Rowan",
    notes: "Course",
    tags: ["Travel"],
  };
  for (const query of ["demo42", "meAdOw", "ROWAN", "course", "travel", " exAMple ", ""])
    expect(filterItems([entry], query)).toEqual([entry]);
  expect(filterItems([entry], "", "insurance")).toEqual([]);
  expect(filterItems([item], "missing")).toEqual([]);
});
it("validates calendar input including leap years and year zero", () => {
  expect(inputDate("")).toBeUndefined();
  expect(inputDate("2024-02-29")?.toISOString()).toBe("2024-02-29T00:00:00.000Z");
  for (const invalid of [
    "2026-02-29",
    "2026-13-01",
    "2026-04-31",
    "2026-01-00",
    "not-a-date",
    "2026-1-01",
  ])
    expect(() => inputDate(invalid)).toThrow();
});
it("round trips every generated field and all kinds, with date-only datatypes", async () => {
  for (const kind of ITEM_KINDS) {
    const data = {
      ...item,
      kind,
      identifier: "TEST-42",
      code: "qrCode:TEST-42:é",
      position: 3,
      issuerName: "Fictional issuer",
      holderName: "Rowan",
      validFrom: new Date("2026-01-01"),
      expires: new Date("2027-01-01"),
      file: "https://pod.example/wallet/files/one",
      credential: "https://pod.example/wallet/credentials/one",
      notes: "Notes <not markup>",
      tags: ["travel", "sample"],
      favourite: true,
    };
    const url = "https://pod.example/wallet/item.ttl";
    const ttl = await walletItem.serialize(url, data);
    expect(await walletItem.parseDocument(url, ttl, "text/turtle")).toEqual({
      ...data,
      tags: ["sample", "travel"],
    });
  }
  expect(() => walletItem.subject("relative.ttl")).toThrow();
  expect(
    await walletItem.parseDocument("https://pod.example/no.ttl", "", "text/turtle"),
  ).toBeUndefined();
});

it("preserves early years when comparing calendar days", () => {
  expect(inputDate("0000-01-01")?.getUTCFullYear()).toBe(0);
  expect(
    expiryStatus(
      { expires: new Date("0100-01-01T00:00:00Z") },
      new Date("0099-12-31T23:00:00Z"),
      1,
    ),
  ).toBe("expiring-soon");
});

const kindFile = (kind: string) => `
  @prefix schema: <https://schema.org/> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
  <#it> a schema:DigitalDocument ; schema:name "Example" ;
    <https://jeswr.org/ns/wallet#itemKind> "${kind}" ;
    dct:created "2026-11-11T00:00:00Z"^^xsd:dateTime ;
    dct:modified "2026-11-11T00:00:00Z"^^xsd:dateTime .`;
const readKind = async (kind: string) =>
  (
    await walletItem.parseDocument(
      "https://pod.example/wallet/a.ttl",
      kindFile(kind),
      "text/turtle",
    )
  )?.kind;
it("offers and labels exactly the kinds of the model", () => {
  const [entity] = model.manifest.entities;
  const fields = entity && "fields" in entity ? entity.fields : [];
  expect(fields.find(({ name }) => name === "kind")?.in).toEqual([...ITEM_KINDS]);
  expect(Object.keys(KIND_LABELS)).toEqual([...ITEM_KINDS]);
});
it.each([
  "passport",
  "identity-card",
  "driving-licence",
  "residence-permit",
  "insurance",
  "membership",
  "ticket",
  "vaccination",
  "certificate",
  "verifiable-credential",
  "other",
])("still reads a stored %s", async (kind) => expect(await readKind(kind)).toBe(kind));
it.each(["loyalty-card", "library-card", "health-card"])("reads a stored %s", async (kind) =>
  expect(await readKind(kind)).toBe(kind));
it("groups card kinds next to the documents they are like", () => {
  const kinds = ["library-card", "loyalty-card", "membership", "health-card", "insurance"] as const;
  expect(groupItems(kinds.map((kind) => ({ ...item, kind }))).map(({ kind }) => kind)).toEqual([
    "insurance",
    "health-card",
    "membership",
    "loyalty-card",
    "library-card",
  ]);
});
// An app from before a kind was added meets it like this.
it("doesn't read an item of a kind it doesn't know", async () =>
  expect(await readKind("gift-card")).toBeUndefined());
