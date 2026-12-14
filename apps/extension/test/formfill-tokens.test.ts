// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { FormFillData } from '../src/background/core/formfill-data';
import { FIELD_CATEGORIES, type FieldKind } from '../src/content/formfill/detect';
import { writeValue } from '../src/content/formfill/write';
import { FIELD_LABELS, formFillFields, formFillValues } from '../src/shared/formfill';
import { addressLines, telephoneParts } from '../src/shared/formfill-values';

afterEach(() => {
  document.body.innerHTML = '';
});

function data(tel: string | null, street: string | null, extended: string | null): FormFillData {
  return {
    contact: {
      name: null,
      givenName: null,
      familyName: null,
      email: null,
      tel,
      organization: null,
    },
    address: {
      streetAddress: street,
      extendedAddress: extended,
      locality: null,
      region: null,
      postalCode: null,
      countryName: null,
    },
  };
}

function values(source: FormFillData, ...fields: FieldKind[]): Record<string, string> {
  const request = formFillFields(
    fields.map((field) => ({ field, category: FIELD_CATEGORIES[field] })),
  );
  return Object.fromEntries(
    formFillValues(source, request).map(({ field, value }) => [field, value]),
  );
}

describe('new field kinds', () => {
  it('stay within the two existing consent categories, each with its own label', () => {
    expect(FIELD_CATEGORIES['tel-national']).toBe('contact');
    expect(FIELD_CATEGORIES['tel-country-code']).toBe('contact');
    expect(FIELD_CATEGORIES['address-line3']).toBe('address');
    expect(new Set(Object.values(FIELD_CATEGORIES))).toEqual(new Set(['contact', 'address']));
    expect(Object.keys(FIELD_LABELS).sort()).toEqual(Object.keys(FIELD_CATEGORIES).sort());
    const labels = Object.values(FIELD_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it.each([
    'additional-name',
    'honorific-prefix',
    'honorific-suffix',
    'nickname',
    'organization-title',
    'address-level3',
    'address-level4',
    'tel-area-code',
    'tel-local',
    'tel-local-prefix',
    'tel-local-suffix',
    'tel-extension',
    'bday',
    'bday-day',
    'url',
    'sex',
    'photo',
    'language',
    'impp',
    'username',
  ])('%s is not a field kind and is rejected in a request', (field) => {
    expect(Object.hasOwn(FIELD_CATEGORIES, field)).toBe(false);
    for (const category of ['contact', 'address']) {
      expect(formFillFields([{ field, category }])).toEqual([]);
    }
  });

  it('rejects a new kind forged into the wrong category', () => {
    expect(formFillFields([{ field: 'tel-national', category: 'address' }])).toEqual([]);
    expect(formFillFields([{ field: 'address-line3', category: 'contact' }])).toEqual([]);
  });
});

describe('telephoneParts', () => {
  it.each([
    // Stored in national form: usable as it is.
    ['020 7946 0000', null, '020 7946 0000'],
    ['0114 234 5678', null, '0114 234 5678'],
    ['(0115) 912 3456', null, '(0115) 912 3456'],
    ['0116 851 2345', null, '0116 851 2345'],
    ['0117-234-5678', null, '0117-234-5678'],
    ['01189123456', null, '01189123456'],
    [' (617) 253-5702 ', null, '(617) 253-5702'],
    ['5550100', null, '5550100'],
    // +1: no trunk prefix, so the rest is the national number.
    ['+1 (617) 253-5702', '+1', '(617) 253-5702'],
    ['+1-617-253-5702', '+1', '617-253-5702'],
    ['+16172535702', '+1', '6172535702'],
    ['(+1) (617) 253-5702', '+1', '(617) 253-5702'],
    ['+(1) 617 253 5702', '+1', '617 253 5702'],
    ['+ 1.617.253.5702', '+1', '617.253.5702'],
    // Elsewhere the national form needs a country's trunk prefix: not offered.
    ['+44 20 7946 0000', '+44', null],
    ['(+44) 20 7946 0000', '+44', null],
    [' ( +44 ) 20-7946-0000 ', '+44', null],
    ['(+353) 1 234 5678', '+353', null],
    ['+44 (0)20 7946 0000', '+44', null],
    ['+7 495 123-45-67', '+7', null],
    ['+33 1 23 45 67 89', '+33', null],
    ['+353 1 234 5678', '+353', null],
    ['+3531234567', '+353', null],
    ['+86 10 1234 5678', '+86', null],
    ['+998 71 123 45 67', '+998', null],
    ['+2 0 2 1234 5678', '+20', null],
  ])('%s -> country code %s, national %s', (tel, countryCode, national) => {
    expect(telephoneParts(tel)).toEqual({ countryCode, national });
  });

  it.each([
    null,
    '',
    '   ',
    '---',
    // International dialling prefix instead of "+": which country is not certain.
    '0044 20 7946 0000',
    '(00) 44 20 7946 0000',
    '011 44 20 7946 0000',
    // Same digits as the 0116 national number above, but 011 is a separate prefix.
    '011 685 12345',
    '011-685-12345',
    '(011) 685 12345',
    '(011) 1 617 555 0100',
    '0-11-44-20-7946-0000',
    '011441234567890',
    // A plus sign in any other position cannot make the number national.
    '020 +44 7946 0000',
    '++1 617 555 0100',
    '+1 617+555 0100',
    '(+44)',
    '(+44 20 7946 0000',
    '(+123) 555 0100',
    // Unassigned zones and codes with nothing after them.
    '+0 123 456',
    '+28 123 456',
    '+83 123 456',
    '+89 123 456',
    '+1',
    '+44',
    '+353',
  ])('offers neither part for %j', (tel) => {
    expect(telephoneParts(tel)).toEqual({ countryCode: null, national: null });
  });

  it('reads every assigned calling code as the same prefix-free split', () => {
    // No one- or two-digit code is a prefix of another code.
    for (let n = 1; n <= 999; n++) {
      const number = `+${n}5550100`;
      const { countryCode } = telephoneParts(number);
      if (countryCode) expect(number.startsWith(countryCode)).toBe(true);
    }
    expect(telephoneParts('+12')).toEqual({ countryCode: '+1', national: '2' });
    expect(telephoneParts('+71')).toEqual({ countryCode: '+7', national: null });
  });
});

describe('addressLines', () => {
  it.each([
    [null, null, [null, null, null]],
    ['42 Sample Street', null, ['42 Sample Street', null, null]],
    ['42 Sample Street', 'Flat 2', ['42 Sample Street', 'Flat 2', null]],
    [null, 'Flat 2', [null, 'Flat 2', null]],
    ['42 Sample Street\n', 'Flat 2', ['42 Sample Street\n', 'Flat 2', null]],
    ['Rose Cottage\n42 Sample Street', null, ['Rose Cottage', '42 Sample Street', null]],
    [
      'Rose Cottage\r\n42 Sample Street\rJericho',
      null,
      ['Rose Cottage', '42 Sample Street', 'Jericho'],
    ],
    ['Rose Cottage\n42 Sample Street', 'Flat 2', ['Rose Cottage', 'Flat 2', '42 Sample Street']],
    [
      'Rose Cottage\n\n 42 Sample Street \nJericho',
      'Flat 2',
      ['Rose Cottage', 'Flat 2', '42 Sample Street, Jericho'],
    ],
  ])('%j with %j', (street, extended, lines) => {
    expect(addressLines(street, extended)).toEqual(lines);
  });
});

describe('formFillValues', () => {
  it('fills address-line3 only when the stored street has a third line', () => {
    const lines = ['address-line1', 'address-line2', 'address-line3', 'street-address'] as const;
    expect(values(data(null, '42 Sample Street', 'Flat 2'), ...lines)).toEqual({
      'address-line1': '42 Sample Street',
      'address-line2': 'Flat 2',
      'street-address': '42 Sample Street',
    });
    expect(values(data(null, 'Rose Cottage\n42 Sample Street\nJericho', null), ...lines)).toEqual({
      'address-line1': 'Rose Cottage',
      'address-line2': '42 Sample Street',
      'address-line3': 'Jericho',
      'street-address': 'Rose Cottage\n42 Sample Street\nJericho',
    });
  });

  it('offers telephone parts only where they are certain', () => {
    const parts = ['tel', 'tel-country-code', 'tel-national'] as const;
    expect(values(data('+44 20 7946 0000', null, null), ...parts)).toEqual({
      tel: '+44 20 7946 0000',
      'tel-country-code': '+44',
    });
    expect(values(data('(+44) 20 7946 0000', null, null), ...parts)).toEqual({
      tel: '(+44) 20 7946 0000',
      'tel-country-code': '+44',
    });
    expect(values(data('011 44 20 7946 0000', null, null), ...parts)).toEqual({
      tel: '011 44 20 7946 0000',
    });
    expect(values(data('0114 234 5678', null, null), ...parts)).toEqual({
      tel: '0114 234 5678',
      'tel-national': '0114 234 5678',
    });
    expect(values(data('020 7946 0000', null, null), ...parts)).toEqual({
      tel: '020 7946 0000',
      'tel-national': '020 7946 0000',
    });
    expect(values(data('+1 617 253 5702', null, null), ...parts)).toEqual({
      tel: '+1 617 253 5702',
      'tel-country-code': '+1',
      'tel-national': '617 253 5702',
    });
    expect(values(data(null, null, null), ...parts)).toEqual({});
  });
});

describe('writeValue on telephone parts', () => {
  it.each([
    ['tel-national', '020 7946 0000', '020 7946 0000'],
    ['tel-national', 'tel:020-7946-0000', '020-7946-0000'],
    ['tel-country-code', '+44', '+44'],
    ['address-line3', 'Jericho', 'Jericho'],
  ])('%s takes %s', (token, value, expected) => {
    document.body.innerHTML = `<input autocomplete="${token}">`;
    const element = document.querySelector('input')!;
    expect(writeValue(element, value)).toBe(true);
    expect(element.value).toBe(expected);
  });

  it.each([
    ['tel-national', 'javascript:alert(1)'],
    ['tel-national', 'call me'],
    ['tel-country-code', 'GB'],
    ['tel-country-code', '+'],
  ])('%s refuses %s like any telephone value', (token, value) => {
    document.body.innerHTML = `<input autocomplete="${token}">`;
    const element = document.querySelector('input')!;
    expect(writeValue(element, value, { overwrite: true })).toBe(false);
    expect(element.value).toBe('');
  });
});
