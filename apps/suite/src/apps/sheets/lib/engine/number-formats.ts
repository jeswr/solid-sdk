// AUTHORED-BY Claude Opus 5.6
/** Number formats in the reader's own order of day and month, and with their own currency. */
import { dateLocale } from "@/lib/dates";

export interface NumberFormat {
  name: string;
  /** As a file stores it; empty for no format. */
  pattern: string;
  example: string;
}

/** `Intl` does not say which currency a region uses. */
const CURRENCIES = new Map(
  `
  AE:AED AR:ARS AU:AUD BR:BRL CA:CAD CH:CHF CL:CLP CN:CNY CO:COP CZ:CZK DK:DKK EG:EGP GB:GBP
  HK:HKD HU:HUF ID:IDR IL:ILS IN:INR IS:ISK JP:JPY KE:KES KR:KRW MA:MAD MX:MXN MY:MYR NG:NGN
  NO:NOK NZ:NZD PH:PHP PK:PKR PL:PLN RO:RON RS:RSD SA:SAR SE:SEK SG:SGD TH:THB TR:TRY TW:TWD
  UA:UAH US:USD VN:VND ZA:ZAR
`
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(":") as [string, string]),
);
const EURO = new Set(
  "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK AD MC ME SM VA XK".split(" "),
);

/** The language and region that dates are shown in: the choice in Settings, or the browser's. */
export function readerLocale(): string {
  return dateLocale() ?? new Intl.DateTimeFormat().resolvedOptions().locale;
}

/** The currency of the reader's region; dollars where it isn't known. */
export function currencyOf(locale: string): string {
  const region = new Intl.Locale(locale).maximize().region as string;
  return EURO.has(region) ? "EUR" : (CURRENCIES.get(region) ?? "USD");
}

/** "£1,234.50" as a pattern: the sign and its place follow the locale, the digits the engine. */
function money(locale: string, currency: string): NumberFormat {
  const format = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  });
  const parts = format.formatToParts(1);
  const at = parts.findIndex(({ type }) => type === "currency");
  const first = parts.findIndex(({ type }) => type === "integer");
  const sign = (parts[at] as Intl.NumberFormatPart).value;
  // JPY and others have no smaller coin.
  const places = format.resolvedOptions().maximumFractionDigits as number;
  const digits = places ? `#,##0.${"0".repeat(places)}` : "#,##0";
  const letters = /\p{L}$/u.test(sign);
  const pattern = at < first ? `"${letters ? `${sign} ` : sign}"${digits}` : `${digits}" ${sign}"`;
  const amount = places ? "1,234.50" : "1,235";
  return {
    name: `Currency (${sign})`,
    pattern,
    example: at < first ? `${letters ? `${sign} ` : sign}${amount}` : `${amount} ${sign}`,
  };
}

/** A date of numbers only, in the order the reader writes it. */
export function datePattern(locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    calendar: "gregory",
    numberingSystem: "latn",
  }).formatToParts(0);
  const letters: Record<string, string> = { day: "dd", month: "mm", year: "yyyy" };
  const order = parts.flatMap(({ type }) => letters[type] ?? []);
  const literal = parts.find(({ type }) => type === "literal") as Intl.DateTimeFormatPart;
  const between = literal.value.trim();
  return order.join(/^[-./]$/.test(between) ? between : "/");
}

const two = (value: number) => String(value).padStart(2, "0");
function written(pattern: string, date: Date): string {
  return pattern
    .replace("yyyy", String(date.getFullYear()))
    .replace("dd", two(date.getDate()))
    .replace("mm", two(date.getMonth() + 1));
}

export interface NumberFormats {
  /** Every format in the list, in order. */
  list: NumberFormat[][];
  number: string;
  percent: string;
  currency: NumberFormat;
  date: string;
  time: string;
  scientific: string;
}

const OTHER_MONEY = ["GBP", "EUR", "USD"];

export function numberFormats(locale = readerLocale(), now = new Date()): NumberFormats {
  const own = currencyOf(locale);
  const currency = money(locale, own);
  const others = OTHER_MONEY.filter((code) => code !== own).map((code) => money(locale, code));
  const date = datePattern(locale);
  const day = written(date, now);
  const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
  const number = "#,##0.00";
  const percent = "0.00%";
  const scientific = "0.00E+00";
  return {
    list: [
      [
        { name: "Automatic", pattern: "", example: "" },
        { name: "Plain text", pattern: "@", example: "" },
      ],
      [
        { name: "Number", pattern: number, example: "1,234.50" },
        { name: "Whole number", pattern: "#,##0", example: "1,235" },
        { name: "Percent", pattern: percent, example: "12.50%" },
        { name: "Scientific", pattern: scientific, example: "1.23E+03" },
      ],
      [currency, ...others],
      [
        { name: "Date", pattern: date, example: day },
        { name: "Date with month name", pattern: "d mmm yyyy", example: longDay(now) },
        { name: "Time", pattern: "hh:mm", example: time },
        { name: "Date and time", pattern: `${date} hh:mm`, example: `${day} ${time}` },
        { name: "Duration", pattern: "[h]:mm:ss", example: "24:01:00" },
      ],
    ],
    number,
    percent,
    currency,
    date,
    time: "hh:mm",
    scientific,
  };
}

const longDay = (date: Date) =>
  `${date.getDate()} ${date.toLocaleString("en-GB", { month: "short" })} ${date.getFullYear()}`;

const KINDS: [RegExp, string][] = [
  [/%/, "Percent"],
  [/E\+/i, "Scientific"],
  [/[yd]/i, "Date"],
  [/[hs]/i, "Time"],
  [/[0#]/, "Number"],
];

/** Text in quotes or after a backslash, padding, colours and languages; "[h]" counts hours. */
const WORDS = /"[^"]*"|\\.|_.|\*.|\[(?![hms]+\])[^\]]*\]/gi;

/** The name of a cell's format, for the toolbar. One from another program has only its kind. */
export function formatName({ list }: NumberFormats, pattern: string): string {
  if (!pattern || pattern === "General") return "Automatic";
  const known = list.flat().find((each) => each.pattern === pattern);
  if (known) return known.name;
  // "[$CHF-807]" is a currency's sign, and "[$-409]" only a language.
  if (/\p{Sc}(?!-)/u.test(pattern)) return "Currency";
  const bare = pattern.replace(WORDS, "");
  return KINDS.find(([kind]) => kind.test(bare))?.[1] ?? "Custom";
}

/** A moment as the engine counts it: days since 30 December 1899, in local time. */
export function dateSerial(date: Date, part: "date" | "time"): number {
  const day =
    (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) + 2_209_161_600_000) /
    86_400_000;
  const seconds = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
  return part === "date" ? day : seconds / 86_400;
}
