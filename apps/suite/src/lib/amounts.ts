// AUTHORED-BY Claude Opus 5.6
/**
 * Amounts and other numbers as people type or paste them: "£1,234.56", "1.234,56", "12,50".
 *
 * One separator with three digits after it ("1.234", "1,234") can mean a thousand or a fraction.
 * That is never guessed at: the answer names both, for the form to ask which one is meant.
 */
export type TypedNumber =
  /** An exact decimal: digits, with a point and a minus sign where needed. */
  | { readonly kind: "number"; readonly value: string }
  /** Both readings, each written so that it can be typed back and is then read one way. */
  | { readonly kind: "unclear"; readonly whole: string; readonly fraction: string }
  | { readonly kind: "unreadable" };

export interface NumberRules {
  /** The most decimal places it can have, if there is a limit. */
  readonly digits?: number;
  /** An ISO code. Its sign or code may stand before or after the number; another one may not. */
  readonly currency?: string;
  /** False for a measure that never reaches a thousand, so one separator is a decimal point. */
  readonly thousands?: boolean;
}

const UNREADABLE = { kind: "unreadable" } as const;
const SPACES = /[\s\u00a0\u2009\u202f]+/gu;
/** Groups of three, or the last of three after groups of two as in India. */
const GROUPED =
  /^[1-9]\d{0,2}(?:(?: \d{3})+|(?:'\d{3})+|(?:,\d{2,3})*,\d{3}|(?:\.\d{2,3})*\.\d{3})$/;

function signsOf(currency: string): string[] {
  const signs = (["narrowSymbol", "symbol"] as const).flatMap((currencyDisplay) =>
    new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay })
      .formatToParts(0)
      .filter(({ type }) => type === "currency")
      .map(({ value }) => value.toLowerCase()),
  );
  // An abbreviation can end in a full stop: "kr.500" is five hundred, not a half.
  const code = currency.toLowerCase();
  const dotted = signs
    .filter((sign) => sign !== code && /\p{L}$/u.test(sign))
    .map((sign) => `${sign}.`);
  return [code, ...signs, ...dotted].sort((a, b) => b.length - a.length);
}
/** Takes off the currency's own sign. "5k" and "$5" in pounds keep theirs, and so are refused. */
function withoutSign(text: string, currency: string): string {
  const lower = text.toLowerCase();
  for (const sign of signsOf(currency)) {
    if (lower.startsWith(sign)) {
      const rest = text.slice(sign.length);
      // "SEK.500": whether the point is the code's or the number's can't be told, so it is refused.
      return /\p{L}$/u.test(sign) && /^[.,]/.test(rest) ? text : rest.trim();
    }
    if (lower.endsWith(sign)) return text.slice(0, -sign.length).trim();
  }
  return text;
}

export function readNumber(typed: string, rules: NumberRules = {}): TypedNumber {
  const { digits, currency, thousands = true } = rules;
  let text = typed.trim().replace(SPACES, " ").replace(/[’ʼ]/g, "'").replace(/−/g, "-");
  let sign = "";
  // The minus can stand on either side of the currency's sign.
  const takeSign = () => {
    const found = sign ? undefined : /^[-+] ?/.exec(text)?.[0];
    if (!found) return;
    sign = found.charAt(0);
    text = text.slice(found.length);
  };
  takeSign();
  if (currency) text = withoutSign(text, currency);
  takeSign();
  const minus = sign === "-" ? "-" : "";

  const number = (whole: string, fraction: string): TypedNumber => {
    const start = whole.replace(/\D/g, "").replace(/^0+(?=\d)/, "") || "0";
    // Nothing is lost with zeros past the last place that counts.
    const end =
      digits === undefined
        ? fraction
        : fraction.slice(0, digits) + fraction.slice(digits).replace(/0+$/, "");
    const zero = !/[1-9]/.test(start + end);
    return { kind: "number", value: `${zero ? "" : minus}${start}${end && `.${end}`}` };
  };

  const marks = text.match(/[.,]/g) ?? [];
  if (GROUPED.test(text)) {
    // One separator only is unclear, unless there can be nothing after the point.
    if (marks.length === 1 && digits !== 0) {
      const [whole = "", fraction = ""] = text.split(/[.,]/);
      if (!thousands) return number(whole, fraction);
      return {
        kind: "unclear",
        whole: `${minus}${whole}${fraction}`,
        // Fewer places, or one more, can only be a fraction.
        fraction: `${minus}${whole}.${digits !== undefined && digits < 3 ? fraction.slice(0, digits) : `${fraction}0`}`,
      };
    }
    return number(text, "");
  }
  const at = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  if (at < 0) return /^\d+$/.test(text) ? number(text, "") : UNREADABLE;
  const whole = text.slice(0, at);
  const fraction = text.slice(at + 1);
  // The last separator is the decimal point only when the ones before it are another kind.
  if (!/^\d+$/.test(fraction) || whole.includes(text.charAt(at))) return UNREADABLE;
  if (!/^\d*$/.test(whole) && !GROUPED.test(whole)) return UNREADABLE;
  return number(whole, fraction);
}

/** What to ask when an amount can be read two ways. */
export const whichNumber = ({ whole, fraction }: { whole: string; fraction: string }): string =>
  `Is this ${whole} or ${fraction}? Type the one you mean.`;
