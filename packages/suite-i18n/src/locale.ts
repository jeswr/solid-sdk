// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export const locales = ["en", "es", "fr", "de", "pt", "ar"] as const;
export type Locale = (typeof locales)[number];
export const localeNames: Record<Locale, string> = {
  en: "English",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  pt: "Português",
  ar: "العربية",
};

function canonical(locale: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(locale)[0];
  } catch {
    return undefined;
  }
}

/** Stored choice wins; each browser preference tries its region, then its base language. */
export function negotiateLocale(
  stored?: string | null,
  languages: readonly string[] = [],
  supported: readonly string[] = locales,
): string {
  const available = supported.map((value) => ({ value, tag: canonical(value) }));
  for (const requested of [stored, ...languages]) {
    if (!requested) continue;
    let tag = canonical(requested);
    while (tag) {
      const exact = available.find((value) => value.tag === tag);
      if (exact) return exact.value;
      const cut = tag.lastIndexOf("-");
      if (cut === -1) {
        const region = available.find((value) => value.tag?.split("-")[0] === tag);
        if (region) return region.value;
        break;
      }
      tag = tag.slice(0, cut);
    }
  }
  return "en";
}

/** Base languages written right to left. */
export const rtlLanguages: readonly string[] = ["ar", "he", "fa", "ur"];

export function dir(locale: string): "rtl" | "ltr" {
  return rtlLanguages.includes(canonical(locale)?.split("-")[0] ?? "") ? "rtl" : "ltr";
}

/**
 * The locale for dates and times: the browser's regional form of the chosen language when it has
 * one ("en" in a British browser gives "en-GB"), carrying the 12 or 24-hour choice as a Unicode
 * extension so every `Intl.DateTimeFormat` follows it.
 */
export function resolveDateLocale(
  locale: string,
  languages: readonly string[] = [],
  hourCycle?: "h12" | "h23",
): string {
  const base = new Intl.Locale(canonical(locale) ?? "en");
  const regional = languages
    .map(canonical)
    .find((tag) => tag !== undefined && new Intl.Locale(tag).language === base.language);
  return new Intl.Locale(regional ?? base, hourCycle ? { hourCycle } : {}).toString();
}

/** Dates and times use `dateLocale`; everything else uses the language itself. */
export function createFormatters(locale: string, dateLocale: string = locale) {
  return {
    date: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(dateLocale, options).format(value),
    time: (value: Date | number, options: Intl.DateTimeFormatOptions = {}) => {
      const settings =
        options.timeStyle || options.dateStyle
          ? options
          : ({
              hour: "numeric",
              minute: "2-digit",
              ...options,
            } satisfies Intl.DateTimeFormatOptions);
      return new Intl.DateTimeFormat(dateLocale, settings).format(value);
    },
    number: (value: number, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(locale, options).format(value),
    relativeTime: (
      value: number,
      unit: Intl.RelativeTimeFormatUnit,
      options?: Intl.RelativeTimeFormatOptions,
    ) => new Intl.RelativeTimeFormat(locale, options).format(value, unit),
    list: (value: Iterable<string>, options?: Intl.ListFormatOptions) =>
      new Intl.ListFormat(locale, options).format(value),
  };
}
