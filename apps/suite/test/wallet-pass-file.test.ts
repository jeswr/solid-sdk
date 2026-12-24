// AUTHORED-BY Claude Opus 5.6
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isPassFile, readPassFile } from "@/apps/wallet/lib/pass-file";

const zip = (files: Record<string, Uint8Array>) => new Blob([zipSync(files) as BlobPart]);
const packed = (pass: unknown, extra: Record<string, Uint8Array> = {}) =>
  zipSync({ "pass.json": strToU8(JSON.stringify(pass)), ...extra });
const read = async (pass: unknown, extra?: Record<string, Uint8Array>, languages = ["en-GB"]) =>
  (await readPassFile(new Blob([packed(pass, extra) as BlobPart]), languages))[0];
const utf16 = (text: string, big = false) => {
  const units = [0xfeff, ...[...text].map((sign) => sign.charCodeAt(0))];
  return new Uint8Array(
    units.flatMap((unit) => (big ? [unit >> 8, unit & 255] : [unit & 255, unit >> 8])),
  );
};

const flight = {
  formatVersion: 1,
  organizationName: "Example Air",
  description: "Boarding pass",
  relevantDate: "2027-01-18T14:35+00:00",
  barcodes: [
    { format: "PKBarcodeFormatFuture", message: "x" },
    { format: "PKBarcodeFormatAztec", message: " M1 spaces kept ", messageEncoding: "iso-8859-1" },
  ],
  boardingPass: {
    transitType: "PKTransitTypeAir",
    headerFields: [{ key: "gate", label: "Gate", value: "B12" }],
    primaryFields: [
      { key: "origin", label: "London Heathrow", value: "LHR" },
      { key: "destination", label: "Lisbon", value: "LIS" },
    ],
    secondaryFields: [{ key: "passenger", label: "Passenger", value: "Alice Wilder" }],
    auxiliaryFields: [
      {
        key: "departs",
        label: "Departs",
        value: "2027-01-18T14:35+00:00",
        timeStyle: "PKDateStyleShort",
        dateStyle: "PKDateStyleNone",
      },
      { key: "seat", label: "Seat", value: "12A" },
    ],
    backFields: [
      { key: "bookingRef", label: "", value: "QX7RTP" },
      { key: "terms", label: "Terms", value: "Long terms nobody reads" },
    ],
  },
};

describe("pass files", () => {
  it("knows one by its name or its type", () => {
    expect(isPassFile({ name: "Boarding.PKPASS", type: "" })).toBe(true);
    expect(isPassFile({ name: "all.pkpasses", type: "" })).toBe(true);
    expect(isPassFile({ name: "x", type: "application/vnd.apple.pkpass" })).toBe(true);
    expect(isPassFile({ name: "card.json", type: "application/json" })).toBe(false);
  });
  it("fills in a boarding pass, with its code exactly as it is", async () => {
    expect(await read(flight)).toEqual({
      type: "ticket",
      name: "London Heathrow to Lisbon",
      identifier: "QX7RTP",
      issuer: "Example Air",
      holder: "Alice Wilder",
      date: "2027-01-18",
      notes: "Gate: B12\nDeparts: 14:35\nSeat: 12A",
      code: "aztecCode: M1 spaces kept ",
      codeLeftOut: false,
      voided: false,
    });
  });
  it("names places by what is written when the label only says the direction", async () => {
    const pass = structuredClone(flight);
    pass.boardingPass.primaryFields = [
      { key: "a", label: "From", value: "LHR" },
      { key: "b", label: "To", value: "Lisbon" },
    ];
    expect((await read(pass))?.name).toBe("LHR to Lisbon");
  });
  it("takes an event's name, day and hour, and keeps the day of the place it is in", async () => {
    expect(
      await read({
        organizationName: "Old Hall",
        relevantDates: [{ startDate: "2027-02-05T00:30:00+13:00" }],
        voided: true,
        eventTicket: {
          primaryFields: [{ key: "name", label: "Event", value: "Winter concert" }],
          secondaryFields: [
            { key: "where", value: "Main room" },
            { key: "price", label: "Price", value: 12.5, currencyCode: "GBP" },
            { key: "empty", label: "Empty", value: "" },
          ],
        },
      }),
    ).toEqual({
      type: "ticket",
      name: "Winter concert",
      issuer: "Old Hall",
      date: "2027-02-05",
      notes: "Time: 00:30\nMain room\nPrice: 12.5 GBP",
      codeLeftOut: false,
      voided: true,
    });
  });
  it("finds a ticket's day among its fields when the pass gives no other", async () => {
    const eventTicket = {
      primaryFields: [{ key: "event", label: "Event", value: "Play" }],
      auxiliaryFields: [
        { key: "d", label: "Date", value: "2027-03-04T19:30Z", dateStyle: "PKDateStyleMedium" },
      ],
    };
    expect(await read({ eventTicket })).toMatchObject({
      date: "2027-03-04",
      notes: "Date: 2027-03-04 19:30",
    });
    expect(await read({ eventTicket: {} })).toMatchObject({
      name: "Pass",
      date: undefined,
      notes: undefined,
    });
  });
  it("takes a shop's card with the number under its barcode and the day it runs out", async () => {
    expect(
      await read({
        organizationName: "Green Lane Market",
        expirationDate: "2028-01-31T23:59:59Z",
        barcode: { format: "PKBarcodeFormatCode128", message: "0195", altText: "2633 0195" },
        storeCard: { primaryFields: [{ key: "points", label: "Points", value: 340 }] },
      }),
    ).toMatchObject({
      type: "loyalty",
      name: "Green Lane Market",
      identifier: "2633 0195",
      date: "2028-01-31",
      code: "barcode128:0195",
      notes: "Points: 340",
    });
  });
  it("prefers a number the pass names, then one its code is", async () => {
    const generic = { backFields: [{ key: "memberNumber", label: "", value: "M-77" }] };
    const barcode = { format: "PKBarcodeFormatQR", message: "12345" };
    expect(await read({ description: "Gym pass", generic, barcode })).toMatchObject({
      type: "other",
      name: "Gym pass",
      identifier: "M-77",
    });
    expect(await read({ logoText: "Gym", generic: {}, barcode })).toMatchObject({
      name: "Gym",
      identifier: "12345",
    });
    expect(
      (await read({ generic: {}, barcode: { ...barcode, message: "https://a.example/" } }))
        ?.identifier,
    ).toBeUndefined();
  });
  it("says so when the code can't be kept", async () => {
    const storeCard = {};
    const hidden = { format: "PKBarcodeFormatQR", message: "a\u001db" };
    for (const pass of [
      { storeCard, barcode: hidden },
      { storeCard, barcodes: [{ format: "PKBarcodeFormatFuture", message: "x" }] },
      { storeCard, barcode: { format: "PKBarcodeFormatQR" } },
    ])
      expect(await read(pass)).toMatchObject({ code: undefined, codeLeftOut: true });
  });
  it("reads a translated pass in the person's language, else in English", async () => {
    const pass = {
      organizationName: "org",
      description: "gym\n",
      generic: { headerFields: [{ key: "l", label: "level", value: "gold" }] },
    };
    const extra = {
      "de.lproj/pass.strings": utf16('"level" = "Stufe";\n"gold" = "Go\\"ld";\n"org" = "Verein";'),
      "pt_BR.lproj/pass.strings": utf16('"level" = "Nível";', true),
      "en.lproj/pass.strings": strToU8('"level" = "Level"; "gym" = "Gym\\nclub";'),
    };
    expect(await read(pass, extra, ["de-AT"])).toMatchObject({
      issuer: "Verein",
      notes: 'Stufe: Go"ld',
    });
    expect((await read(pass, extra, ["pt-BR"]))?.notes).toBe("Nível: gold");
    expect(await read(pass, extra, ["fr"])).toMatchObject({
      name: "Gym\nclub",
      notes: "Level: gold",
    });
  });
  it("opens each pass of a bundle", async () => {
    const other = { ...flight, organizationName: "Second Air" };
    const passes = await readPassFile(
      zip({ "1.pkpass": packed(flight), "2.pkpass": packed(other), "readme.txt": strToU8("x") }),
      [],
    );
    expect(passes.map(({ issuer }) => issuer)).toEqual(["Example Air", "Second Air"]);
  });
  it("refuses what isn't a pass", async () => {
    const bad = "isn't a pass file Wallet can read";
    await expect(readPassFile(new Blob(["hello"]))).rejects.toThrow(bad);
    await expect(readPassFile(zip({ "a.txt": strToU8("x") }))).rejects.toThrow(bad);
    await expect(readPassFile(zip({ "pass.json": strToU8("{") }))).rejects.toThrow(bad);
    await expect(readPassFile(zip({ "pass.json": strToU8("[]") }))).rejects.toThrow(bad);
    await expect(readPassFile(zip({ "a.pkpass": zipSync({}) }))).rejects.toThrow(bad);
    await expect(readPassFile(zip({ "pass.json": new Uint8Array(1_100_000) }))).rejects.toThrow(
      bad,
    );
    await expect(readPassFile(new Blob([new Uint8Array(10_485_761)]))).rejects.toThrow("too large");
  });
  it("takes a pass of a style it doesn't know for something else", async () => {
    expect(await read({ description: "Locker key", organizationName: "Baths" })).toMatchObject({
      type: "other",
      name: "Locker key",
      issuer: "Baths",
    });
  });
  it("finds a journey's day in what the pass says about it to a phone", async () => {
    const { relevantDate: _, ...rest } = flight;
    expect(
      await read({ ...rest, semantics: { originalDepartureDate: "2027-02-03T09:10+01:00" } }),
    ).toMatchObject({ date: "2027-02-03" });
  });
});
