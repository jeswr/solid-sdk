// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import type { ContactData, Snapshot } from "../src/apps/contacts/lib/model";
import { alreadyKnown, readScan } from "../src/apps/contacts/lib/scan";
import { codeText } from "../src/apps/contacts/lib/share-card";

const origin = "https://suite.example";
const read = (code: string) => readScan(code, { origin, region: "GB" });
function person(code: string) {
  const scanned = read(code);
  if (scanned.kind !== "person") throw new Error(scanned.message);
  return scanned;
}
function refusal(code: string): string {
  const scanned = read(code);
  if (scanned.kind !== "other") throw new Error(`Read as ${JSON.stringify(scanned.data)}`);
  return scanned.message;
}
const vcard = (version: string, ...lines: string[]) =>
  ["BEGIN:VCARD", `VERSION:${version}`, ...lines, "END:VCARD"].join("\r\n");

describe("a contact card in a code", () => {
  it("keeps the first person's embedded photo and labels with their details", () => {
    const photo =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const first = vcard(
      "3.0",
      "FN:Ada",
      "CATEGORIES:Family,School",
      `PHOTO;ENCODING=b;TYPE=PNG:${photo}`,
    );
    const next = vcard("3.0", "FN:Ben", "CATEGORIES:Other");
    expect(person([first, next].join("\r\n"))).toMatchObject({
      data: { name: "Ada" },
      labels: ["Family", "School"],
      photo,
      more: 1,
    });
  });
  it.each([
    ["2.1", "TEL;CELL:+44 20 7946 0001", "EMAIL;INTERNET:ada@example.org"],
    ["3.0", "TEL;TYPE=CELL:+44 20 7946 0001", "EMAIL;TYPE=INTERNET:ada@example.org"],
    ["4.0", "TEL;VALUE=uri;TYPE=cell:tel:+442079460001", "EMAIL:ada@example.org"],
  ])("reads vCard %s", (version, tel, email) => {
    const { data, more } = person(
      `\uFEFF${vcard(version, "N:Fern;Ada;;;", "FN:Ada Fern", tel, email, "ORG:Kew")}\n`,
    );
    expect(data).toMatchObject({
      name: "Ada Fern",
      phones: ["tel:+442079460001"],
      emails: ["mailto:ada@example.org"],
      organization: "Kew",
    });
    expect(more).toBe(0);
  });
  it("takes the first of several people and counts the others", () => {
    const { data, more } = person(
      [vcard("3.0", "FN:Ada"), vcard("3.0", "FN:Ben"), vcard("3.0", "FN:Cy")].join("\r\n"),
    );
    expect(data.name).toBe("Ada");
    expect(more).toBe(2);
  });
  it.each([
    "BEGIN:VCARD",
    "BEGIN:VCARDS\r\nEND:NOTHING",
    vcard("3.0"),
    vcard("3.0", "FN:", "CATEGORIES:Friends"),
    vcard("2.1", "FN:", "N:;;;;"),
    vcard("9.9", "FN:Ada"),
    "MECARD:",
    "MECARD:;;:;x",
    vcard("4.0", "KIND:group", "FN:Team", "MEMBER:urn:uuid:1"),
  ])("says that %j can't be read", (code) => {
    expect(refusal(code)).toContain("cut short or damaged");
  });
});

describe("MECARD", () => {
  it("reads every field, with escapes and seven-part addresses", () => {
    const { data } = person(
      "MECARD:N:O\\;Fern,Ada,May;TEL:020 7946 0001;TEL:+44 20 7946 0002;EMAIL:ada@example.org;" +
        "URL:https\\://ada.example/;ADR:,,1 High St,Leeds,West Yorkshire,LS1 1AA,UK;" +
        "NOTE:Met at\\: the fair\nBEGIN:VCARD;BDAY:19800201;ORG:Kew, London;TITLE:Botanist;SOUND:x;X:;;",
    );
    expect(data).toMatchObject({
      name: "Ada May O;Fern",
      phones: ["tel:+442079460001", "tel:+442079460002"],
      emails: ["mailto:ada@example.org"],
      websites: ["https://ada.example/"],
      birthday: "1980-02-01",
      organization: "Kew, London",
      jobTitle: "Botanist",
    });
    expect(data.addresses).toEqual([
      expect.objectContaining({ street: "1 High St", locality: "Leeds", postalCode: "LS1 1AA" }),
    ]);
    expect(data.note).toContain("Met at: the fair\nBEGIN:VCARD");
  });
  it("keeps a whole name and a plain address as they are", () => {
    const { data } = person("mecard:N:Ada Fern;ADR:1 High St, Leeds;;");
    expect(data.name).toBe("Ada Fern");
    expect(data.addresses?.[0]?.street).toBe("1 High St, Leeds");
  });
  it("can't add a line of its own to the card", () => {
    const { data, more } = person(
      "MECARD:N:Ada;EMAIL:ada@example.org\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Eve;;",
    );
    expect(data.name).toBe("Ada");
    expect(data.emails).toEqual([]);
    expect(more).toBe(0);
  });
});

describe("a Solid account", () => {
  it("is an address that names someone", () => {
    expect(person("https://ada.example/card#me").data).toEqual({
      name: "",
      webId: "https://ada.example/card#me",
    });
    expect(person("HTTPS://ADA.EXAMPLE/card#me").data.webId).toBe("https://ada.example/card#me");
  });
  it("is in this suite's own link", () => {
    const link = `${origin}/contacts/new/?webid=${encodeURIComponent("https://ada.example/card#me")}&name=Ada&email=ada@example.org`;
    expect(person(link).data).toEqual({
      name: "Ada",
      webId: "https://ada.example/card#me",
      emails: ["mailto:ada@example.org"],
    });
    expect(person(`${origin}/contacts/new?name=Ada&email=nobody&webid=javascript:x`).data).toEqual({
      name: "Ada",
    });
    expect(refusal(`${origin}/contacts/new`)).toContain("not a person: suite.example");
    expect(refusal("https://evil.example/contacts/new?name=Ada")).toContain("evil.example");
  });
  it.each([
    "https://ada.example/",
    "http://ada.example/card#me",
    "https://ada.example/app#/people/1",
    "https://ada.example/page#:~:text=hi",
  ])("isn't %s, which is never opened", (address) => {
    expect(refusal(address)).toBe(
      "This code holds a web address, not a person: ada.example. Contacts hasn't opened it.",
    );
  });
  it("shows where a misleading address really goes", () => {
    expect(refusal("https://bank.example@evil.example/card#me")).toContain("person: evil.example.");
  });
  it.each(["https://", `https://ada.example/${"a".repeat(3000)}#me`])("can't be %.30s", (address) =>
    expect(refusal(address)).toContain("web address that can't be read"));
});

describe("an email address or a phone number", () => {
  it.each([
    "mailto:ada%40example.org?subject=Hi&body=x",
    "MAILTO:ada@example.org,ben@example.org",
    "MATMSG:TO:ada@example.org;SUB:Hi;BODY:x;;",
    "ada@example.org",
  ])("reads %s, leaving the name to be typed", (code) => {
    const { data } = person(code);
    expect(data.name).toBe("");
    expect(data.emails).toEqual(["mailto:ada@example.org"]);
    expect(data.phones).toEqual([]);
  });
  it.each([
    "tel:+442079460001",
    "TEL:020 7946 0001",
    "sms:+442079460001?body=x",
    "SMSTO:+442079460001:Hi",
  ])("reads %s", (code) => {
    const { data } = person(code);
    expect(data.name).toBe("");
    expect(data.phones).toEqual(["tel:+442079460001"]);
  });
  it.each([
    "mailto:",
    "mailto:%E0%A4%A",
    "MATMSG:SUB:Hi;;",
    "mailto:a%0D%0ATEL:+442079460001",
  ])("refuses %s", (code) =>
    expect(refusal(code)).toBe("This code holds an email address that isn't complete."));
  it.each(["tel:", "tel:call me"])("refuses %s", (code) =>
    expect(refusal(code)).toBe("This code holds a phone number that isn't complete."));
});

describe("a code that isn't a person", () => {
  it.each([
    ["", "is empty"],
    ["x".repeat(8001), "too much"],
    ["WIFI:T:WPA;S:Home;P:secret;;", "Wi-Fi"],
    ["BEGIN:VEVENT\nSUMMARY:Tea\nEND:VEVENT", "calendar event"],
    ["geo:51.5,-0.1", "place on a map"],
    ["otpauth://totp/x?secret=secret", "authenticator app"],
    ["javascript:alert(1)", "opens another app"],
    ["Table 12", "text, not a person: “Table 12”"],
  ])("%.20s", (code, message) => {
    expect(refusal(code)).toContain(message);
    expect(refusal(code)).not.toContain("secret");
  });
  it("shows text on one short line, without hidden characters", () => {
    expect(refusal("a\u202Eb\n\nc\u0000d")).toContain("“a b c d”");
    expect(refusal("🌱".repeat(200))).toContain(`“${"🌱".repeat(80)}…”`);
  });
});

it("finds who is already in the address book by email, phone or Solid account", () => {
  const known = (url: string, data: ContactData) => ({ url, data }) as Snapshot<ContactData>;
  const people = [
    known("1", { name: "Ada", emails: ["mailto:ADA@example.org"] }),
    known("2", { name: "Ben", webId: "https://ben.example/card#me" }),
    known("3", { name: "Cy" }),
  ];
  const urls = (data: ContactData) => alreadyKnown(data, people).map(({ url }) => url);
  expect(urls({ name: "", emails: ["mailto:ada@example.org"] })).toEqual(["1"]);
  expect(urls({ name: "", webId: "https://ben.example/card#me" })).toEqual(["2"]);
  expect(urls({ name: "Cy" })).toEqual([]);
});

it.each([
  "tel:+12025550142;ext=12",
  "tel:02079460958",
  "tel:02079460958;ext=123",
  "tel:+447700900123",
  "tel:*100%23",
])("recognises the app's own code for a card identified only by %s", (phone) => {
  const data = { name: "Ada", phones: [phone] };
  const code = codeText(data);
  if ("problem" in code) throw new Error(code.problem);
  const stored = { url: "1", data } as Snapshot<ContactData>;
  expect(alreadyKnown(person(code.text).data, [stored], "GB")).toEqual([stored]);
});

it("distinguishes extensions, uses the chosen country and ignores unreadable numbers", () => {
  const people = [
    "tel:02079460958",
    "tel:+442079460958;ext=12",
    "tel:02079460958;ext=14",
    "tel:bad",
  ].map(
    (phone) =>
      ({ url: phone, data: { name: "Reception", phones: [phone] } }) as Snapshot<ContactData>,
  );
  const data = { name: "", phones: ["tel:+44 20 7946 0958 ext. 14", "tel:not-a-phone"] };
  expect(alreadyKnown(data, people, "GB")).toEqual([people[2]]);
  expect(alreadyKnown(data, people, "US")).toEqual([]);
  expect(alreadyKnown({ name: "", phones: ["tel:02079460958"] }, people, "GB")).toEqual([
    people[0],
  ]);
});
