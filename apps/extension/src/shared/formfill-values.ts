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

// ITU-T E.164 country calling codes are prefix-free: +1 and +7 have one digit, the codes
// below two, and every other assigned code three, within the listed two-digit zones.
const TWO_DIGIT_CALLING_CODES = new Set(
  '20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98'.split(
    ' ',
  ),
);
const THREE_DIGIT_CALLING_ZONES = new Set(
  '21 22 23 24 25 26 29 35 37 38 42 50 59 67 68 69 80 85 87 88 96 97 99'.split(' '),
);

export interface TelephoneParts {
  /** `tel-country-code`: "+" and the calling code, when the stored number states one. */
  readonly countryCode: string | null;
  /** `tel-national`: the number as dialled inside its country, when that is certain. */
  readonly national: string | null;
}

/**
 * Split a stored telephone number only as far as it can be done without a numbering plan.
 * A number without "+" may already include an international access prefix (00 or 011).
 * Only a stated "+" code gives a calling code. Derive a national form for +1 alone,
 * where no trunk prefix is added. Elsewhere that prefix varies by country (0 in most,
 * 8 in some, none in others). Area code, local part and extension are never derived.
 */
export function telephoneParts(value: string | null): TelephoneParts {
  const none: TelephoneParts = { countryCode: null, national: null };
  const tel = value?.trim() ?? '';
  const digits = tel.replace(/\D/g, '');
  if (!digits) return none;
  if (!tel.includes('+')) {
    // UK 0114–0118 area codes take seven local digits. A separate "011" group
    // still signals international access, even when the digit count matches.
    const ukNational = digits.length === 11 && /^(?:\(\s*)?011[4-8]/.test(tel);
    if (digits.startsWith('00') || (digits.startsWith('011') && !ukNational)) return none;
    return { ...none, national: tel };
  }
  // Accept a parenthesized calling code, but never infer one from an embedded or
  // repeated plus. Check the entire parenthesized group against the split below.
  const wrapped = /^\(\s*\+\s*(\d{1,3})\s*\)/.exec(tel);
  if ((!wrapped && !tel.startsWith('+')) || tel.indexOf('+') !== tel.lastIndexOf('+')) return none;
  const zone = digits.slice(0, 2);
  const length =
    digits[0] === '1' || digits[0] === '7'
      ? 1
      : TWO_DIGIT_CALLING_CODES.has(zone)
        ? 2
        : THREE_DIGIT_CALLING_ZONES.has(zone)
          ? 3
          : 0;
  if (!length || digits.length <= length) return none;
  const code = digits.slice(0, length);
  if (wrapped && wrapped[1] !== code) return none;
  // Find where the calling code ends in the number as written, keeping its punctuation.
  let end = 0;
  for (let seen = 0; seen < length; end++) if (/\d/.test(tel[end])) seen++;
  const rest = tel.slice(end).replace(/^[\s.)-]+/, '');
  return { countryCode: `+${code}`, national: code === '1' ? rest : null };
}

/**
 * Lines for `address-line1`..`address-line3`. A single-line street keeps the long-standing
 * mapping (street, then the extended address, no third line). A street stored on several
 * lines gives its first line, then the extended address and remaining lines in order;
 * whatever is left after line 2 shares line 3, so nothing is dropped.
 */
export function addressLines(
  street: string | null,
  extended: string | null,
): [string | null, string | null, string | null] {
  const lines = (street ?? '')
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [street, extended, null];
  const rest = [extended, ...lines.slice(1)].filter((line): line is string => Boolean(line));
  return [lines[0], rest[0], rest.slice(1).join(', ') || null];
}
