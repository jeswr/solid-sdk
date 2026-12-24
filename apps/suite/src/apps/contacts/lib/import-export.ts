// AUTHORED-BY Codex GPT-6.1-Sol

import { birthdayOrUndefined } from "@jeswr/solid-task-model/contacts";
import { normaliseEmail, normalisePhone } from "./dedupe/normalise";
import {
  contactFormData,
  contactFormDefaults,
  contactFormSchemaFor,
  phoneToStore,
  secureContactUrl,
} from "./form-schema";
import type { ContactAddress, ContactData } from "./model";
import { MAX_ADDRESSES } from "./model/data";
import type { PhoneRegion } from "./phone";
import {
  readVCards,
  serializeVCards,
  type VCard,
  type VCardAddress,
  type VCardField,
} from "./vcard";

export interface ImportRow {
  data: ContactData;
  /** The labels (vCard CATEGORIES) the file gives this contact. */
  labels: string[];
  warnings: string[];
  duplicates: string[];
  include: boolean;
  valid: boolean;
}
/** A vCard BDAY with a full date (basic `19900421` or extended `1990-04-21`), as `YYYY-MM-DD`. */
function vcardBirthday(value: string): string | undefined {
  const basic = /^(\d{4})(\d{2})(\d{2})(?:T|$)/.exec(value);
  return birthdayOrUndefined(basic ? `${basic[1]}-${basic[2]}-${basic[3]}` : value);
}
function key(value: string, phone: boolean): string | undefined {
  try {
    return phone
      ? normalisePhone(value.replace(/^tel:/i, ""))
      : normaliseEmail(value.replace(/^mailto:/i, ""));
  } catch {
    return undefined;
  }
}
export function duplicateContacts(
  data: ContactData,
  existing: readonly ContactData[],
  phones = true,
): ContactData[] {
  return existing.filter((person) =>
    (["emails", ...(phones ? (["phones"] as const) : [])] as const).some((field) => {
      const keys = new Set(
        (data[field] ?? [])
          .map((value) => key(value, field === "phones"))
          .filter((value) => value !== undefined),
      );
      return (person[field] ?? []).some((value) => {
        const normalized = key(value, field === "phones");
        return normalized !== undefined && keys.has(normalized);
      });
    }),
  );
}
// AUTHORED-BY Claude Opus 5.5
const words = (parts: readonly string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
/** PO box and extended address fold into the street lines; TYPE=home/work becomes the kind. */
export function vcardAddress(field: VCardField<VCardAddress>): ContactAddress | undefined {
  const { poBox, extended, street, locality, region, postalCode, country } = field.value;
  const address: ContactAddress = {};
  const lines = [...poBox, ...extended, ...street].map((line) => line.trim()).filter(Boolean);
  if (lines.length) address.street = lines.join("\n");
  for (const [key, parts] of [
    ["locality", locality],
    ["region", region],
    ["postalCode", postalCode],
    ["country", country],
  ] as const) {
    const value = words(parts);
    if (value) address[key] = value;
  }
  if (!Object.keys(address).length) return undefined;
  const types = field.parameters.TYPE ?? [];
  if (types.includes("work")) address.kind = "work";
  else if (types.includes("home")) address.kind = "home";
  return address;
}
function adr(address: ContactAddress): VCardField<VCardAddress> {
  const part = (value: string | undefined) => (value ? [value] : []);
  return {
    value: {
      poBox: [],
      extended: [],
      street: address.street ? address.street.split("\n") : [],
      locality: part(address.locality),
      region: part(address.region),
      postalCode: part(address.postalCode),
      country: part(address.country),
    },
    parameters: address.kind ? { TYPE: [address.kind] } : {},
  };
}

export interface ImportPreview {
  rows: ImportRow[];
  /** Cards in the file that could not be read, so have no row. */
  skipped: number;
}
/** The vCard type on a URL that is the person's Solid account, as this app exports it. */
const ACCOUNT_TYPE = "webid";
const present = (values: readonly string[]) => values.map((v) => v.trim()).filter(Boolean);

/** One card as a contact, and a short name for each of its values that can't be kept. */
function importedContact(card: VCard, region: PhoneRegion | undefined) {
  const { shape } = contactFormSchemaFor(undefined, undefined, { region });
  const data: ContactData = { name: card.fn };
  const leftOut: string[] = [];
  // Values are the file's own text: show enough to recognise one, however long it is.
  const leave = (kind: string, value = "") => leftOut.push(`${kind} ${value.slice(0, 80)}`.trim());

  const emails = new Set<string>();
  for (const email of present(card.emails.map(({ value }) => value.replace(/^mailto:/i, ""))))
    if (shape.emails.safeParse([{ value: email }]).success) emails.add(`mailto:${email}`);
    else leave("email", email);
  if (emails.size) data.emails = [...emails];

  const phones = new Set<string>();
  for (const phone of present(card.tels.map(({ value }) => value.replace(/^tel:/i, "")))) {
    const stored = phoneToStore(phone, { region });
    if (stored) phones.add(`tel:${stored}`);
    else leave("phone", phone);
  }
  if (phones.size) data.phones = [...phones];

  const addresses: ContactAddress[] = [];
  for (const address of card.addresses.map(vcardAddress)) {
    if (!address) continue;
    const { addresses: rows } = contactFormDefaults({ name: "", addresses: [address] });
    if (addresses.length < MAX_ADDRESSES && shape.addresses.safeParse(rows).success)
      addresses.push(address);
    else leave("address", address.street ?? address.locality);
  }
  if (addresses.length) data.addresses = addresses;

  const organization = present(card.org ?? []).join("; ");
  if (organization) data.organization = organization;
  if (card.note !== undefined) data.note = card.note;
  for (const { value, parameters } of card.urls ?? []) {
    const url = value.trim();
    // A web address is a website unless the file says that it is the person's account.
    if (!parameters.TYPE?.includes(ACCOUNT_TYPE)) {
      if (url) leave("website", url);
    } else if (data.webId === undefined && secureContactUrl(url)) data.webId = url;
    else leave("Solid account", url);
  }
  if (card.bday) {
    const birthday = vcardBirthday(card.bday);
    if (birthday) data.birthday = birthday;
    else leave("birthday without a full date", card.bday);
  }
  if (card.photo !== undefined) {
    if (secureContactUrl(card.photo)) data.photo = card.photo;
    else leave("photo");
  }
  if (card.title) leave("job title", card.title);
  return { data, leftOut };
}

/**
 * The contacts in a file, each with what can be kept of it. A value this app can't store is left
 * out and named in the row's warnings; it never keeps the rest of the contact, or of the file,
 * from being imported. `region` is the country that numbers without a country code are read in.
 */
export function previewVcards(
  text: string,
  existing: readonly ContactData[],
  region?: PhoneRegion,
): ImportPreview {
  const { cards, skipped } = readVCards(text);
  if (!cards.length) throw new Error("No contacts were found in these vCard files.");
  const phone = { region };
  const schema = contactFormSchemaFor(undefined, undefined, phone);
  const seen = [...existing];
  const rows = cards.map((card): ImportRow => {
    const { data, leftOut } = importedContact(card, region);
    const warnings: string[] = [];
    if (leftOut.length)
      warnings.push(
        `Can't be saved here, so left out: ${leftOut.join(", ")}. Keep the original file.`,
      );
    if ([...card.emails, ...card.tels].some((field) => field.parameters.TYPE?.length))
      warnings.push("Types such as home or work aren't kept for emails and phones.");
    const validation = schema.safeParse(contactFormDefaults(data));
    if (validation.success) Object.assign(data, contactFormData(validation.data, schema, phone));
    else warnings.push(...validation.error.issues.map((issue) => issue.message));
    const duplicates = duplicateContacts(data, seen).map((person) => person.name);
    seen.push(data);
    return {
      data,
      labels: present(card.categories),
      warnings,
      duplicates,
      valid: validation.success,
      include: validation.success && !duplicates.length,
    };
  });
  return { rows, skipped };
}

/** A contact to export, with the names of its labels. */
export type ExportedContact = ContactData & { labels?: readonly string[] };
export function exportContacts(contacts: readonly ExportedContact[]): string {
  return serializeVCards(
    contacts.map((data) => ({
      version: "4.0",
      fn: data.name,
      emails: (data.emails ?? []).map((value) => ({
        value: value.replace(/^mailto:/i, ""),
        parameters: {},
      })),
      tels: (data.phones ?? []).map((value) => ({ value, parameters: { VALUE: ["uri"] } })),
      addresses: (data.addresses ?? []).map(adr),
      categories: [...(data.labels ?? [])],
      ...(data.webId === undefined
        ? {}
        : { urls: [{ value: data.webId, parameters: { TYPE: [ACCOUNT_TYPE] } }] }),
      ...(data.organization === undefined ? {} : { org: [data.organization] }),
      ...(data.note === undefined ? {} : { note: data.note }),
      // vCard 4 writes a date in the basic format (RFC 6350 section 4.3.1).
      ...(data.birthday === undefined ? {} : { bday: data.birthday.replaceAll("-", "") }),
      ...(data.photo === undefined ? {} : { photo: data.photo }),
    })),
  );
}
/** A label for imported contacts: one the person chose, or one named in the file. */
export interface ImportLabel {
  name: string;
  /** The identifier of the label the person chose. */
  id?: string;
}
export interface ImportTarget {
  /** Adds the contacts as one change. `created` has the ones that were saved, in order. */
  createMany(
    contacts: readonly ContactData[],
    options: { onProgress(completed: number): void },
  ): Promise<{ created: string[]; failed: { index: number; reason: string }[] }>;
  addLabel(label: ImportLabel, ids: readonly string[]): Promise<unknown>;
}
export interface ImportResult {
  imported: string[];
  failed: { name: string; reason: string }[];
  /** The names of labels that could not be added. */
  labelFailed: string[];
}
/** The labels named in the file for the contacts chosen; names differing only in case are one. */
export function fileLabels(rows: readonly ImportRow[]): string[] {
  const names = new Map<string, string>();
  for (const name of rows.filter((row) => row.include).flatMap((row) => row.labels))
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()];
}
/**
 * Save the chosen rows as one batch, then add each label to all of its contacts in one write.
 * Rejects only when the batch as a whole could not be confirmed.
 */
export async function importContacts(
  rows: readonly ImportRow[],
  target: ImportTarget,
  { label, fromFile = false }: { label?: ImportLabel | undefined; fromFile?: boolean },
  onProgress: (completed: number) => void,
): Promise<ImportResult> {
  const selected = rows.filter((row) => row.include);
  const { created, failed } = await target.createMany(
    selected.map((row) => row.data),
    { onProgress },
  );
  const missed = new Set(failed.map(({ index }) => index));
  const saved = selected
    .filter((_, index) => !missed.has(index))
    .map((row, index) => ({ row, id: created[index] as string }));
  const result: ImportResult = {
    imported: created,
    failed: failed.map(({ index, reason }) => ({
      name: (selected[index] as ImportRow).data.name,
      reason,
    })),
    labelFailed: [],
  };
  const additions: [ImportLabel, string[]][] = [];
  if (label && created.length) additions.push([label, created]);
  if (fromFile)
    for (const name of fileLabels(saved.map(({ row }) => row)))
      additions.push([
        { name },
        saved
          .filter(({ row }) => row.labels.some((l) => l.toLowerCase() === name.toLowerCase()))
          .map(({ id }) => id),
      ]);
  for (const [added, ids] of additions)
    await target.addLabel(added, ids).catch(() => result.labelFailed.push(added.name));
  return result;
}
