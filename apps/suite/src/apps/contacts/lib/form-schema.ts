// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6

import { birthdayOrUndefined } from "@jeswr/solid-task-model/contacts";
import { z } from "zod";
import type { ContactAddress, ContactData } from "./model";
import { MAX_ADDRESSES } from "./model/data";
import { normalisePhoneNumber, type PhoneRegion, SUPPORTED_PHONE_REGIONS } from "./phone";
import { MAX_ADDRESS_COMPONENT_LENGTH, MAX_STREET_LINES } from "./postal/types";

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
  /** The country a number without + is read in. Without one, such a number is refused. */
  region?: PhoneRegion | undefined;
  /** The contact's stored numbers, kept as they are while unchanged, whoever wrote them. */
  stored?: readonly string[] | undefined;
}
/** The time zones a country keeps, where the browser knows them. */
function timeZones(country: string): readonly string[] | undefined {
  const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & {
    getTimeZones?(): string[] | undefined;
  };
  return locale.getTimeZones?.();
}
/**
 * The country to read local numbers in, when the phone library has its numbering plan. With the
 * device's `timeZone`, only when that country keeps it: US English is the language of many
 * browsers outside the US, and a local number there would be saved as a US one. Then the person is
 * asked for the country code instead.
 */
export function phoneRegion(country: string, timeZone?: string): PhoneRegion | undefined {
  const region = SUPPORTED_PHONE_REGIONS.find((region) => region === country);
  // Some browsers say UTC everywhere, for privacy.
  if (!region || !timeZone || timeZone === "UTC") return region;
  return (timeZones(region)?.includes(timeZone) ?? true) ? region : undefined;
}
/**
 * The number to store for what was typed, or undefined when it cannot be one. The phone library
 * knows a few countries' numbering plans; any other country's number is taken as written once it
 * has its country code. Extensions are refused, since the model cannot store them.
 */
export function phoneToStore(
  input: string,
  { region, stored = [] }: PhoneOptions = {},
): string | undefined {
  const value = input.trim().replace(/^tel:/i, "");
  if (stored.includes(value)) return value;
  const number = value
    // "00" is the international prefix nearly everywhere, and "(0)" is not dialled after a code.
    .replace(/^00(?=[1-9])/, "+")
    .replace(/^(\+\d{1,3}) ?\(0\)/, "$1");
  const result = normalisePhoneNumber(number, region);
  if (result.ok) return result.number.extension === null ? result.number.e164 : undefined;
  if (!/^\+?[0-9 .()-]+$/.test(number)) return undefined;
  let digits = number.replace(/[ .()-]/g, "");
  // The library has only some United Kingdom numbers: this covers the other areas.
  if (region === "GB" && /^0[1-9]\d{8,9}$/.test(digits)) digits = `+44${digits.slice(1)}`;
  if (/^\+44/.test(digits)) return /^\+44[1-9]\d{8,9}$/.test(digits) ? digits : undefined;
  // The library's plans for +1 and +61 are complete, so what it refused there is a mistake.
  return /^\+(?!1|61)[2-9]\d{6,14}$/.test(digits) ? digits : undefined;
}
const phoneField = (options?: PhoneOptions) =>
  z
    .string()
    .trim()
    .refine(
      (value) => !value || phoneToStore(value, options) !== undefined,
      options?.region
        ? "Enter a full phone number. For another country, start with + and its code. Extensions can't be saved."
        : "Start with + and the country code, such as +1 202 555 0123. Extensions can't be saved.",
    );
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
const contactFormBase = z.object({
  name: z.string().trim().min(1, "Enter a full name."),
  organization: z.string().trim(),
  emails: z.array(z.object({ value: emailField() })),
  phones: z.array(z.object({ value: phoneField() })),
  webId: accountField(),
  note: z.string().trim(),
  birthday: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || birthdayOrUndefined(value) === value,
      "Enter a real date, such as 1990-04-21.",
    ),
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
  stored?: { emails: readonly string[]; webId: string },
) {
  return contactFormBase.extend({
    emails: z.array(z.object({ value: emailField(stored?.emails) })),
    webId: accountField(stored?.webId),
    addresses: addressList(initial),
    photo: photoField(photo),
    phones: z.array(z.object({ value: phoneField(phone) })),
  });
}
export const contactFormSchema = contactFormSchemaFor();
export type ContactFormValues = z.infer<typeof contactFormSchema>;
/** A new contact starts with an empty email and phone; editing shows only what is there. */
export function contactFormDefaults(
  data: ContactData = { name: "" },
  labels: string[] = [],
  blanks = true,
): ContactFormValues {
  const blank = blanks ? [{ value: "" }] : [];
  return {
    name: data.name,
    organization: data.organization ?? "",
    emails: data.emails?.length
      ? data.emails.map((value) => ({ value: value.replace(/^mailto:/i, "") }))
      : [...blank],
    phones: data.phones?.length
      ? data.phones.map((value) => ({ value: value.replace(/^tel:/i, "") }))
      : [...blank],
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
    birthday: data.birthday ?? "",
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
  return {
    name: clean.name,
    organization: clean.organization || undefined,
    emails: clean.emails
      .filter(({ value }) => value)
      .map(({ value }) => `mailto:${value.replace(/^mailto:/i, "")}`),
    phones: clean.phones
      .filter(({ value }) => value)
      .map(({ value }) => `tel:${phoneToStore(value, phone)}`),
    addresses: clean.addresses
      .map(addressData)
      .filter((address): address is ContactAddress => address !== undefined),
    webId: clean.webId ? new URL(clean.webId).href : undefined,
    note: clean.note || undefined,
    birthday: clean.birthday || undefined,
    photo: clean.photo ? new URL(clean.photo).href : undefined,
  };
}
