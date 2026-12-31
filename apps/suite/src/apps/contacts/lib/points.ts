// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** What a phone number or email address is for: "Mobile", "Work fax", "Home". */
import type { ContactPointType, ContactPointTypes } from "@jeswr/solid-task-model/contacts";
import type { ContactData } from "./model";

export type PointField = "phones" | "emails";
export const TYPES_OF = { phones: "phoneTypes", emails: "emailTypes" } as const;
const USUAL = { phones: "mobile", emails: "home" } as const;
/**
 * Contacts could not say what a number is for before late December 2026: every phone was written as
 * mobile and every email as home, whatever it was. Those say nothing, so they aren't shown. The day
 * is a little later, for devices that still ran the older version (see `newTypes`).
 */
const CHOSEN_SINCE = Date.UTC(2027, 0, 1);

function nobodyChose({ created, phoneTypes, emailTypes }: ContactData): boolean {
  // A plain link, which another app may write, has no types: that isn't a choice either.
  const said = [phoneTypes, emailTypes].some((types) =>
    Object.values(types ?? {}).some((list) => list.length),
  );
  return !said && created !== undefined && created.getTime() < CHOSEN_SINCE;
}
/** The values the editor actually showed, including unlabelled numbers on older cards.
 * Making those empty labels explicit on first save isn't an edit to the other field. */
export function explicitPointTypes(data: ContactData): ContactData {
  if (!nobodyChose(data)) return data;
  const shown = { ...data };
  for (const field of ["phones", "emails"] as const) {
    const values = data[field];
    if (values?.length && !data[TYPES_OF[field]])
      shown[TYPES_OF[field]] = Object.fromEntries(values.map((value) => [value, []]));
  }
  return shown;
}
/** The types of one of a contact's phones or emails, as far as anyone chose them. */
export function pointTypes(data: ContactData, field: PointField, value: string) {
  const stored = data[TYPES_OF[field]];
  if (stored) return stored[value] ?? [];
  return nobodyChose(data) ? [] : [USUAL[field]];
}

/** Types that say what everyone would assume, so that the usual ones were clearly written on purpose. */
const ON_PURPOSE = { phones: "voice", emails: "http://www.w3.org/2006/vcard/ns#Internet" } as const;
/**
 * The types to save with a change to the phones or emails of a contact nobody has chosen any for:
 * choosing one must not make the assumed ones of the rest look chosen, nor go unseen itself.
 */
export function firstTypes(before: ContactData, change: Partial<ContactData>) {
  const after = { ...before, ...change };
  const types: { phoneTypes?: ContactPointTypes; emailTypes?: ContactPointTypes } = {};
  if (!nobodyChose(before) || (!change.phoneTypes && !change.emailTypes)) return types;
  for (const field of ["phones", "emails"] as const) {
    const values = after[field] ?? [];
    if (values.length)
      types[TYPES_OF[field]] =
        change[TYPES_OF[field]] ?? Object.fromEntries(values.map((value) => [value, []]));
  }
  const lists = (["phones", "emails"] as const).flatMap((field) =>
    Object.entries(types[TYPES_OF[field]] ?? {}).map(([value, list]) => ({ field, value, list })),
  );
  if (lists.some(({ field, list }) => list.length && !isUsual(field, list))) return types;
  const usual = lists.find(({ field, list }) => isUsual(field, list));
  if (usual)
    types[TYPES_OF[usual.field]] = {
      ...types[TYPES_OF[usual.field]],
      [usual.value]: [USUAL[usual.field], ON_PURPOSE[usual.field]],
    };
  return types;
}

/** The types to save for a new contact, so that what someone chose for it is seen. */
export function newTypes({ phoneTypes, emailTypes, ...before }: ContactData) {
  const chosen = { ...(phoneTypes && { phoneTypes }), ...(emailTypes && { emailTypes }) };
  return { ...chosen, ...firstTypes({ created: new Date(), ...before }, chosen) };
}

/** What can be chosen in the form. The key is what `pointKind` gives for its types. */
const KINDS: Record<PointField, readonly string[]> = {
  phones: ["mobile", "home", "work", "work mobile", "home fax", "work fax", "fax", "pager"],
  emails: ["home", "work"],
};
/** The words of a kind. Other types, such as text or video, say what a number can do. */
const NAMED: readonly string[] = ["home", "work", "mobile", "fax", "pager"];
const OTHER = "http://www.w3.org/2006/vcard/ns#Other";

/** The kind these types make: "" when they say nothing, else a place, a device or both. */
export function pointKind(types: readonly ContactPointType[]): string {
  const place = ["work", "home"].find((type) => types.includes(type));
  const device = ["fax", "pager", "mobile"].find((type) => types.includes(type));
  return [place, device].filter(Boolean).join(" ");
}
/** The types after a person chose a kind. Those that say something else stay. */
export function withPointKind(types: readonly ContactPointType[], kind: string) {
  if (pointKind(types) === kind) return [...types];
  return [
    ...kind.split(" ").filter(Boolean),
    ...types.filter((type) => type !== OTHER && !NAMED.includes(type)),
  ];
}
export function kindName(kind: string): string {
  return kind && kind.charAt(0).toUpperCase() + kind.slice(1);
}
/** The kinds to choose from, with the one it has now when that is an unusual one. */
export function pointKinds(field: PointField, current: string): readonly string[] {
  const kinds = KINDS[field];
  return !current || kinds.includes(current) ? kinds : [...kinds, current];
}

const isUsual = (field: PointField, types: readonly string[]) =>
  types.length === 1 && types[0] === USUAL[field];
/** Types in a form that compares equal whether or not the usual ones are written out. */
export function comparableTypes(field: PointField, types: ContactPointTypes | undefined): string {
  const chosen = Object.entries(types ?? {})
    .filter(([, list]) => !isUsual(field, list))
    .map(([value, list]) => [value, [...list].sort()] as const);
  return chosen.length ? JSON.stringify(chosen.sort(([a], [b]) => (a < b ? -1 : 1))) : "";
}
/** The types to keep of a contact's phones or emails: none when each has the usual one. */
export function chosenTypes(field: PointField, types: ContactPointTypes) {
  return Object.values(types).some((list) => !isUsual(field, list)) ? types : undefined;
}
/** The types that are stored, with none for a value that has none: a plain link, say. */
export function storedTypes(field: PointField, values: string[], types: ContactPointTypes) {
  return chosenTypes(field, Object.fromEntries(values.map((value) => [value, types[value] ?? []])));
}
