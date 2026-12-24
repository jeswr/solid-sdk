// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it } from "vitest";
import {
  type AddressFormValues,
  type ContactFormValues,
  contactFormData,
  contactFormDefaults,
  contactFormSchema,
  contactFormSchemaFor,
  emptyAddress,
  phoneForNote,
  phoneRegion,
  phoneToStore,
  secureContactUrl,
} from "../src/apps/contacts/lib/form-schema";

describe("contact form validation and normalization", () => {
  it.each([
    "https://example.org/id#me",
    "http://localhost:3000/me",
    "http://127.0.0.1:3000",
    "http://[::1]/me",
  ])("accepts %s", (url) => expect(secureContactUrl(url)).toBe(true));
  it.each([
    "/relative",
    "https://example.org/ a",
    "https://example.org\\evil",
    "https://[",
    "https://user:secret@example.org/",
    "http://example.org/",
    "http://localhost.evil/",
    "javascript:alert(1)",
  ])("rejects %s", (url) => expect(secureContactUrl(url)).toBe(false));
  it("supplies raw editable defaults and retains multiple values", () => {
    expect(contactFormDefaults()).toEqual({
      name: "",
      organization: "",
      emails: [{ value: "" }],
      phones: [{ value: "" }],
      addresses: [],
      webId: "",
      note: "",
      birthday: "",
      photo: "",
      labels: [],
    });
    const values = contactFormDefaults(
      {
        name: "Mira",
        emails: ["mailto:mira@example.org", "other@example.org"],
        phones: ["tel:+12025550123", "+442079460018"],
        organization: "Org",
        note: "Note",
        webId: "https://example.org/",
      },
      ["label"],
    );
    expect(values.emails).toEqual([{ value: "mira@example.org" }, { value: "other@example.org" }]);
    expect(values.phones).toEqual([{ value: "+12025550123" }, { value: "+442079460018" }]);
    expect(values).toMatchObject({
      labels: ["label"],
      organization: "Org",
      note: "Note",
      webId: "https://example.org/",
    });
    expect(contactFormDefaults({ name: "a", emails: [], phones: [] }).emails).toEqual([
      { value: "" },
    ]);
  });
  it("trims fields, drops blank rows, canonicalizes IRIs and clears optional values", () => {
    const values = {
      ...contactFormDefaults(),
      name: "  Mira  ",
      organization: " Org ",
      note: " Note ",
      webId: " https://EXAMPLE.org ",
      emails: [
        { value: " Mira@example.org " },
        { value: "mailto:other@example.org" },
        { value: " " },
      ],
      phones: [{ value: " tel:+1 (202) 555-0123 " }, { value: "" }],
    };
    expect(contactFormData(values)).toEqual({
      name: "Mira",
      organization: "Org",
      note: "Note",
      webId: "https://example.org/",
      emails: ["mailto:Mira@example.org", "mailto:other@example.org"],
      phones: ["tel:+12025550123"],
      addresses: [],
    });
    expect(contactFormData({ ...contactFormDefaults(), name: "Mira" })).toEqual({
      name: "Mira",
      emails: [],
      phones: [],
      addresses: [],
      organization: undefined,
      note: undefined,
      webId: undefined,
    });
  });
  // AUTHORED-BY Claude Opus 5.5
  it("edits a birthday and an https photo, refusing impossible dates and insecure images (sst-4b1z)", () => {
    expect(
      contactFormDefaults({
        name: "Mira",
        birthday: "1990-04-21",
        photo: "https://a.example/p.jpg",
      }),
    ).toMatchObject({ birthday: "1990-04-21", photo: "https://a.example/p.jpg" });
    expect(
      contactFormData({
        ...contactFormDefaults(),
        name: "Mira",
        birthday: " 1990-04-21 ",
        photo: " https://A.example/p.jpg ",
      }),
    ).toMatchObject({ birthday: "1990-04-21", photo: "https://a.example/p.jpg" });
    const messages = (values: Partial<ContactFormValues>) =>
      contactFormSchema
        .safeParse({ ...contactFormDefaults(), name: "Mira", ...values })
        .error?.issues.map((issue) => issue.message);
    expect(messages({ birthday: "1990-02-30" })).toEqual([
      "Enter a real date, such as 1990-04-21.",
    ]);
    expect(messages({ birthday: "21/04/1990" })).toEqual([
      "Enter a real date, such as 1990-04-21.",
    ]);
    expect(messages({ photo: "http://a.example/p.jpg" })).toEqual([
      "Enter an image address that starts with https://.",
    ]);
    expect(messages({ photo: "javascript:alert(1)" })).toHaveLength(1);
    // An existing http photo is accepted while unchanged; a new http one is still refused (L7).
    const loaded = contactFormDefaults({ name: "Mira", photo: "http://a.example/p.jpg" });
    const schema = contactFormSchemaFor(loaded.addresses, loaded.photo);
    expect(schema.safeParse({ ...loaded, note: "edited" }).success).toBe(true);
    expect(schema.safeParse({ ...loaded, photo: "http://b.example/p.jpg" }).success).toBe(false);
    expect(schema.safeParse({ ...loaded, photo: "" }).success).toBe(true);
  });
  it("edits postal addresses: defaults, trimming, blank street lines and empty rows", () => {
    const defaults = contactFormDefaults({
      name: "Mira",
      addresses: [
        { kind: "work", street: "1 Way\nUnit 2", locality: "Paris", country: "France" },
        { postalCode: "12345" },
      ],
    });
    expect(defaults.addresses).toEqual([
      {
        kind: "work",
        street: "1 Way\nUnit 2",
        locality: "Paris",
        region: "",
        postalCode: "",
        country: "France",
      },
      { kind: "", street: "", locality: "", region: "", postalCode: "12345", country: "" },
    ]);
    const [work, code] = defaults.addresses as [AddressFormValues, AddressFormValues];
    expect(emptyAddress()).toEqual({ ...code, postalCode: "" });
    const blank = {
      kind: "home" as const,
      street: " \n ",
      locality: "",
      region: "",
      postalCode: "",
      country: " ",
    };
    expect(
      contactFormData({
        ...defaults,
        addresses: [
          {
            ...work,
            street: "  1 Way \r\n\r\n Unit 2\r",
            region: " IDF ",
          },
          code,
          blank,
        ],
      }).addresses,
    ).toEqual([
      {
        kind: "work",
        street: "1 Way\nUnit 2",
        locality: "Paris",
        region: "IDF",
        country: "France",
      },
      { postalCode: "12345" },
    ]);
    const long = contactFormSchema.safeParse({
      ...defaults,
      addresses: [{ ...blank, locality: "x".repeat(257), street: "y".repeat(2049) }],
    });
    expect(long.success).toBe(false);
    const crowded = contactFormSchema.safeParse({
      ...defaults,
      addresses: Array.from({ length: 17 }, () => blank),
    });
    expect(crowded.success).toBe(false);
    if (!crowded.success)
      expect(crowded.error.issues.map((issue) => issue.message)).toEqual([
        "A contact can have at most 16 addresses.",
      ]);
    if (!long.success)
      expect(long.error.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([
        ["addresses.0.street", "This address is too long."],
        ["addresses.0.locality", "This address is too long."],
      ]);
    // Addresses loaded past the limits pass while unchanged (padding aside), and fail once edited.
    const loaded = Array.from({ length: 17 }, () => ({ ...blank, locality: "x".repeat(300) }));
    const schema = contactFormSchemaFor(loaded);
    const padded = loaded.map((row) => ({ ...row, locality: ` ${row.locality} ` }));
    expect(schema.safeParse({ ...defaults, addresses: padded }).success).toBe(true);
    expect(contactFormData({ ...defaults, addresses: loaded }, schema).addresses).toHaveLength(17);
    expect(schema.safeParse({ ...defaults, addresses: loaded.slice(1) }).success).toBe(false);
  });
  it("requires a name or organisation, valid email, a phone without extension and a secure WebID", () => {
    const invalid = contactFormSchema.safeParse({
      ...contactFormDefaults(),
      name: " ",
      emails: [{ value: "broken" }],
      phones: [{ value: "not a phone" }],
      webId: "http://example.org/",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success)
      expect(invalid.error.issues.map((issue) => issue.path.join("."))).toEqual([
        "emails.0.value",
        "phones.0.value",
        "webId",
        "name",
      ]);
    expect(
      contactFormSchema.safeParse({
        ...contactFormDefaults(),
        name: "Mira",
        phones: [{ value: "+12025550123 ext. 01" }],
      }).success,
    ).toBe(false);
    expect(() => contactFormData(contactFormDefaults())).toThrow();
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("Phone numbers as people type them", () => {
  it.each([
    // The library's own plans.
    ["020 7946 0018", "GB", "+442079460018"],
    ["(202) 555-0123", "US", "+12025550123"],
    ["tel:+1 202 555 0123", undefined, "+12025550123"],
    // United Kingdom areas it does not have.
    ["0161 496 0000", "GB", "+441614960000"],
    ["+44 1382 200000", undefined, "+441382200000"],
    // Any other country, once it has its code.
    ["+32 470 12 34 56", undefined, "+32470123456"],
    ["0032 470 12 34 56", "GB", "+32470123456"],
    ["+44 (0)20 7946 0018", "US", "+442079460018"],
    // Ordinary numbers that no numbering plan has, or that have no country to be read in.
    ["87121", "GB", "87121"],
    ["999", "GB", "999"],
    ["0207/9460018", "GB", "+442079460018"],
    ["020 7946 0018", undefined, "02079460018"],
    ["912 345 678", "GB", "912345678"],
  ] as const)("reads %s in %s as %s", (input, region, stored) =>
    expect(phoneToStore(input, { region })).toBe(stored));
  it.each([
    ["+12025550123 ext. 4", "US"],
    ["*123#", "GB"],
    ["call me", "GB"],
  ] as const)("refuses %s in %s", (input, region) =>
    expect(phoneToStore(input, { region })).toBeUndefined());
  it("keeps a stored number another app wrote while it is unchanged", () => {
    const phone = { region: undefined, stored: ["0123 456"] };
    const schema = contactFormSchemaFor(undefined, undefined, phone);
    const values = { ...contactFormDefaults({ name: "Mira", phones: ["tel:0123 456"] }) };
    expect(contactFormData(values, schema, phone).phones).toEqual(["tel:0123 456"]);
    const changed = { ...values, phones: [{ value: "0123 457" }] };
    expect(contactFormData(changed, schema, phone).phones).toEqual(["tel:0123457"]);
  });
  it("says what can't be saved, and how the note can hold it", () => {
    const message = (value: string) =>
      contactFormSchemaFor(undefined, undefined, { region: "GB" }).safeParse({
        ...contactFormDefaults({ name: "Mira" }),
        phones: [{ value }],
      }).error?.issues[0]?.message;
    expect(message("+44 20 7946 0018 ext 5")).toMatch(/^An extension can't be saved/);
    expect(message("0800 FLOWERS")).toMatch(/^Enter a phone number/);
    expect(phoneForNote("020 7946 0018 ext 5", { region: "GB" })).toEqual({
      phone: "+442079460018",
      line: "Phone: 020 7946 0018 ext 5",
    });
    expect(phoneForNote("tel:0800 FLOWERS")).toEqual({ phone: "", line: "Phone: 0800 FLOWERS" });
  });
  it("saves a company without a person's name under its own name", () => {
    // Used to refuse a plumber with a phone number and no name.
    const company = {
      ...contactFormDefaults(),
      organization: "Ace Plumbing",
      phones: [{ value: "87121" }],
    };
    expect(contactFormData(company)).toMatchObject({
      name: "Ace Plumbing",
      organization: "Ace Plumbing",
      phones: ["tel:87121"],
    });
  });
  it("reads local numbers in a country whose plan is known", () => {
    expect(phoneRegion("GB")).toBe("GB");
    expect(phoneRegion("PT")).toBeUndefined();
  });
  // US English is the default language of many browsers outside the US.
  it.each([
    ["US", "America/Chicago", "US"],
    ["US", "Europe/Berlin", undefined],
    ["GB", "Europe/London", "GB"],
    ["GB", "UTC", "GB"],
  ])("reads local numbers in %s with clocks in %s as %s", (country, zone, region) =>
    expect(phoneRegion(country, zone)).toBe(region));
  it("goes by the language where the browser can't list a country's time zones", () => {
    const list = Object.getOwnPropertyDescriptor(Intl.Locale.prototype, "getTimeZones");
    Object.defineProperty(Intl.Locale.prototype, "getTimeZones", {
      configurable: true,
      value: undefined,
    });
    try {
      expect(phoneRegion("US", "Europe/Berlin")).toBe("US");
    } finally {
      Object.defineProperty(Intl.Locale.prototype, "getTimeZones", list as PropertyDescriptor);
    }
  });
  it("omits empty rows on request", () => {
    expect(contactFormDefaults({ name: "Mira" }, [], false)).toMatchObject({
      emails: [],
      phones: [],
    });
  });
});

describe("values the contact already has", () => {
  const stored = { emails: ["alice@intranet"], webId: "http://alice.example/#me" };
  const values = {
    ...contactFormDefaults({ name: "Alice" }),
    emails: [{ value: "alice@intranet" }],
    webId: "http://alice.example/#me",
  };
  it("accepts an unusual email or account address while it is unchanged", () => {
    const schema = contactFormSchemaFor([], "", undefined, stored);
    expect(schema.safeParse(values).success).toBe(true);
    expect(contactFormData(values, schema)).toMatchObject({
      emails: ["mailto:alice@intranet"],
      webId: "http://alice.example/#me",
    });
  });
  it("still refuses a different one, or the same one on a new contact", () => {
    const schema = contactFormSchemaFor([], "", undefined, stored);
    expect(schema.safeParse({ ...values, webId: "http://bob.example/#me" }).success).toBe(false);
    expect(schema.safeParse({ ...values, emails: [{ value: "bob@intranet" }] }).success).toBe(
      false,
    );
    expect(contactFormSchema.safeParse(values).success).toBe(false);
  });
});
