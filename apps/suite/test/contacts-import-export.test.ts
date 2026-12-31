// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import {
  contactLookup,
  duplicateContacts,
  exportContacts,
  fileLabels,
  type ImportRow,
  type ImportTarget,
  importContacts,
  importSummary,
  leftOut,
  needsCheck,
  previewContacts,
  previewVcards as previewFile,
  readContactFiles,
} from "../src/apps/contacts/lib/import-export";
import type { ContactData } from "../src/apps/contacts/lib/model";
import { parseVCards } from "../src/apps/contacts/lib/vcard";

const card = (name: string, fields = "") =>
  `BEGIN:VCARD\r\nVERSION:4.0\r\nFN:${name}\r\n${fields}END:VCARD\r\n`;

const previewVcards = (...args: Parameters<typeof previewFile>) => previewFile(...args).rows;

it("looks up a shared detail once per card, keeping extensions and Solid accounts distinct", () => {
  const webId = "https://mira.example/#me";
  const first = {
    url: "1",
    data: {
      name: "Mira",
      emails: ["mailto:MIRA@example.org", "mira@example.org"],
      webId,
      phones: ["tel:+12025550123;ext=14", "bad"],
    },
  };
  const second = { url: "2", data: { name: "Mira", webId, phones: ["tel:+12025550123"] } };
  const matches = contactLookup([first, second, { ...first, url: "mine" }], "mine");
  expect(matches("emails", "Mira@example.org")).toEqual([first]);
  expect(matches("phones", "+1 (202) 555-0123")).toEqual([second]);
  expect(matches("phones", "+12025550123;ext=14")).toEqual([first]);
  expect(matches("phones", "+12025550123;ext=15")).toEqual([]);
  expect(contactLookup([second], "", "US")("phones", "(202) 555-0123")).toEqual([second]);
  expect(matches("webId", webId)).toEqual([first, second]);
  expect(matches("webId", webId.toUpperCase())).toEqual([]);
  expect(matches("phones", "bad")).toEqual([]);
  expect(matches("emails", "")).toEqual([]);
  expect(contactLookup([{ url: "3", data: { name: "Ann" } }], "")("webId", webId)).toEqual([]);
});

describe("vCard preview and export", () => {
  it.each([
    "01632 960001 / 01632 960002",
    "020 7946 0000 #5",
  ])("never makes one wrong number of %s, and keeps it in the note", (written) => {
    const [row] = previewVcards(card("Mira", `TEL:${written}\r\n`), []);
    expect(row?.data.phones ?? []).toEqual([]);
    expect(row?.data.note).toContain(written);
  });
  it("finds a namesake however many others share the number", () => {
    const tel = "TEL:+442079460018\r\n";
    const people = Array.from({ length: 500 }, (_, n) => card(`Person N${n}`, tel)).join("");
    const rows = previewVcards(people + card("Person N499", tel), []);
    expect(rows.at(-1)).toMatchObject({ duplicates: ["Person N499"], include: false });
    expect(rows.filter(({ include }) => include)).toHaveLength(500);
  });
  it("keeps a code such as *100#, a website's own name and a second job title", () => {
    const [row] = previewVcards(
      card(
        "Mira",
        "TEL;VALUE=uri:tel:*100%23\r\na.URL:https://mira.example/\r\na.X-ABLABEL:Portfolio\r\n" +
          "TITLE:Baker\r\nTITLE: \r\nTITLE:Editor\r\n",
      ),
      [],
    );
    expect(row?.data).toMatchObject({
      phones: ["tel:*100%23"],
      websites: ["https://mira.example/"],
      jobTitle: "Editor",
    });
    expect(row?.data.note).toBe("Portfolio: https://mira.example/\nJob title: Baker");
    const [again] = previewVcards(exportContacts([row?.data as ContactData]), []);
    expect(again?.data).toMatchObject({ phones: ["tel:*100%23"], note: row?.data.note });
  });
  it("exports the kinds an address book knows, and leaves out another vocabulary's", () => {
    const tel = "tel:+12025550123";
    const phoneTypes = { [tel]: ["work", "https://example.org/kinds#Boat"] };
    const text = exportContacts([{ name: "Mira", phones: [tel], phoneTypes }]);
    expect(text).toContain("TYPE=work:");
    expect(text).not.toContain("Boat");
  });
  it("keeps the name someone gave a phone or email in the note, and what it is for as its label", () => {
    const [row] = previewVcards(
      card(
        "Mira",
        "a.EMAIL;TYPE=home:mira@example.org\r\na.X-ABLABEL:Boat club\r\n" +
          "b.TEL;TYPE=home:+442079460018\r\nb.X-ABLABEL:Summer house\r\n" +
          "c.TEL:+99912345678\r\nc.X-ABLABEL:Satellite\r\n",
      ),
      [],
    );
    expect(row?.data.emailTypes).toEqual({ "mailto:mira@example.org": ["home"] });
    expect(row?.data.phoneTypes).toMatchObject({ "tel:+442079460018": ["home"] });
    for (const text of [
      "Boat club",
      "mira@example.org",
      "Summer house",
      "+44 20 7946 0018",
      "Satellite",
    ])
      expect(row?.data.note).toContain(text);
  });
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
      phoneTypes: { "tel:+12025550124": ["mobile"] },
      emailTypes: { "mailto:new@example.org": ["work"] },
      birthday: "2000-01-01",
    });
    expect(rows[1]).toMatchObject({ warnings: [], kept: [] });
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
    expect(rows[1]?.warnings).toEqual([]);
    expect(rows[1]?.data.note).toBe("Phone: bad\nEmail: bad");
    expect(previewVcards(card(""), [])[0]).toMatchObject({
      valid: false,
      include: false,
      warnings: ["Enter a name or an organisation."],
    });
    expect(() => previewVcards("", [])).toThrow("No contacts");
    expect(() => previewVcards("BEGIN:VCARD", [])).toThrow();
  });
  // These were left out of the import, with only a warning in the row.
  it.each([
    ["BDAY:20000230", "Birthday: 20000230"],
    ["PHOTO:http://example.org/photo.jpg", "Photo: http://example.org/photo.jpg"],
    ["NICKNAME:Cap", "Nickname: Cap"],
    ["N:Ship;Sam;;;", "Full name: Sam Ship"],
    ["URL:see my page", "Website: see my page"],
    ["TEL;TYPE=work:0800 FLOWERS", "Work phone: 0800 FLOWERS"],
    ["item1.TEL:+44 20 7946 0000\r\nitem1.X-ABLabel:Boat", "Boat: +44 20 7946 0000"],
  ])("keeps what a contact has no field for in its note: %s", (field, line) => {
    const [row] = previewVcards(card("Person", `NOTE:Mine\r\n${field}\r\n`), []);
    expect(row?.data.note).toBe(`Mine\n\n${line}`);
    expect(row?.kept.map((item) => item.line)).toEqual([line]);
    expect(row).toMatchObject({ include: true, warnings: [] });
    expect(row?.data.birthday).toBeUndefined();
  });
  // These went in the note, before a contact had a field for them.
  it.each([
    ["BDAY:--0101", { birthdayMonthDay: "--01-01" }],
    // An iPhone's birthday without a year used to be saved as one in 1604.
    ["BDAY;X-APPLE-OMIT-YEAR=1604:1604-01-02", { birthdayMonthDay: "--01-02" }],
    ["TITLE:Captain", { jobTitle: "Captain" }],
    [
      "item1.URL:http\\://a.example\r\nitem1.X-ABLabel:PROFILE\r\nURL:b.example",
      { websites: ["http://a.example/", "https://b.example/"] },
    ],
    [
      "TEL;TYPE=work:+44 20 7946 0000 ext 5",
      {
        phones: ["tel:+442079460000;ext=5"],
        phoneTypes: { "tel:+442079460000;ext=5": ["work"] },
      },
    ],
  ])("reads %s into its own field, and writes it back", (field, data) => {
    const [row] = previewVcards(card("Person", `NOTE:Mine\r\n${field}\r\n`), []);
    expect(row).toMatchObject({ include: true, warnings: [], kept: [] });
    expect(row?.data).toMatchObject({ note: "Mine", ...data });
    const [again] = previewVcards(exportContacts([row?.data as ContactData]), []);
    expect(again?.data).toEqual(row?.data);
  });
  it("says what it can't keep at all", () => {
    const [row] = previewVcards(
      card("Person", "KEY:data:application/pgp-keys\\;base64,QUJD\r\n"),
      [],
    );
    expect(row?.warnings).toEqual(["Can't be kept here: security key. Keep the original file."]);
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
  it("retains multiple exported URLs", () => {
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
    expect(plain?.data.websites).toEqual(["https://www.ann-shop.example/"]);
    expect(account?.data.webId).toBe("https://ann.example/card#me");
    expect(account?.data.websites).toEqual(["https://shop.example/"]);
    expect(unsafe).toMatchObject({ include: true, data: { webId: undefined } });
    expect(unsafe?.data.note).toBe("Solid account: javascript:alert(1)");
    expect(two?.data.webId).toBe("https://a.example/#me");
    expect(two?.data.note).toBe("Solid account: https://b.example/#me");
  });
  it("reads local numbers in the given country, and notes only the values it can't keep", () => {
    const file =
      card(
        "Ann",
        [
          "TEL:020 7946 0018",
          "TEL:+44 20 7946 0018",
          "TEL:07911 123456",
          "TEL:my desk",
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
        note: "Phone: my desk\nEmail: ann@example",
      },
      warnings: [],
    });
    expect(previewVcards(file, [], "US")[1]?.data.phones).toEqual(["tel:+12025550147"]);
    // Without a country, local numbers stay as they are dialled.
    expect(previewVcards(file, [])[0]?.data.phones).toEqual([
      "tel:02079460018",
      "tel:+442079460018",
      "tel:07911123456",
    ]);
  });
  it("lists the cards it can read, and counts the ones it can't", () => {
    const old = "BEGIN:VCARD\r\nVERSION:1.0\r\nN:Old;Olga\r\nEND:VCARD\r\n";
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
  it("keeps the first addresses a contact can hold, and notes the rest", () => {
    const many = Array.from({ length: 17 }, (_, i) => `ADR:;;${i} Way;;;;\r\n`).join("");
    const [row, long] = previewVcards(
      card("Many", many) + card("Long", `ADR:;;;${"x".repeat(5000)};;;\r\n`),
      [],
    );
    expect(row?.include).toBe(true);
    expect(row?.data.addresses).toHaveLength(16);
    expect(row?.data.note).toBe("Address: 16 Way");
    expect(long).toMatchObject({ include: true, data: { addresses: [] } });
    expect(long?.data.note).toBe(`Address: ${"x".repeat(5000)}`);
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
// AUTHORED-BY Claude Opus 5.6
describe("who is imported", () => {
  const person = (name: string, fields: string) =>
    card(
      name,
      fields
        .split("|")
        .map((field) => `${field}\r\n`)
        .join(""),
    );
  it("includes people who only share a phone number, such as a switchboard", () => {
    const work = "TEL:0113 496 0000";
    const rows = previewVcards(
      person("Ann Lee", work) +
        person("Bo Mensah", work) +
        // The same people again, one with a longer name.
        person("Ann Marie Lee", work) +
        person("bó mensah", work) +
        // Nothing but the number: nothing says it is someone else.
        person("", work),
      [{ name: "Cy Dent", phones: ["tel:+441134960000"] }],
      "GB",
    );
    expect(rows.map((row) => row.include)).toEqual([true, true, false, false, false]);
    expect(rows[0]).toMatchObject({ duplicates: [], sharedPhone: ["Cy Dent"] });
    expect(rows[1]?.sharedPhone).toEqual(["Cy Dent", "Ann Lee"]);
    expect(rows[2]?.duplicates).toEqual(["Ann Lee"]);
  });
  it("leaves out someone known by email, or by a name and nothing else", () => {
    const rows = previewVcards(
      person("Annie", "EMAIL:ann@example.org|TEL:+441134960000") +
        card("Just Name") +
        card("Other"),
      [
        { name: "Ann", emails: ["mailto:ANN@example.org"], phones: ["tel:+441134960000"] },
        { name: "just name" },
        { name: "Other", emails: ["mailto:o@example.org"] },
      ],
    );
    expect(rows.map((row) => row.duplicates)).toEqual([["Ann"], ["just name"], []]);
  });
  it.each([
    ["N:Lee;Ann;;Dr;", "Dr Ann Lee"],
    ["NICKNAME:Annie|ORG:Acme", "Annie"],
    ["ORG:;Leeds Taxis|EMAIL:taxi@example.org", "Leeds Taxis"],
    ["EMAIL:only@example.org|TEL:999", "only@example.org"],
    ["TEL:999", "999"],
  ])("names a card without a full name from %s", (fields, name) => {
    // These could not be imported at all.
    const [row] = previewVcards(person(" ", fields), []);
    expect(row).toMatchObject({ include: true, data: { name } });
  });
  it("reads a relation as the other person's name", () => {
    const [ann, bo] = previewVcards(
      person("Ann", "UID:urn:uuid:A|RELATED;TYPE=spouse:urn:uuid:b") +
        person("Bo", "UID:urn:uuid:b|RELATED;TYPE=friend:urn:uuid:gone"),
      [],
    );
    expect(ann?.data.note).toBe("Spouse: Bo");
    expect(bo?.data.note).toBeUndefined();
  });
  it("makes a group a label on its members, and counts one that has none", () => {
    // A group used to be offered as a person.
    const { rows, emptyGroups } = previewFile(
      person("Ann", "UID:urn:uuid:a|CATEGORIES:Book people") +
        person("Bo", "EMAIL:bo@example.org") +
        person("Book people", "KIND:group|MEMBER:urn:uuid:a|MEMBER:mailto:bo@example.org") +
        person("Club", "KIND:group|MEMBER:urn:uuid:a|MEMBER:urn:uuid:a") +
        person("Empty", "KIND:group|MEMBER:urn:uuid:elsewhere"),
      [],
    );
    expect(rows.map((row) => [row.data.name, row.labels])).toEqual([
      ["Ann", ["Book people", "Club"]],
      ["Bo", ["Book people"]],
    ]);
    expect(emptyGroups).toBe(1);
  });
  it("drops the group Google puts everyone in", () => {
    const [row] = previewVcards(person("Ann", "CATEGORIES:myContacts,* Gym,starred"), []);
    expect(row?.labels).toEqual(["Gym", "Starred"]);
  });
  it("sums up what happens, the ones to check included", () => {
    const { rows } = previewFile(
      person("Ann", "EMAIL:a@example.org|TITLE:Chef|URL:https://a.example|TEL;CELL:999|TEL:1 x2") +
        person("Copy", "EMAIL:a@example.org|TITLE:Chef|ROLE:Lead") +
        person("Pic", "PHOTO:data:image/png;base64\\,QUJD"),
      [],
    );
    expect(rows.map(needsCheck)).toEqual([false, true, false]);
    expect(importSummary(rows)).toEqual([
      "2 ready",
      "1 to check",
      "1 photo",
      "1 other detail kept in notes",
    ]);
    expect(importSummary(rows.slice(2))).toEqual(["1 ready", "1 photo"]);
    expect(importSummary([])).toEqual(["0 ready"]);
  });
});
describe("who is left out", () => {
  it("sorts everyone who won't be imported by the reason", () => {
    const rows = previewVcards(
      card("Copy", "EMAIL:mira@example.org\r\n") +
        card("New", "EMAIL:mailto:\r\n") +
        card("", "NOTE:Nothing to call this one\r\n") +
        card("Unticked"),
      [{ name: "Mira", emails: ["mailto:mira@example.org"] }],
    );
    const chosen = rows.map((row, index) => (index === 3 ? { ...row, include: false } : row));
    expect(leftOut(chosen)).toEqual({
      known: ["Copy"],
      invalid: ["Unnamed contact"],
      unticked: ["Unticked"],
    });
    expect(rows[1]?.data.emails).toEqual([]);
  });
});
describe("choosing files", () => {
  const file = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
  it("reads vCards and tables together, and names the files with no contacts", () => {
    const source = readContactFiles(
      [
        file("a.vcf", `\uFEFF${card("Ann")}${card("Broken", "no separator\r\n")}`),
        file("b.csv", "Name,Birthday\nBo,2/1/1980\n"),
        file("c.csv", "Date,Amount\n1,2\n"),
        file("d.csv", "Name\n"),
        file("e.vcf", card("Broken", "no separator\r\n")),
      ],
      "GB",
    );
    expect(source).toMatchObject({ skipped: 2, dates: "day", unreadable: ["c.csv", "d.csv"] });
    const { rows, dates, skipped } = previewContacts(source, [], "GB");
    expect(rows.map((row) => [row.data.name, row.data.birthday])).toEqual([
      ["Ann", undefined],
      ["Bo", "1980-01-02"],
    ]);
    expect([dates, skipped]).toEqual(["day", 2]);
    expect(readContactFiles([file("us.csv", "Name,Birthday\nBo,2/1/1980\n")], "US").dates).toBe(
      "month",
    );
  });
});
describe("importing the chosen contacts as one batch", () => {
  const row = (name: string, labels: string[] = [], include = true): ImportRow => ({
    data: { name },
    labels,
    include,
    warnings: [],
    duplicates: [],
    sharedPhone: [],
    kept: [],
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
  it("passes on the ones that may still be added, so that Undo can take them back", async () => {
    const one = target();
    one.createMany.mockResolvedValueOnce({
      created: ["id-one"],
      failed: [1, 2].map((index) => ({ index, reason: "It may still be added." })),
      pending: ["id-three"],
    });
    const result = await importContacts(rows, one, {}, () => {});
    expect(result).toMatchObject({ imported: ["id-one"], pending: ["id-three"] });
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
  // AUTHORED-BY Claude Opus 5.6
  it("hands on the pictures in the file, and names who was saved without one", async () => {
    const { createMany } = target();
    createMany.mockResolvedValueOnce({ created: ["1", "2"], failed: [], withoutPhoto: [1] });
    const result = await importContacts(
      [row("skip", [], false), { ...row("one"), photo: "QUJD" }, { ...row("two"), photo: "%" }],
      { createMany, addLabel: vi.fn() },
      {},
      () => {},
    );
    const photos = createMany.mock.calls[0]?.[1].photos;
    expect(await photos?.get(0)?.().text()).toBe("ABC");
    // Damaged: nothing to store.
    expect(photos?.get(1)?.().size).toBe(0);
    expect(result.withoutPhoto).toEqual(["two"]);
  });
});
