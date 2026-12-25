// AUTHORED-BY Codex GPT-6.1-Sol
import { Store } from "n3";
import { describe, expect, it } from "vitest";
import { contactAvatar, searchContacts, sectionContacts } from "../src/apps/contacts/lib/list";
import type { ContactData, Snapshot } from "../src/apps/contacts/lib/model";
import {
  applyContactPatch,
  chatGroup,
  composeGroup,
  composeHref,
  contactLabels,
  decodeContactRef,
  displayAddress,
  displayBirthday,
  displayPhone,
  encodeContactRef,
  filterContacts,
  forgetStars,
  homeCountry,
  messageHref,
  postalAddress,
  projectContact,
  readStars,
  shownLabels,
  starredContacts,
  starsKey,
  textHref,
  toggleStar,
  upcomingBirthdays,
} from "../src/apps/contacts/state/data";
import { ALICE, BOOK } from "./contacts-support";

const snap = (data: ContactData): Snapshot<ContactData> => ({
  url: ALICE,
  etag: '"1"',
  dataset: new Store(),
  data,
});
describe("Contacts route references", () => {
  it("round trips book-relative documents and discards subject fragments", () => {
    for (const path of ["people/a.ttl", "people/%C3%A9.ttl", "people/a%20b.ttl"]) {
      const url = new URL(path, BOOK).href;
      const ref = encodeContactRef(BOOK, `${url}#this`);
      expect(ref).toBe(btoa(path).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
      expect(decodeContactRef(BOOK, ref)).toBe(url);
      expect(encodeContactRef(BOOK, path)).toBe(ref);
    }
  });
  it("rejects traversal, off-book origins, query strings, aliases and malformed encodings", () => {
    for (const url of [
      "https://evil.example/people/a",
      "../outside.ttl",
      "people/../../outside.ttl",
      "https://pod.example/alice/contacts-other/a",
      "./",
      "people/a?x=1",
      "https://user:pass@pod.example/alice/contacts/a",
      "people/%2Fetc.ttl",
      "people/%5cetc.ttl",
      "people/%2e%2e/a",
    ])
      expect(() => encodeContactRef(BOOK, url)).toThrow();
    expect(() => encodeContactRef("file:///contacts/book.ttl", "people/a")).toThrow();
    for (const ref of [
      "",
      "a=",
      "!",
      "a",
      btoa("../outside.ttl"),
      btoa("https://evil.example/a"),
      btoa("people/a#this"),
      btoa("people/./a"),
      btoa("people/a?"),
    ])
      expect(() => decodeContactRef(BOOK, ref)).toThrow();
    // Noncanonical trailing base64 bits and embedded controls cannot alias a valid reference.
    expect(() => decodeContactRef(BOOK, "Yh")).toThrow();
  });
});
describe("Contacts presentation and filters", () => {
  it("distinguishes omitted fields from explicit clears for the next lane's editor", () => {
    const original = {
      name: "Mira",
      note: "Keep",
      organization: "Observatory",
      webId: "https://mira.example/#me",
    };
    expect(
      applyContactPatch(original, { name: "Mira Quill", note: undefined, webId: undefined }),
    ).toEqual({ name: "Mira Quill", organization: "Observatory" });
    expect(applyContactPatch(original, {})).toEqual(original);
    expect(original.note).toBe("Keep");
  });
  it("projects bare points and omits absent or blank optional fields", () => {
    expect(
      projectContact(
        snap({
          name: "Mira",
          emails: ["mailto:mira@example.org", ""],
          phones: ["tel:+12025550101", ""],
          organization: "Observatory",
        }),
      ),
    ).toEqual({
      id: `${ALICE}#this`,
      displayName: "Mira",
      emails: ["mira@example.org"],
      phones: ["+1 202 555 0101"],
      organization: "Observatory",
    });
    expect(projectContact(snap({ name: " " }))).toEqual({ id: `${ALICE}#this` });
    expect(
      projectContact(snap({ name: "Mira", emails: [], phones: [], organization: " " })),
    ).toEqual({ id: `${ALICE}#this`, displayName: "Mira" });
    expect(
      projectContact(snap({ name: "Mira", emails: ["bare@example.org"], phones: ["123"] })).emails,
    ).toEqual(["bare@example.org"]);
  });
  it("adapts model-supported values to the strict list subset without changing detail data", () => {
    const unusual = snap({
      name: "Mira\nQuill\u200e",
      organization: "Observatory\r\nSecond floor\tOffice",
      emails: ["mailto:mira@localhost", "mailto:mira@example.org", "mailto:é@example.org"],
      phones: ["tel:+12025550101;ext=42", "tel:123", "tel:unknown", "tel:"],
    });
    const original = structuredClone(unusual.data);
    const projected = projectContact(unusual);
    expect(projected).toMatchObject({
      displayName: "Mira Quill",
      organization: "Observatory Second floor Office",
      emails: ["mira@example.org"],
      phones: ["+1 202 555 0101", "123"],
    });
    const contacts = [projected, { id: "ordinary", displayName: "Ada" }];
    expect(sectionContacts(contacts)).toHaveLength(2);
    expect(searchContacts(contacts, "2025550101")[0]?.contact.id).toBe(projected.id);
    expect(contactAvatar(projected).initials).toBe("MQ");
    expect(unusual.data).toEqual(original);
    expect(displayPhone("tel:+12025550101;ext=42")).toBe("+1 202 555 0101 ext. 42");
    expect(displayPhone("tel:123")).toBe("123");
    // British landlines as they are written there; other countries' numbers as they are kept.
    expect(displayPhone("+441134960000")).toBe("+44 113 496 0000");
    expect(displayPhone("+441614960000")).toBe("+44 161 496 0000");
    expect(displayPhone("+441632960123")).toBe("+44 1632 960123");
    expect(displayPhone("+443069990123")).toBe("+44 306 999 0123");
    expect(displayPhone("+33612345678")).toBe("+33612345678");
    // Not a number at all, and one with an extension in a country whose plan isn't known.
    expect(displayPhone("ask at reception")).toBe("ask at reception");
    expect(displayPhone("tel:+33612345678;ext=7")).toBe("+33612345678 ext. 7");
    // A birthday is a calendar date: never shifted by the reader's time zone (sst-4b1z).
    expect(displayBirthday("1990-04-21", "en-GB")).toBe("21 April 1990");
    expect(displayBirthday("1990-01-01", "en-US")).toBe("January 1, 1990");
    expect(projectContact(snap({ name: "\u200e\n", organization: "\t" }))).toEqual({
      id: `${ALICE}#this`,
    });
  });
  it("resolves label memberships and intersects label and starred filters", () => {
    const contacts = [{ id: "a" }, { id: "b" }];
    const group = {
      url: "group",
      etag: null,
      dataset: new Store(),
      data: { name: "Family", members: ["a"] },
    };
    const empty = { ...group, data: { name: "Empty" } };
    expect(contactLabels("a", [group, empty])).toEqual([group]);
    expect(filterContacts(contacts, new Set())).toEqual(contacts);
    expect(filterContacts(contacts, new Set(["b"]), undefined, true)).toEqual([{ id: "b" }]);
    expect(filterContacts(contacts, new Set(["b"]), group, true)).toEqual([]);
    expect(filterContacts(contacts, new Set(), group)).toEqual([{ id: "a" }]);
    expect(filterContacts(contacts, new Set(), empty)).toEqual([]);
  });
});
describe("WebID-scoped starred store", () => {
  it("persists toggles, isolates accounts and tolerates unavailable/malformed storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    expect(readStars(storage, "alice").size).toBe(0);
    const first = toggleStar(storage, "alice", new Set(), "a");
    expect(first.has("a")).toBe(true);
    expect(readStars(storage, "alice")).toEqual(first);
    expect(readStars(storage, "bob").size).toBe(0);
    expect(toggleStar(storage, "alice", first, "a").size).toBe(0);
    expect(first.has("a")).toBe(true);
    values.set(starsKey("alice"), '["a",4,null,"a"]');
    expect(readStars(storage, "alice")).toEqual(new Set(["a"]));
    values.set(starsKey("alice"), "{}");
    expect(readStars(storage, "alice").size).toBe(0);
    values.set(starsKey("alice"), "broken");
    expect(readStars(storage, "alice").size).toBe(0);
    expect(
      readStars(
        {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {},
        },
        "alice",
      ).size,
    ).toBe(0);
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("postal address display", () => {
  it("maps stored countries to codes or names", () => {
    expect(postalAddress({ street: " 1 Way \n\nUnit 2", country: " us " })).toEqual({
      street: ["1 Way", "Unit 2"],
      locality: "",
      region: "",
      postalCode: "",
      countryCode: "US",
    });
    expect(postalAddress({ locality: "Paris", country: "France" })).toMatchObject({
      countryName: "France",
    });
    // Unassigned two-letter values are neither a code nor a safe name.
    expect(postalAddress({ country: "ZZ" })).not.toHaveProperty("countryName");
    expect(postalAddress({})).toEqual({ street: [], locality: "", region: "", postalCode: "" });
  });
  it("formats by national template and falls back for data the formatter rejects", () => {
    const us = {
      street: "1 Main St",
      locality: "Springfield",
      region: "IL",
      postalCode: "62701",
      country: "US",
    };
    expect(displayAddress(us, "US")).toBe("1 Main St\nSpringfield, IL 62701");
    expect(displayAddress(us, "GB")).toBe("1 Main St\nSpringfield, IL 62701\nUS");
    expect(displayAddress({ locality: "Paris", country: "France" }, "US")).toBe("Paris\nFrance");
    const controls = { street: "a\u0007b", locality: "L", postalCode: "1", country: "X Land" };
    expect(displayAddress(controls, "US")).toBe("a\u0007b\nL 1\nX Land");
    expect(displayAddress({ region: "R" }, "ZZ")).toBe("R");
  });
  it("derives the home country from a locale", () => {
    expect(homeCountry("en-GB")).toBe("GB");
    expect(homeCountry("fr")).toBe("FR");
    expect(homeCountry("es-419")).toBe("US");
    expect(homeCountry("und")).toBe("US");
    expect(homeCountry("not a locale!")).toBe("US");
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("Links to other apps", () => {
  it("addresses Mail and Chat with values that survive a URL", () => {
    expect(composeHref("mailto:a+b@example.org", "c@example.org")).toBe(
      "/mail/compose?to=a%2Bb%40example.org%2Cc%40example.org",
    );
    expect(messageHref("https://bram.example/card#me")).toBe(
      "/chat/new?with=https%3A%2F%2Fbram.example%2Fcard%23me",
    );
  });
});
describe("Upcoming birthdays", () => {
  const born = (id: string, name: string, birthday?: string) => ({
    ...snap({ name, ...(birthday ? { birthday } : {}) }),
    url: `${BOOK}/../people/${id}.ttl`,
  });
  it("gives no age to someone whose year of birth isn't known", () => {
    const person = {
      ...snap({ name: "Noor", birthdayMonthDay: "--12-24" }),
      url: `${BOOK}/../people/n.ttl`,
    };
    const [noor] = upcomingBirthdays([person], new Date(2026, 11, 23));
    expect(noor).toMatchObject({ name: "Noor", date: "2026-12-24", days: 1 });
    expect(noor).not.toHaveProperty("age");
  });
  it("lists the next thirty days across the new year, soonest first", () => {
    const people = [
      born("a", "January", "1990-01-05"),
      born("b", "Today", "1980-12-23"),
      born("c", "Yesterday", "1980-12-22"),
      born("d", "Far", "1980-03-01"),
      born("e", "None"),
      born("f", " ", "1980-12-24"),
      born("g", "Unread", "24 December"),
    ];
    expect(
      upcomingBirthdays(people, new Date(2026, 11, 23, 23, 30)).map(({ name, date, days }) => [
        name,
        date,
        days,
      ]),
    ).toEqual([
      ["Today", "2026-12-23", 0],
      ["January", "2027-01-05", 13],
    ]);
  });
  it("shows a leap day on 1 March in other years", () => {
    expect(
      upcomingBirthdays([born("a", "Leap", "2000-02-29")], new Date(2027, 1, 20))[0]?.date,
    ).toBe("2027-03-01");
  });
});

describe("the Starred label", () => {
  const label = (name: string, members?: string[]) => ({
    url: `https://pod.example/contacts/groups/${name}.ttl`,
    etag: null,
    dataset: new Store(),
    data: { name, ...(members ? { members } : {}) },
  });
  it("gives the stars, with those only this device has, and is not shown as a label", () => {
    const groups = [label("Family", ["f"]), label("Starred", ["a"]), label(" starred", ["b"])];
    expect([...starredContacts([...groups, label("Starred")], new Set(["c"]))]).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(shownLabels(groups)).toEqual([groups[0]]);
  });
  it("leaves on this device only what the address book doesn't have", () => {
    const values = new Map([[starsKey("me"), '["a","b"]']]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    expect(forgetStars(storage, "me", ["a", "z"])).toEqual(new Set(["b"]));
    expect(readStars(storage, "me")).toEqual(new Set(["b"]));
  });
});

describe("writing to several contacts", () => {
  const person = (name: string, emails?: string[]) => ({
    url: `https://pod.example/contacts/people/${name}.ttl`,
    etag: null,
    dataset: new Store(),
    data: { name, ...(emails ? { emails } : {}) },
  });
  it("uses each one's first address once, and counts those without one", () => {
    const people = [
      person("a", ["mailto:a@example.org", "mailto:other@example.org"]),
      person("b", ["mailto:a@example.org"]),
      person("c", ["mailto:not an address"]),
      person("d"),
    ];
    expect(composeGroup(people)).toEqual({
      href: "/mail/compose?to=a%40example.org",
      without: 2,
      tooMany: false,
    });
    expect(composeGroup(people.slice(3))).toEqual({ without: 1, tooMany: false });
  });
  it("offers no link longer than a server takes", () => {
    const crowd = Array.from({ length: 400 }, (_, index) =>
      person(`p${index}`, [`mailto:person${index}@example.org`]),
    );
    expect(composeGroup(crowd)).toEqual({ without: 0, tooMany: true });
  });
  it("chats with everyone who has a Solid account, once, and never with the reader", () => {
    const account = (name: string, webId?: string) => {
      const contact = person(name);
      return { ...contact, data: { ...contact.data, ...(webId ? { webId } : {}) } };
    };
    const own = "https://me.example/card#me";
    const ada = account("a", "https://ada.example/card#me");
    const bram = account("b", "https://bram.example/card#me");
    const crowd = (size: number) =>
      Array.from({ length: size }, (_, index) =>
        account(`p${index}`, `https://p${index}.example/`),
      );
    expect(
      chatGroup(
        [ada, bram, ada, account("c"), account("d", "javascript:alert(1)"), account("me", own)],
        own,
      ),
    ).toEqual({
      people: 2,
      without: 2,
      tooMany: false,
      href: "/chat/new?with=https%3A%2F%2Fada.example%2Fcard%23me&with=https%3A%2F%2Fbram.example%2Fcard%23me",
    });
    expect(chatGroup([ada], own).href).toBe(messageHref("https://ada.example/card#me"));
    expect(chatGroup([account("c")], own)).toEqual({ people: 0, without: 1, tooMany: false });
    expect(chatGroup([account("me", own)], own)).toEqual({ people: 0, without: 0, tooMany: false });
    expect(chatGroup(crowd(50), own).href).toBeDefined();
    expect(chatGroup(crowd(51), own)).toEqual({ people: 51, without: 0, tooMany: true });
  });
  it("texts a number without its extension", () => {
    expect(textHref("tel:+12025550100;ext=12")).toBe("sms:+12025550100");
    expect(textHref("87121")).toBe("sms:87121");
  });
});
