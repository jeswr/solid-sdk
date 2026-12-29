// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormFillData } from '../src/background/core/formfill-data';
import type { FormFillElement } from '../src/content/formfill/detect';
import { writeValue } from '../src/content/formfill/write';
import { FIELD_LABELS, formFillValues } from '../src/shared/formfill';
import { countryCode, countryDisplayName, countryName } from '../src/shared/formfill-values';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(html: string): FormFillElement {
  document.body.innerHTML = `<form>${html}</form>`;
  return document.querySelector<FormFillElement>('input, textarea, select')!;
}

function data(countryName: string | null): FormFillData {
  return {
    contact: {
      name: null,
      givenName: null,
      familyName: null,
      email: null,
      tel: null,
      organization: null,
    },
    address: {
      streetAddress: null,
      extendedAddress: null,
      locality: null,
      region: null,
      postalCode: null,
      countryName,
    },
  };
}

const countryFields = [
  { field: 'country', category: 'address' },
  { field: 'country-name', category: 'address' },
] as const;

describe('countryCode', () => {
  it.each([
    ['United Kingdom', 'GB'],
    ['  united   KINGDOM ', 'GB'],
    ['Great Britain', 'GB'],
    ['UK', 'GB'],
    ['GBR', 'GB'],
    ['gb', 'GB'],
    ['USA', 'US'],
    ['United States of America', 'US'],
    ['United States', 'US'],
    ['Germany', 'DE'],
    ['de', 'DE'],
    ['Turkiye', 'TR'],
    ['Türkiye', 'TR'],
    ["Cote d'Ivoire", 'CI'],
    ['Côte d’Ivoire', 'CI'],
    ['Trinidad and Tobago', 'TT'],
    ['Trinidad & Tobago', 'TT'],
    // A deprecated code is given in its current form.
    ['BU', 'MM'],
  ])('%s -> %s', (value, code) => {
    expect(countryCode(value)).toBe(code);
  });

  it.each([
    '',
    'Atlantis',
    'ZZ',
    'Unknown Region',
    'QQ',
    'England',
    'GBRX',
    'constructor',
    'toString',
    '__proto__',
    'G',
    '12',
  ])('has no code for %j', (value) => {
    expect(countryCode(value)).toBeNull();
  });

  it('agrees with the name table in both directions for every coded region', () => {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    let coded = 0;
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const result = countryCode(code);
        if (result !== code) continue;
        coded++;
        expect(countryCode(names.of(code)!)).toBe(code);
        expect(countryName(code)).toBe(names.of(code)!.toLowerCase());
      }
    }
    // Every ISO 3166-1 country is there (249), plus CLDR's few extra regions.
    expect(coded).toBeGreaterThanOrEqual(249);
    expect(coded).toBeLessThan(300);
  });
});

describe('countryName and countryDisplayName', () => {
  it('keeps the select-matching behaviour and ignores inherited object keys', () => {
    expect(countryName(' UK ')).toBe('united kingdom');
    expect(countryName('Great  Britain')).toBe('united kingdom');
    expect(countryName('usa')).toBe('united states');
    expect(countryName('Atlantis')).toBe('atlantis');
    expect(countryName('constructor')).toBe('constructor');
  });

  it.each([
    ['GB', 'United Kingdom'],
    ['uk', 'United Kingdom'],
    ['USA', 'United States'],
    [' Scotland ', 'Scotland'],
    ['United Kingdom', 'United Kingdom'],
    ['QQ', 'QQ'],
  ])('spells out %s as %s', (value, name) => {
    expect(countryDisplayName(value)).toBe(name);
  });
});

describe('formFillValues for country fields', () => {
  it.each([
    ['United Kingdom', 'GB', 'United Kingdom'],
    ['GB', 'GB', 'United Kingdom'],
    ['UK', 'GB', 'United Kingdom'],
    // No code in the table: passed as stored, for a select that may list it.
    ['Scotland', 'Scotland', 'Scotland'],
  ])('stored %s gives country %s and country-name %s', (stored, code, name) => {
    expect(formFillValues(data(stored), countryFields)).toEqual([
      { field: 'country', category: 'address', value: code },
      { field: 'country-name', category: 'address', value: name },
    ]);
  });

  it('offers nothing without a stored country, and labels the two fields apart', () => {
    expect(formFillValues(data(null), countryFields)).toEqual([]);
    expect(FIELD_LABELS.country).not.toBe(FIELD_LABELS['country-name']);
  });
});

describe('writeValue on country controls', () => {
  it.each([
    ['<input autocomplete="country">', 'GB', 'GB'],
    ['<input autocomplete="country">', 'United Kingdom', 'GB'],
    ['<input autocomplete="shipping country" maxlength="2">', 'United Kingdom', 'GB'],
    ['<input autocomplete="country" maxlength="2">', 'uk', 'GB'],
    ['<textarea autocomplete="country"></textarea>', 'Germany', 'DE'],
    ['<input autocomplete="country-name">', 'United Kingdom', 'United Kingdom'],
    ['<input autocomplete="country-name">', 'GB', 'GB'],
    // Label heuristics mean a name: only the explicit token promises a code.
    ['<input name="country">', 'United Kingdom', 'United Kingdom'],
  ])('%s given %s holds %s', (html, value, expected) => {
    const element = mount(html);
    const events: string[] = [];
    for (const type of ['input', 'change']) element.addEventListener(type, () => events.push(type));
    expect(writeValue(element, value)).toBe(true);
    expect(element.value).toBe(expected);
    expect(events).toEqual(['input', 'change']);
  });

  it.each([
    ['<input autocomplete="country" value="">', 'Scotland'],
    ['<input autocomplete="country" value="">', 'Atlantis'],
    ['<input autocomplete="country" maxlength="1">', 'GB'],
    ['<input autocomplete="country-name" maxlength="2">', 'United Kingdom'],
  ])('writes nothing, and no name, into %s given %s', (html, value) => {
    const element = mount(html);
    const event = vi.fn();
    element.addEventListener('input', event);
    expect(writeValue(element, value, { overwrite: true })).toBe(false);
    expect(element.value).toBe('');
    expect(event).not.toHaveBeenCalled();
  });

  it('still matches a country select by code, name or alias', () => {
    for (const [value, options, expected] of [
      ['GB', '<option value="GB">United Kingdom</option>', 'GB'],
      ['GB', '<option value="826">United Kingdom</option>', '826'],
      ['Scotland', '<option>Scotland</option>', 'Scotland'],
    ]) {
      const element = mount(
        `<select autocomplete="country"><option value="">Choose</option>${options}</select>`,
      );
      expect(writeValue(element, value)).toBe(true);
      expect(element.value).toBe(expected);
    }
  });
});
