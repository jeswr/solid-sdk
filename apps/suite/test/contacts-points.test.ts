// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { lastNameFirst, sectionByLastName } from "../src/apps/contacts/lib/list/surname";
import {
  comparableTypes,
  firstTypes,
  kindName,
  newTypes,
  pointKind,
  pointKinds,
  pointTypes,
  withPointKind,
} from "../src/apps/contacts/lib/points";
import { channelTypes } from "../src/apps/contacts/lib/vcard/describe";

const TEL = "tel:+12025550123";
const MAIL = "mailto:mira@example.org";
const old = { name: "Mira", created: new Date("2026-03-01T00:00:00Z") };

describe("what a phone or email is for", () => {
  it.each([
    [[], ""],
    [["voice", "text"], ""],
    [["mobile", "voice"], "mobile"],
    [["fax", "work"], "work fax"],
    [["home", "work"], "work"],
  ])("names %s", (types, kind) => expect(pointKind(types)).toBe(kind));
  it("changes only what was chosen", () => {
    const other = "http://www.w3.org/2006/vcard/ns#Other";
    expect(withPointKind(["work", "text"], "home fax")).toEqual(["home", "fax", "text"]);
    expect(withPointKind(["work", other], "")).toEqual([]);
    expect(withPointKind(["home", "work"], "work")).toEqual(["home", "work"]);
  });
  it("offers an unusual one a contact already has", () => {
    expect(pointKinds("emails", "")).toEqual(["home", "work"]);
    expect(pointKinds("emails", "work")).toEqual(["home", "work"]);
    expect(pointKinds("phones", "home pager")).toContain("home pager");
    expect([kindName("work fax"), kindName("")]).toEqual(["Work fax", ""]);
  });
  it("compares the usual types as none", () => {
    expect(comparableTypes("phones", undefined)).toBe("");
    expect(comparableTypes("phones", { [TEL]: ["mobile"] })).toBe("");
    expect(comparableTypes("phones", { b: ["work", "fax"], a: [] })).toBe(
      comparableTypes("phones", { a: [], b: ["fax", "work"] }),
    );
  });
});

describe("what an address book calls a phone or email", () => {
  it.each([
    [["WORK", "FAX"], "", ["work", "fax"]],
    [["cell", "home"], "", ["home", "mobile"]],
    [["pager"], "", ["pager"]],
    [["text", "video", "textphone"], "", ["text", "video", "textphone"]],
    // Outlook's one word for two things.
    [["Home_Fax"], "", ["home", "fax"]],
    [[], "iPhone", ["mobile"]],
    [["other"], "Other", []],
  ])("reads %s called %j", (types, label, found) =>
    expect(
      channelTypes(
        types.map((type) => type.toLowerCase()),
        label,
      ),
    ).toEqual({ types: found }));
  it("sets a name of its own apart, with the types beside it", () => {
    expect(channelTypes(["home"], "summer house")).toEqual({
      types: ["home"],
      own: "Summer house",
    });
    expect(channelTypes(["boat"], "Boat")).toEqual({ types: [], own: "Boat" });
    expect(channelTypes(["work", "car"])).toEqual({ types: ["work"], own: "Car" });
    expect(channelTypes([], "Main")).toEqual({ types: [], own: "Main" });
  });
});

describe("contacts from before there were labels", () => {
  it("never mistakes a new contact's own label for one that nobody chose", () => {
    const data = { name: "New", phones: [TEL], phoneTypes: { [TEL]: ["mobile"] } };
    expect(newTypes(data)).toEqual({ phoneTypes: { [TEL]: ["mobile", "voice"] } });
    expect(newTypes({ name: "New", phones: [TEL] })).toEqual({});
  });
  it("shows none that nobody chose", () => {
    expect(pointTypes({ ...old, phones: [TEL] }, "phones", TEL)).toEqual([]);
    expect(pointTypes({ name: "Mira", emails: [MAIL] }, "emails", MAIL)).toEqual(["home"]);
    const chosen = { ...old, phones: [TEL], phoneTypes: { [TEL]: ["work"] } };
    expect(pointTypes(chosen, "phones", TEL)).toEqual(["work"]);
    expect(pointTypes(chosen, "phones", "tel:1")).toEqual([]);
  });
  it("keeps the rest unlabelled once one is chosen", () => {
    const before = { ...old, phones: [TEL], emails: [MAIL] };
    expect(firstTypes(before, { phoneTypes: { [TEL]: ["work"] } })).toEqual({
      phoneTypes: { [TEL]: ["work"] },
      emailTypes: { [MAIL]: [] },
    });
    expect(firstTypes({ ...old, emails: [MAIL] }, { emailTypes: { [MAIL]: ["work"] } })).toEqual({
      emailTypes: { [MAIL]: ["work"] },
    });
    expect(firstTypes(before, { note: "x" } as never)).toEqual({});
    expect(firstTypes({ name: "New" }, { phoneTypes: { [TEL]: ["work"] } })).toEqual({});
  });
  it.each([
    ["phones", TEL, "mobile"],
    ["emails", MAIL, "home"],
  ] as const)("shows the usual label on its only one of the %s, once chosen", (field, value, kind) => {
    const key = field === "phones" ? "phoneTypes" : "emailTypes";
    const before = { ...old, [field]: [value] };
    const types = firstTypes(before, { [key]: { [value]: [kind] } });
    const after = { ...before, ...types };
    expect(comparableTypes(field, after[key])).not.toBe("");
    expect(pointKind(pointTypes(after, field, value))).toBe(kind);
  });
  it("has nothing to keep once they are all gone", () => {
    expect(firstTypes({ ...old, phones: [TEL] }, { phones: [], phoneTypes: {} })).toEqual({});
  });
});

describe("sorting by last name", () => {
  it.each([
    ["Mira Quill", "Quill", "Mira"],
    ["Mary Ann Lee", "Lee", "Mary Ann"],
    ["Sam Briar, Jr.", "Briar", "Sam Jr."],
    ["Cher", "Cher", undefined],
    ["Sam Jr", "Jr", "Sam"],
  ])("finds it in %s", (name, familyName, givenName) =>
    expect(lastNameFirst(name)).toEqual({ familyName, ...(givenName && { givenName }) }));
  it("gives the contacts back as they were, a company under its own name", () => {
    const contacts = [
      { id: "1", displayName: "Zoe Adams" },
      { id: "2", displayName: "Bright Zebra", organization: "Bright Zebra" },
      { id: "3", displayName: "Ada Byron" },
      { id: "4" },
    ];
    expect(sectionByLastName(contacts)).toEqual([
      { label: "A", contacts: [contacts[0]] },
      { label: "B", contacts: [contacts[2] && contacts[1], contacts[2]].sort() },
      { label: "#", contacts: [contacts[3]] },
    ]);
  });
});

describe("a plain link beside what the older version wrote", () => {
  const before = { ...old, phones: [TEL], phoneTypes: { [TEL]: [] }, emails: [MAIL] };
  it("doesn't bring back a label that nobody chose", () => {
    expect(pointTypes(before, "emails", MAIL)).toEqual([]);
  });
  it("still shows one that is chosen", () => {
    const { emailTypes } = firstTypes(before, { emailTypes: { [MAIL]: ["home"] } });
    expect(emailTypes?.[MAIL]).toHaveLength(2);
    expect(pointTypes({ ...before, emailTypes: emailTypes ?? {} }, "emails", MAIL)).toContain(
      "home",
    );
  });
});

describe("names that are hard to sort", () => {
  // These used to give an empty last name, which stopped the whole list from opening.
  it.each([
    ["Amir Vale , PhD", "Vale"],
    ["Smith ,", "Smith"],
    ["Dr. , MD", "MD"],
    ["...", "..."],
  ])("%s goes under %s", (name, familyName) => {
    expect(lastNameFirst(name).familyName).toBe(familyName);
    expect(sectionByLastName([{ id: "a", displayName: name }])).toHaveLength(1);
  });
});
