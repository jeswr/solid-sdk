// AUTHORED-BY Codex GPT-6.1-Sol
import type { FormFillData } from '../background/core/formfill-data';
import { FIELD_CATEGORIES, type FieldCategory, type FieldKind } from '../content/formfill/detect';
import { addressLines, countryCode, countryDisplayName, telephoneParts } from './formfill-values';

export interface FormFillField {
  readonly field: FieldKind;
  readonly category: FieldCategory;
}
export interface FormFillValue extends FormFillField {
  readonly value: string;
}

export const FIELD_LABELS: Record<FieldKind, string> = {
  name: 'Full name',
  'given-name': 'First name',
  'family-name': 'Last name',
  email: 'Email',
  tel: 'Phone',
  'tel-country-code': 'Phone country code',
  'tel-national': 'Phone (national)',
  organization: 'Organization',
  'street-address': 'Street address',
  'address-line1': 'Address line 1',
  'address-line2': 'Address line 2',
  'address-line3': 'Address line 3',
  'address-level1': 'State or region',
  'address-level2': 'City',
  'postal-code': 'Postal code',
  country: 'Country code',
  'country-name': 'Country',
};

/** Validate the entire bounded request; a forged field/category pair fails closed. */
export function formFillFields(raw: unknown): FormFillField[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) return [];
  const fields = new Map<FieldKind, FormFillField>();
  for (const f of raw) {
    if (
      !f ||
      typeof f !== 'object' ||
      !Object.hasOwn(FIELD_CATEGORIES, f.field) ||
      FIELD_CATEGORIES[f.field as FieldKind] !== f.category
    )
      return [];
    fields.set(f.field, { field: f.field, category: f.category });
  }
  return [...fields.values()];
}

export function formFillValues(
  data: FormFillData,
  fields: readonly FormFillField[],
): FormFillValue[] {
  const { contact: c, address: a } = data;
  const telephone = telephoneParts(c.tel);
  const [line1, line2, line3] = addressLines(a.streetAddress, a.extendedAddress);
  const values: Record<FieldKind, string | null> = {
    name: c.name,
    'given-name': c.givenName,
    'family-name': c.familyName,
    email: c.email,
    tel: c.tel,
    'tel-country-code': telephone.countryCode,
    'tel-national': telephone.national,
    organization: c.organization,
    'street-address': a.streetAddress,
    'address-line1': line1,
    'address-line2': line2,
    'address-line3': line3,
    'address-level1': a.region,
    'address-level2': a.locality,
    'postal-code': a.postalCode,
    // `country` is the ISO 3166-1 alpha-2 code. A stored country the table cannot code
    // is passed as stored: a select may still list it, and a text control refuses it.
    country: a.countryName && (countryCode(a.countryName) ?? a.countryName),
    'country-name': a.countryName && countryDisplayName(a.countryName),
  };
  return fields.flatMap((f) => (values[f.field] ? [{ ...f, value: values[f.field]! }] : []));
}
