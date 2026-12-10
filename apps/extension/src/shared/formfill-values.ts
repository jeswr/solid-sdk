// AUTHORED-BY Codex GPT-6.1-Sol
/** Maximum UTF-16 code units in any extracted or written form-fill value. Oversized values are skipped. */
export const MAX_FORM_FILL_VALUE_LENGTH = 256;

export type CommunicationKind = 'email' | 'tel';

// RFC 5322-lite: one dot-atom mailbox at a DNS domain; no display names, lists or URI queries.
const EMAIL =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

/** Strip the matching scheme, decode mailto addresses once, then validate the bounded scalar. */
export function communicationValue(value: string, kind: CommunicationKind): string | null {
  const scheme = kind === 'email' ? 'mailto:' : 'tel:';
  const trimmed = value.trim();
  const hasScheme = trimmed.toLowerCase().startsWith(scheme);
  let result = hasScheme ? trimmed.slice(scheme.length).trim() : trimmed;
  if (kind === 'email' && hasScheme) {
    // URI queries/fragments are not mailboxes; encoded punctuation belongs to the address.
    if (/[?#]/.test(result)) return null;
    try {
      result = decodeURIComponent(result);
    } catch {
      return null;
    }
  }
  if (result.length > MAX_FORM_FILL_VALUE_LENGTH) return null;
  const valid =
    kind === 'email'
      ? EMAIL.test(result) && !/\s/.test(result)
      : /^[0-9+(). -]+$/.test(result) && /[0-9]/.test(result);
  return valid ? result : null;
}

const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  uk: 'gb',
  gbr: 'gb',
  usa: 'us',
  'united states of america': 'united states',
  'great britain': 'united kingdom',
};

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function withoutAlias(value: string): string {
  const normalized = normalize(value);
  return Object.hasOwn(COUNTRY_ALIASES, normalized) ? COUNTRY_ALIASES[normalized] : normalized;
}

/** The one country table: the runtime's CLDR region names, keyed by ISO 3166-1 alpha-2 code. */
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** English name of an upper-case two-letter region code; null when the table has none. */
function regionName(code: string): string | null {
  // `of` echoes a code it has no name for; ZZ is CLDR's "Unknown Region".
  const name = regionNames.of(code)!;
  return name === code || code === 'ZZ' ? null : name;
}

/** Comparison key for names: case, spacing, accents, apostrophes and "&" do not matter. */
function nameKey(value: string): string {
  return normalize(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/ & /g, ' and ');
}

let codesByName: Map<string, string> | undefined;

/** Lower-case country name for comparing select options; a code or alias becomes its name. */
export function countryName(value: string): string {
  const alias = withoutAlias(value);
  if (/^[a-z]{2}$/.test(alias)) {
    return normalize(regionNames.of(alias.toUpperCase())!);
  }
  return alias;
}

/**
 * ISO 3166-1 alpha-2 code (upper case) for a country given as a code, a known alias or an
 * English name; null when the table does not identify exactly that country. A deprecated
 * code is returned in its current form.
 */
export function countryCode(value: string): string | null {
  const alias = withoutAlias(value);
  if (/^[a-z]{2}$/.test(alias)) {
    const code = new Intl.Locale(`und-${alias}`).region!;
    return regionName(code) ? code : null;
  }
  if (!codesByName) {
    codesByName = new Map();
    for (let first = 65; first <= 90; first++) {
      for (let second = 65; second <= 90; second++) {
        const code = String.fromCharCode(first, second);
        const name = regionName(code);
        // Skip deprecated codes, which carry the name of their replacement.
        if (name && new Intl.Locale(`und-${code}`).region === code) {
          codesByName.set(nameKey(name), code);
        }
      }
    }
  }
  return codesByName.get(nameKey(alias)) ?? null;
}

/** Country name for display: a recognised code or alias is spelled out, a name is kept. */
export function countryDisplayName(value: string): string {
  const alias = withoutAlias(value);
  const code = /^[a-z]{2}$/.test(alias) ? countryCode(alias) : null;
  return code ? regionName(code)! : value.trim();
}
