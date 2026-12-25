// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6

import {
  birthdayMonthDayOrUndefined,
  birthdayOrUndefined,
  phoneIri,
} from "@jeswr/solid-task-model/contacts";
import { z } from "zod";
import type { ContactAddress, ContactData } from "./model";
import { MAX_ADDRESSES } from "./model/data";
import { keepPhone, type PhoneRegion } from "./phone";
import { type PointField, pointKind, pointTypes, withPointKind } from "./points";
import { MAX_ADDRESS_COMPONENT_LENGTH, MAX_STREET_LINES } from "./postal/types";

export { phoneRegion } from "./list/region";

/** Absolute HTTPS, with HTTP reserved for local development. Never accept URL credentials. */
export function secureContactUrl(value: string): boolean {
  if (!/^https?:\/\//.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      (url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}
export interface PhoneOptions {
  /** The country a number without + is read in. Without one, it is kept as it was typed. */
  region?: PhoneRegion | undefined;
  /** The contact's stored numbers, kept as they are while unchanged, whoever wrote them. */
  stored?: readonly string[] | undefined;
}
const bare = (input: string) => input.trim().replace(/^tel:/i, "");
/**
 * The number to store for what was typed, without `tel:`, or undefined when it cannot be one, as
 * with letters. A short or local number, or a code such as *100#, is stored as it was typed. An
 * extension goes with its number.
 */
export function phoneToStore(
  input: string,
  { region, stored = [] }: PhoneOptions = {},
): string | undefined {
  const value = bare(input);
  if (stored.includes(value)) return value.replace(/ ext\. (\d+)$/, ";ext=$1").replace(/#/g, "%23");
  const kept = keepPhone(value, region);
  if (kept) return kept.extension ? `${kept.number};ext=${kept.extension}` : kept.number;
  return phoneIri(value)?.slice(4);
}
/** A stored number as the form shows it, with an extension as people write it. */
export const shownPhone = (value: string) =>
  bare(value)
    .replace(/;ext=(\d+)$/i, " ext. $1")
    // A code such as *100#, whose # an address can't hold.
    .replace(/%23/g, "#");
const phoneField = (options?: PhoneOptions) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (!value || phoneToStore(value, options) !== undefined) return;
      ctx.addIssue({
        code: "custom",
        message: "Enter a phone number. The note can hold anything else.",
      });
    });
// AUTHORED-BY Claude Opus 5.5
const tooLong = "This address is too long.";
export const ADDRESS_PARTS = ["street", "locality", "region", "postalCode", "country"] as const;
export type AddressFormValues = {
  kind: "" | "home" | "work";
} & Record<(typeof ADDRESS_PARTS)[number], string>;
export const emptyAddress = (): AddressFormValues => ({
  kind: "",
  street: "",
  locality: "",
  region: "",
  postalCode: "",
  country: "",
});
function addressData(address: AddressFormValues): ContactAddress | undefined {
  const data: ContactAddress = {};
  // Normalise line endings and drop blank street lines; the stored value keeps one line per row.
  const street = address.street
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  if (street) data.street = street;
  for (const part of ["locality", "region", "postalCode", "country"] as const)
    if (address[part]) data[part] = address[part];
  if (!Object.keys(data).length) return undefined;
  if (address.kind) data.kind = address.kind;
  return data;
}
const addressRow = z.object({
  kind: z.enum(["", "home", "work"]),
  street: z.string().trim(),
  locality: z.string().trim(),
  region: z.string().trim(),
  postalCode: z.string().trim(),
  country: z.string().trim(),
});
const rowsKey = (rows: readonly AddressFormValues[]) =>
  JSON.stringify(rows.map((row) => [row.kind, ...ADDRESS_PARTS.map((part) => row[part].trim())]));
/**
 * Limits apply once the addresses change: a contact another app wrote past them stays
 * editable (its other fields) without first having to delete address data.
 */
function addressList(initial: readonly AddressFormValues[] | undefined) {
  const unchanged = initial && rowsKey(initial);
  return z.array(addressRow).superRefine((rows, ctx) => {
    if (rowsKey(rows) === unchanged) return;
    if (rows.length > MAX_ADDRESSES)
      ctx.addIssue({
        code: "custom",
        message: `A contact can have at most ${MAX_ADDRESSES} addresses.`,
      });
    rows.forEach((row, index) => {
      for (const part of ADDRESS_PARTS) {
        const limit =
          part === "street"
            ? MAX_STREET_LINES * MAX_ADDRESS_COMPONENT_LENGTH
            : MAX_ADDRESS_COMPONENT_LENGTH;
        if (row[part].length > limit)
          ctx.addIssue({ code: "custom", path: [index, part], message: tooLong });
      }
    });
  });
}
/**
 * A photo address must be https (or http on localhost). The contact's existing photo is
 * accepted unchanged, even an http one another app wrote, so it never blocks an unrelated
 * edit (review L7).
 */
function photoField(initial?: string) {
  return z
    .string()
    .trim()
    .refine(
      (value) => value === "" || value === initial || secureContactUrl(value),
      "Enter an image address that starts with https://.",
    );
}
/** An email, or one the contact already has, kept as it is whoever wrote it. */
const emailField = (stored: readonly string[] = []) =>
  z
    .string()
    .trim()
    .refine(
      (value) =>
        value === "" ||
        stored.includes(value) ||
        z.email().safeParse(value.replace(/^mailto:/i, "")).success,
      "Enter a valid email address.",
    );
/** An account address, or the one the contact already has. */
const accountField = (stored?: string) =>
  z
    .string()
    .trim()
    .refine(
      (value) => value === "" || value === stored || secureContactUrl(value),
      "Enter the whole account address, starting with https://.",
    );
/** A web address: `https://` may be left out, as people write it. */
export function websiteToStore(input: string): string | undefined {
  const value = input.trim();
  const whole = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  if (/[\s\\<>"{}|^`]/.test(whole) || !URL.canParse(whole)) return undefined;
  const url = new URL(whole);
  const sound =
    /^https?:$/.test(url.protocol) && !url.username && !url.password && url.hostname.includes(".");
  return sound ? url.href : undefined;
}
/** A web address, or one the contact already has. */
const websiteField = (stored: readonly string[] = []) =>
  z
    .string()
    .trim()
    .refine(
      (value) => value === "" || stored.includes(value) || websiteToStore(value) !== undefined,
      "Enter a web address, such as example.org.",
    );
/** What a phone or email is for, and the types it was read with. */
const point = { kind: z.string(), types: z.array(z.string()) };
const BIRTHDAY = "Choose a day and a month that exist. The year can be left out.";
/** `YYYY-MM-DD`, or `--MM-DD` without the year. What is typed so far may be less. */
const soundBirthday = (value: string) =>
  birthdayOrUndefined(value) === value || birthdayMonthDayOrUndefined(value) === value;
const birthdayField = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!value || soundBirthday(value)) return;
    const year = /^(\d*)-/.exec(value)?.[1] ?? "";
    ctx.addIssue({
      code: "custom",
      message:
        year && year.length !== 4
          ? "Enter all four digits of the year, or leave it out."
          : BIRTHDAY,
    });
  });
const contactFormBase = z.object({
  name: z.string().trim(),
  organization: z.string().trim(),
  jobTitle: z.string().trim(),
  emails: z.array(z.object({ value: emailField(), ...point })),
  phones: z.array(z.object({ value: phoneField(), ...point })),
  websites: z.array(z.object({ value: websiteField() })),
  webId: accountField(),
  note: z.string().trim(),
  birthday: birthdayField,
  photo: photoField(),
  labels: z.array(z.string()),
  addresses: z.array(addressRow),
});
/**
 * The form's schema; pass the contact's loaded addresses so unchanged ones skip the limits,
 * its loaded photo so an unchanged one is accepted, how to read phone numbers, and its loaded
 * emails and account address, which are accepted while unchanged.
 */
export function contactFormSchemaFor(
  initial?: readonly AddressFormValues[],
  photo?: string,
  phone?: PhoneOptions,
  stored?: { emails: readonly string[]; websites: readonly string[]; webId: string },
) {
  return contactFormBase
    .extend({
      emails: z.array(z.object({ value: emailField(stored?.emails), ...point })),
      websites: z.array(z.object({ value: websiteField(stored?.websites) })),
      webId: accountField(stored?.webId),
      addresses: addressList(initial),
      photo: photoField(photo),
      phones: z.array(z.object({ value: phoneField(phone), ...point })),
    })
    .superRefine(({ name, organization }, ctx) => {
      if (!name && !organization)
        ctx.addIssue({
          code: "custom",
          path: ["name"],
          message: "Enter a name or an organisation.",
        });
    });
}
export const contactFormSchema = contactFormSchemaFor();
export type ContactFormValues = z.infer<typeof contactFormSchema>;
/** An empty phone or email. */
export const emptyPoint = () => ({ value: "", kind: "", types: [] as string[] });
/** A new contact starts with an empty email and phone; editing shows only what is there. */
export function contactFormDefaults(
  data: ContactData = { name: "" },
  labels: string[] = [],
  blanks = true,
): ContactFormValues {
  const points = (field: PointField, shown: (value: string) => string) => {
    const rows = (data[field] ?? []).map((value) => {
      const types = [...pointTypes(data, field, value)];
      return { value: shown(value), kind: pointKind(types), types };
    });
    return rows.length || !blanks ? rows : [emptyPoint()];
  };
  return {
    name: data.name,
    organization: data.organization ?? "",
    jobTitle: data.jobTitle ?? "",
    emails: points("emails", (value) => value.replace(/^mailto:/i, "")),
    phones: points("phones", shownPhone),
    websites: (data.websites ?? []).map((value) => ({ value })),
    addresses: (data.addresses ?? []).map((address) => ({
      kind: address.kind ?? "",
      street: address.street ?? "",
      locality: address.locality ?? "",
      region: address.region ?? "",
      postalCode: address.postalCode ?? "",
      country: address.country ?? "",
    })),
    webId: data.webId ?? "",
    note: data.note ?? "",
    birthday: data.birthday ?? data.birthdayMonthDay ?? "",
    photo: data.photo ?? "",
    labels,
  };
}
/** Explicit undefined clears optional fields through ContactPatch. */
export function contactFormData(
  values: ContactFormValues,
  schema = contactFormSchema,
  phone?: PhoneOptions,
) {
  const clean = schema.parse(values);
  const points = (field: PointField, address: (value: string) => string) => {
    const types = new Map<string, string[]>();
    // The first of two rows with one address says what it is for.
    for (const { value, kind, types: before } of clean[field])
      if (value && !types.has(address(value)))
        types.set(address(value), withPointKind(before, kind));
    return { values: [...types.keys()], types: Object.fromEntries(types) };
  };
  const emails = points("emails", (value) => `mailto:${value.replace(/^mailto:/i, "")}`);
  const phones = points("phones", (value) => `tel:${phoneToStore(value, phone)}`);
  const websites = clean.websites.flatMap(({ value }) =>
    value ? (websiteToStore(value) ?? value) : [],
  );
  const monthDay = clean.birthday.startsWith("--");
  return {
    // A company needs no person's name: it is listed by its own.
    name: clean.name || clean.organization,
    organization: clean.organization || undefined,
    jobTitle: clean.jobTitle || undefined,
    emails: emails.values,
    emailTypes: emails.values.length ? emails.types : undefined,
    phones: phones.values,
    phoneTypes: phones.values.length ? phones.types : undefined,
    websites: websites.length ? [...new Set(websites)] : undefined,
    addresses: clean.addresses
      .map(addressData)
      .filter((address): address is ContactAddress => address !== undefined),
    webId: clean.webId ? new URL(clean.webId).href : undefined,
    note: clean.note || undefined,
    birthday: monthDay ? undefined : clean.birthday || undefined,
    birthdayMonthDay: monthDay ? clean.birthday : undefined,
    photo: clean.photo ? new URL(clean.photo).href : undefined,
  };
}
