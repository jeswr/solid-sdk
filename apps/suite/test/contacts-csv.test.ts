// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  channelName,
  describeDetail,
  readCsvContacts,
  readDate,
} from "../src/apps/contacts/lib/vcard";
import { readCsv } from "../src/apps/contacts/lib/vcard/csv";

const table = (rows: Record<string, string>) =>
  [Object.keys(rows), Object.values(rows)]
    .map((cells) => cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
    .join("\r\n");
const only = (rows: Record<string, string>, daysFirst?: boolean) => {
  const { cards } = readCsvContacts(table(rows), daysFirst);
  expect(cards).toHaveLength(1);
  return cards[0] as (typeof cards)[number];
};

describe("tables of contacts", () => {
  it("reads quotes, line breaks in cells, and the separators spreadsheets use", () => {
    expect(readCsv('\uFEFFa,b\r\n"1, ""x""","two\r\nlines"\n\n , \r3,4')).toEqual([
      ["a", "b"],
      ['1, "x"', "two\r\nlines"],
      ["3", "4"],
    ]);
    expect(readCsv("a;b,c;d\n1;2;3")).toEqual([
      ["a", "b,c", "d"],
      ["1", "2", "3"],
    ]);
    expect(readCsv('a\tb\n5" pipe\t2')).toEqual([
      ["a", "b"],
      ['5" pipe', "2"],
    ]);
  });
  it("takes a label from the first of two columns with the same title", () => {
    const { cards } = readCsvContacts(
      "Name,Phone 1 - Label,Phone 1 - Label,Phone 1 - Value\r\nAnn,Work,Home,020 7946 0000",
    );
    expect(cards[0]?.tels).toMatchObject([{ parameters: { TYPE: ["work"] } }]);
  });
  it("reads Google Contacts, with several values in a cell and its own names for them", () => {
    const card = only({
      "First Name": "Ann",
      "Last Name": "Lee",
      Nickname: "Annie",
      "Organization Name": "Acme, Inc.",
      "Organization Title": "Manager",
      "Organization Department": "Sales",
      Birthday: "1980-01-02",
      Notes: "Line 1\nLine 2",
      Photo: "https://photos.example/a.jpg",
      Labels: "* myContacts ::: Gym",
      "E-mail 1 - Label": "* Work",
      "E-mail 1 - Value": "a@one.example ::: a@two.example",
      "Phone 1 - Label": "Mobile",
      "Phone 1 - Value": "07700 900123",
      "Phone 2 - Label": "",
      "Phone 2 - Value": "999",
      "Address 1 - Label": "Home",
      "Address 1 - Formatted": "1 High St\nLeeds",
      "Address 2 - Label": "Work",
      "Address 2 - Formatted": "2 Low St\nYork",
      "Address 2 - Street": "2 Low St",
      "Address 2 - City": "York",
      "Website 1 - Label": "Blog",
      "Website 1 - Value": "https://ann.example",
      "Relation 1 - Label": "Spouse",
      "Relation 1 - Value": "Jo",
      "Event 1 - Label": "Anniversary",
      "Event 1 - Value": "2010-06-12",
      "Custom Field 1 - Label": "Shoe size",
      "Custom Field 1 - Value": "38",
      "IM 1 - Service": "Skype",
      "IM 1 - Value": "ann.lee",
    });
    expect(card).toMatchObject({
      fn: "",
      n: { given: ["Ann"], family: ["Lee"] },
      org: ["Acme, Inc.", "Sales"],
      title: "Manager",
      bday: "1980-01-02",
      note: "Line 1\nLine 2",
      photo: "https://photos.example/a.jpg",
      categories: ["* myContacts", "Gym"],
      emails: [
        { value: "a@one.example", parameters: { TYPE: ["work"] } },
        { value: "a@two.example" },
      ],
      tels: [
        { value: "07700 900123", parameters: { TYPE: ["mobile"] } },
        { value: "999", parameters: {} },
      ],
      addresses: [
        { value: { street: ["1 High St\nLeeds"] }, parameters: { TYPE: ["home"] } },
        { value: { street: ["2 Low St"], locality: ["York"] }, parameters: { TYPE: ["work"] } },
      ],
      urls: [{ value: "https://ann.example", parameters: { TYPE: ["blog"] } }],
    });
    expect(card.details.nickname).toBe("Annie");
    expect(card.details.other.map((detail) => describeDetail(detail))).toEqual([
      ["Spouse", "Jo"],
      ["Anniversary", "12 June 2010"],
      ["Shoe size", "38"],
      ["Skype", "ann.lee"],
    ]);
  });
  it("reads Outlook, old and new, without its empty dates and unanswered questions", () => {
    const card = only(
      {
        Title: "Dr",
        "First Name": "Ann",
        "Last Name": "Lee",
        Suffix: "PhD",
        Company: "Contoso",
        Department: "Sales",
        "Job Title": "Manager",
        "Business Street": "1 High St",
        "Business Street 2": "Floor 2",
        "Business City": "Leeds",
        "Business Country/Region": "UK",
        "Home Postal Code": "LS1 1AA",
        "Business Fax": "0113 496 0001",
        "Home Phone 2": "0113 496 0002",
        "Mobile Phone": "07700 900555",
        "Primary Phone": "0113 496 0003",
        "E-mail Address": "ann@contoso.example",
        "E-mail Type": "SMTP",
        "E-mail Display Name": "Ann Lee (ann@contoso.example)",
        "E-mail 2 Address": "ann@home.example",
        Birthday: "13/1/80",
        Anniversary: "0/0/00",
        Categories: "Friends;Work",
        Gender: "Unspecified",
        Priority: "Normal",
        Private: "False",
        Spouse: "Jo",
        "Web Page": "https://ann.example",
        "Manager's Name": "Bo",
      },
      false,
    );
    expect(card).toMatchObject({
      n: { prefixes: ["Dr"], given: ["Ann"], family: ["Lee"], suffixes: ["PhD"] },
      org: ["Contoso", "Sales"],
      title: "Manager",
      bday: "1980-01-13",
      emails: [{ value: "ann@contoso.example" }, { value: "ann@home.example" }],
      categories: ["Friends", "Work"],
      urls: [{ value: "https://ann.example" }],
      addresses: [
        {
          value: { street: ["1 High St", "Floor 2"], locality: ["Leeds"], country: ["UK"] },
          parameters: { TYPE: ["work"] },
        },
        { value: { postalCode: ["LS1 1AA"] }, parameters: { TYPE: ["home"] } },
      ],
    });
    expect(
      card.tels.map(({ group, parameters }) =>
        channelName("phone", parameters.TYPE as string[], card.details.labels[group as string]),
      ),
    ).toEqual(["Work fax", "Home phone", "Mobile phone", "Primary (phone)"]);
    expect(card.details.other).toEqual([
      { name: "Spouse", value: "Jo", types: [] },
      { name: "Manager's Name", value: "Bo", types: [] },
    ]);
  });
  it("reads any table with plain titles, and says no to one without people", () => {
    const { cards } = readCsvContacts(
      "Name;Email;Phone;Title;Shoe size\nAnn;a@b.example;123;Chef;",
    );
    expect(cards[0]).toMatchObject({ fn: "Ann", title: "Chef", tels: [{ value: "123" }] });
    expect(cards[0]?.n).toBeUndefined();
    expect(cards[0]?.details.other).toEqual([]);
    // Rows may be shorter or longer than the titles.
    expect(readCsvContacts("Name\nAnn,1/2/1980").cards).toHaveLength(1);
    expect(readCsvContacts("Name,Birthday\nAnn").cards).toHaveLength(1);
    expect(() => readCsvContacts("Date,Amount\n1/2/24,5")).toThrow("no names");
    expect(() => readCsvContacts("")).toThrow("no names");
  });
  it.each([
    // One day after the 12th tells how the whole file writes its dates.
    [["2/1/1980", "13/1/1980"], false, "day", "1980-01-02"],
    [["2/1/1980", "1/13/1980"], true, "month", "1980-02-01"],
    [["2/1/1980"], true, "day", "1980-01-02"],
    [["2/1/1980"], false, "month", "1980-02-01"],
    // Otherwise nobody can tell, and a guess would be a wrong birthday.
    [["2/1/1980"], undefined, undefined, "2/1/1980"],
    [["2/1/05"], true, "day", "2005-01-02"],
    [["1980-01-02"], true, undefined, "1980-01-02"],
    [["0/0/00"], true, undefined, undefined],
  ] as const)("reads the dates %j, usually day first: %s, by the %s", (dates, usual, by, first) => {
    const text = ["Name,Birthday", ...dates.map((date) => `Ann,${date}`)].join("\n");
    const read = readCsvContacts(text, usual);
    expect(read.dates).toBe(by);
    expect(read.cards[0]?.bday).toBe(first);
  });
  it("keeps an anniversary for the note", () => {
    const { details } = only({ Name: "Ann", Anniversary: "12/6/2010" }, true);
    expect(details.other.map(describeDetail)).toEqual([["Anniversary", "12 June 2010"]]);
  });
});

describe("what a file says, in words for a note", () => {
  it.each([
    ["19900421", "1990-04-21", "21 April 1990"],
    ["1990-04-21T10:30:00Z", "1990-04-21", "21 April 1990"],
    ["--0102", "--01-02", "2 January"],
    ["--01-02", "--01-02", "2 January"],
    // How an iPhone writes a birthday without a year.
    ["1604-01-02", "--01-02", "2 January"],
    ["1604-02-29", "--02-29", "29 February"],
    ["--1332", undefined, "--1332"],
    ["circa 1800", undefined, "circa 1800"],
    ["1990", undefined, "1990"],
  ])("reads the date %s", (value, date, text) => {
    const read = date?.startsWith("--") ? { monthDay: date } : date ? { date } : {};
    expect(readDate(value)).toEqual({ ...read, text });
  });
  it.each([
    ["phone", ["cell", "voice", "pref"], undefined, "Mobile phone"],
    ["phone", ["work", "cell"], undefined, "Work mobile"],
    ["phone", ["work"], undefined, "Work phone"],
    ["phone", ["home", "fax"], undefined, "Home fax"],
    ["phone", ["fax"], undefined, "Fax"],
    ["phone", ["pager"], undefined, "Pager"],
    ["phone", ["main"], undefined, "Main phone"],
    ["phone", ["voice"], "Other", undefined],
    ["phone", ["cell"], "summer house", "Summer house (phone)"],
    ["email", ["internet", "home"], undefined, "Home email"],
    ["email", ["cell"], undefined, undefined],
    ["email", [], "Work", "Work email"],
  ] as const)("names a %s of types %j called %s", (channel, types, label, name) => {
    expect(channelName(channel, types, label)).toBe(name);
  });
  it.each([
    [{ name: "ROLE", value: "Lead", types: [] }, ["Role", "Lead"]],
    [{ name: "X-PHONETIC-FIRST-NAME", value: "An", types: [] }, ["Phonetic first name", "An"]],
    [{ name: "Shoe size", value: "38", types: [] }, ["Shoe size", "38"]],
    [
      { name: "X-SOCIALPROFILE", value: "https://a.example", types: ["pref", "twitter"] },
      ["Twitter", "https://a.example"],
    ],
    [{ name: "IMPP", value: "x-apple:ann", types: ["home"] }, ["Messaging", "ann"]],
    [{ name: "RELATED", value: "Jo", types: [], label: "Other" }, ["Related person", "Jo"]],
    [{ name: "X-ABDATE", value: "--0612", types: [], label: "PROM" }, ["Prom", "12 June"]],
  ])("writes %j as a line", (detail, line) => {
    expect(describeDetail(detail)).toEqual(line);
  });
});
