// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it, vi } from "vitest";
import {
  duplicateContacts,
  exportContacts,
  fileLabels,
  type ImportRow,
  type ImportTarget,
  importContacts,
  previewVcards as previewFile,
} from "../src/apps/contacts/lib/import-export";
import type { ContactData } from "../src/apps/contacts/lib/model";
import { parseVCards } from "../src/apps/contacts/lib/vcard";

const card = (name: string, fields = "") =>
  `BEGIN:VCARD\r\nVERSION:4.0\r\nFN:${name}\r\n${fields}END:VCARD\r\n`;

const previewVcards = (...args: Parameters<typeof previewFile>) => previewFile(...args).rows;

describe("vCard preview and export", () => {
  it("finds exact email and phone duplicates without treating malformed or empty values as keys", () => {
    const book = [
      { name: "Mira", emails: ["mailto:MIRA@example.org"], phones: ["tel:+12025550123"] },
      { name: "bad", emails: ["bad"], phones: ["bad"] },
      { name: "empty" },
    ];
    expect(
      duplicateContacts(
        { name: "a", emails: ["mira@example.org", "bad"], phones: ["bad"] },
        book,
      ).map((person) => person.name),
    ).toEqual(["Mira"]);
    expect(
      duplicateContacts({ name: "a", phones: ["+1 (202) 555-0123"] }, book).map(
        (person) => person.name,
      ),
    ).toEqual(["Mira"]);
    expect(duplicateContacts({ name: "a", phones: ["+12025550123"] }, book, false)).toEqual([]);
    expect(duplicateContacts({ name: "a" }, book)).toEqual([]);
  });
  it("defaults existing and in-batch duplicates to unchecked, preserving organisation and notes", () => {
    const rows = previewVcards(
      card("Copy", "EMAIL:mira@example.org\r\n") +
        card(
          "New",
          "EMAIL;TYPE=work:new@example.org\r\nTEL;TYPE=cell;VALUE=uri:tel:+12025550124\r\nORG:Acme;Team\r\nNOTE:Hello\r\nBDAY:20000101\r\n",
        ) +
        card("Copy new", "EMAIL:new@example.org\r\n"),
      [{ name: "Mira", emails: ["mailto:mira@example.org"] }],
    );
    expect(rows.map((row) => row.include)).toEqual([false, true, false]);
    expect(rows[0]?.duplicates).toEqual(["Mira"]);
    expect(rows[1]?.data).toMatchObject({
      organization: "Acme; Team",
      note: "Hello",
      phones: ["tel:+12025550124"],
      birthday: "2000-01-01",
    });
    // The typed email and phone; the birthday is now saved (sst-4b1z).
    expect(rows[1]?.warnings).toHaveLength(1);
    expect(rows[2]?.duplicates).toEqual(["New"]);
  });
  it("handles optional fields, left-out values, malformed envelopes and empty files", () => {
    const rows = previewVcards(
      card("Just a name") + card("Invalid", "EMAIL:bad\r\nTEL:bad\r\n"),
      [],
    );
    expect(rows[0]).toMatchObject({ include: true, warnings: [], data: { name: "Just a name" } });
    expect(rows[1]).toMatchObject({
      include: true,
      data: { name: "Invalid", emails: [], phones: [] },
    });
    expect(rows[1]?.warnings).toEqual([
      "Can't be saved here, so left out: email bad, phone bad. Keep the original file.",
    ]);
    expect(previewVcards(card(""), [])[0]).toMatchObject({
      valid: false,
      include: false,
      warnings: ["Enter a name or an organisation."],
    });
    expect(() => previewVcards("", [])).toThrow("No contacts");
    expect(() => previewVcards("BEGIN:VCARD", [])).toThrow();
  });
  it.each([
    "BDAY:--0101\r\n",
    "BDAY:20000230\r\n",
    "PHOTO:http://example.org/photo.jpg\r\n",
    "TITLE:Captain\r\n",
  ])("warns about unrepresentable source fields: %s", (fields) => {
    expect(previewVcards(card("Person", fields), [])[0]?.warnings).toHaveLength(1);
  });
  it("keeps a full-date birthday and an https photo, and exports them as vCard 4 (sst-4b1z)", () => {
    const [basic, extended, timed] = previewVcards(
      card("Basic", "BDAY:19900421\r\nPHOTO:https://example.org/p.jpg\r\n") +
        card("Extended", "BDAY;VALUE=date:1990-04-21\r\n") +
        card("Timed", "BDAY:19900421T103000Z\r\n"),
      [],
    );
    expect(basic).toMatchObject({
      include: true,
      warnings: [],
      data: { birthday: "1990-04-21", photo: "https://example.org/p.jpg" },
    });
    expect(extended?.data.birthday).toBe("1990-04-21");
    expect(timed?.data.birthday).toBe("1990-04-21");
    const text = exportContacts([
      { name: "Dated", birthday: "1990-04-21", photo: "https://example.org/p.jpg" },
    ]);
    expect(text).toContain("BDAY:19900421\r\n");
    expect(text).toContain("PHOTO;VALUE=URI:https://example.org/p.jpg\r\n");
    expect(parseVCards(text)[0]).toMatchObject({
      bday: "19900421",
      photo: "https://example.org/p.jpg",
    });
  });
  it("warns about typed phones and retains multiple exported URLs", () => {
    expect(
      previewVcards(card("Phone", "TEL;TYPE=cell;VALUE=uri:tel:+12025550123\r\n"), [])[0]?.warnings,
    ).toHaveLength(1);
    expect(
      parseVCards(card("URLs", "URL:https://example.org/one\r\nURL:https://example.org/two\r\n"))[0]
        ?.urls,
    ).toHaveLength(2);
  });
  it("takes a Solid account only from a field that says it is one", () => {
    const [plain, account, unsafe, two] = previewVcards(
      card("Plain", "URL:https://www.ann-shop.example/\r\nUID:https://ann.example/card#me\r\n") +
        card(
          "Account",
          "URL:https://shop.example/\r\nURL;TYPE=webid:https://ann.example/card#me\r\n",
        ) +
        card("Unsafe", "URL;TYPE=webid:javascript:alert(1)\r\nURL:\r\n") +
        card(
          "Two",
          "URL;TYPE=webid:https://a.example/#me\r\nURL;TYPE=webid:https://b.example/#me\r\n",
        ),
      [],
    );
    expect(plain?.data.webId).toBeUndefined();
    expect(plain?.include).toBe(true);
    expect(plain?.warnings[0]).toContain("left out: website https://www.ann-shop.example/.");
    expect(account?.data.webId).toBe("https://ann.example/card#me");
    expect(account?.warnings[0]).toContain("left out: website https://shop.example/.");
    expect(unsafe).toMatchObject({ include: true, data: { webId: undefined } });
    expect(unsafe?.warnings[0]).toContain("left out: Solid account javascript:alert(1).");
    expect(two?.data.webId).toBe("https://a.example/#me");
    expect(two?.warnings[0]).toContain("left out: Solid account https://b.example/#me.");
  });
  it("reads local numbers in the given country, and leaves out only the values it can't keep", () => {
    const file =
      card(
        "Ann",
        [
          "TEL:020 7946 0018",
          "TEL:+44 20 7946 0018",
          "TEL:07911 123456",
          "TEL:*100#",
          "TEL:",
          "EMAIL:ann@example",
          "EMAIL:mailto:ann@example.org",
          "ORG:Acme;",
          "",
        ].join("\r\n"),
      ) + card("Bo", "TEL:(202) 555-0147\r\n");
    const [ann] = previewVcards(file, [], "GB");
    expect(ann).toMatchObject({
      include: true,
      data: {
        name: "Ann",
        organization: "Acme",
        emails: ["mailto:ann@example.org"],
        phones: ["tel:+442079460018", "tel:+447911123456"],
      },
      warnings: [
        "Can't be saved here, so left out: email ann@example, phone *100#. Keep the original file.",
      ],
    });
    expect(previewVcards(file, [], "US")[1]?.data.phones).toEqual(["tel:+12025550147"]);
    // Without a country, the local numbers stay as they were written.
    expect(previewVcards(file, [])[0]?.data.phones).toEqual([
      "tel:02079460018",
      "tel:+442079460018",
      "tel:07911123456",
    ]);
  });
  it("lists the cards it can read, and counts the ones it can't", () => {
    const old = "BEGIN:VCARD\r\nVERSION:2.1\r\nN:Old;Olga\r\nEND:VCARD\r\n";
    const { rows, skipped } = previewFile(
      card("First") + old + card("Broken", "no separator\r\n") + card("Last"),
      [],
    );
    expect(rows.map((row) => row.data.name)).toEqual(["First", "Last"]);
    expect(skipped).toBe(2);
    expect(() => previewFile(old, [])).toThrow("No contacts");
  });
  it("exports labels and the account so that importing the file gives them back", () => {
    const text = exportContacts([
      { name: "Ann", webId: "https://ann.example/card#me", labels: ["Family", "Book, club"] },
      { name: "Bo", labels: [] },
    ]);
    const rows = previewVcards(text, []);
    expect(rows[0]).toMatchObject({
      labels: ["Family", "Book, club"],
      warnings: [],
      data: { webId: "https://ann.example/card#me" },
    });
    expect(rows[1]?.labels).toEqual([]);
    expect(text.match(/CATEGORIES/g)).toHaveLength(1);
  });
  // AUTHORED-BY Claude Opus 5.5
  it("imports ADR as postal addresses and exports them back", () => {
    const [row] = previewVcards(
      card(
        "Addressed",
        [
          "ADR;TYPE=home:Box 7;Flat 3;1 Main St,Rear;Town;;12345;Country",
          "ADR;TYPE=work,pref:;;;Lyon;;;France",
          "ADR;TYPE=postal:;;;;Region;;",
          "ADR:;;;;;;",
          "",
        ].join("\r\n"),
      ),
      [],
    );
    expect(row?.warnings).toEqual([]);
    expect(row?.data.addresses).toEqual([
      {
        kind: "home",
        street: "Box 7\nFlat 3\n1 Main St\nRear",
        locality: "Town",
        postalCode: "12345",
        country: "Country",
      },
      { kind: "work", locality: "Lyon", country: "France" },
      { region: "Region" },
    ]);
    const [exported] = parseVCards(exportContacts([row?.data as ContactData]));
    expect(exported?.addresses.map((a) => [a.parameters.TYPE, a.value])).toEqual([
      [
        ["home"],
        {
          poBox: [""],
          extended: [""],
          street: ["Box 7", "Flat 3", "1 Main St", "Rear"],
          locality: ["Town"],
          region: [""],
          postalCode: ["12345"],
          country: ["Country"],
        },
      ],
      [["work"], expect.objectContaining({ locality: ["Lyon"], street: [""] })],
      [undefined, expect.objectContaining({ region: ["Region"] })],
    ]);
  });
  it("keeps the first addresses a contact can hold, and names the ones left out", () => {
    const many = Array.from({ length: 17 }, (_, i) => `ADR:;;${i} Way;;;;\r\n`).join("");
    const [row, long] = previewVcards(
      card("Many", many) + card("Long", `ADR:;;;${"x".repeat(5000)};;;\r\n`),
      [],
    );
    expect(row?.include).toBe(true);
    expect(row?.data.addresses).toHaveLength(16);
    expect(row?.warnings[0]).toContain("left out: address 16 Way.");
    expect(long).toMatchObject({ include: true, data: { addresses: [] } });
    expect(long?.warnings[0]).toContain(`left out: address ${"x".repeat(80)}.`);
  });
  it("exports parseable multiple cards with escaped text and all represented fields", () => {
    const text = exportContacts([
      {
        name: "Mira, Quill",
        emails: ["mailto:mira@example.org"],
        phones: ["tel:+12025550123"],
        organization: "Org",
        note: "one\ntwo",
        webId: "https://example.org/id#me",
      },
      { name: "Empty" },
    ]);
    expect(parseVCards(text)).toMatchObject([
      {
        fn: "Mira, Quill",
        emails: [{ value: "mira@example.org" }],
        tels: [{ value: "tel:+12025550123" }],
        org: ["Org"],
        note: "one\ntwo",
        urls: [{ value: "https://example.org/id#me", parameters: { TYPE: ["webid"] } }],
      },
      { fn: "Empty", emails: [], tels: [] },
    ]);
    expect(exportContacts([])).toBe("");
  });
});
describe("importing the chosen contacts as one batch", () => {
  const row = (name: string, labels: string[] = [], include = true): ImportRow => ({
    data: { name },
    labels,
    include,
    warnings: [],
    duplicates: [],
    valid: true,
  });
  const target = () => ({
    createMany: vi.fn<ImportTarget["createMany"]>(async (contacts, { onProgress }) => {
      onProgress(contacts.length);
      return {
        created: contacts.filter(({ name }) => name !== "fail").map(({ name }) => `id-${name}`),
        failed: contacts.flatMap(({ name }, index) =>
          name === "fail" ? [{ index, reason: "Storage is full." }] : [],
        ),
      };
    }),
    addLabel: vi.fn<ImportTarget["addLabel"]>(async () => {}),
  });
  const rows = [
    row("one", ["Family"]),
    row("fail", ["Work"]),
    row("three", ["family", "Club"]),
    row("skip", ["Unused"], false),
  ];
  it("adds them once, then each label once, to the contacts that were saved", async () => {
    const { createMany, addLabel } = target();
    const progress = vi.fn();
    const result = await importContacts(
      rows,
      { createMany, addLabel },
      { label: { id: "chosen", name: "New" }, fromFile: true },
      progress,
    );
    expect(createMany).toHaveBeenCalledOnce();
    expect(createMany.mock.calls[0]?.[0]).toEqual([
      { name: "one" },
      { name: "fail" },
      { name: "three" },
    ]);
    expect(progress).toHaveBeenCalledWith(3);
    expect(addLabel.mock.calls).toEqual([
      [{ id: "chosen", name: "New" }, ["id-one", "id-three"]],
      [{ name: "Family" }, ["id-one", "id-three"]],
      [{ name: "Club" }, ["id-three"]],
    ]);
    expect(result).toEqual({
      imported: ["id-one", "id-three"],
      failed: [{ name: "fail", reason: "Storage is full." }],
      labelFailed: [],
    });
    expect(fileLabels(rows)).toEqual(["Family", "Work", "Club"]);
  });
  it("reports labels that could not be added, and adds none when nothing was saved or asked", async () => {
    const one = target();
    one.addLabel.mockRejectedValueOnce(new Error("refused"));
    const result = await importContacts(rows, one, { fromFile: true }, () => {});
    expect(result.labelFailed).toEqual(["Family"]);
    const none = target();
    await importContacts(
      [row("fail", ["Work"])],
      none,
      { label: { name: "New" }, fromFile: true },
      () => {},
    );
    await importContacts(rows, none, {}, () => {});
    expect(none.addLabel).not.toHaveBeenCalled();
    const broken = { ...none, createMany: async () => Promise.reject(new Error("offline")) };
    await expect(importContacts(rows, broken, {}, () => {})).rejects.toThrow("offline");
  });
});
