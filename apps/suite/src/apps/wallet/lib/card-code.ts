// AUTHORED-BY Claude Opus 5.6
/**
 * The code printed on a card or ticket, as Wallet stores it: one `schema:ticketToken` string that
 * starts with the kind of symbol, such as `qrCode:AB34`. The prefixes for QR, Aztec, Code 128, EAN
 * and UPC-A codes are the ones Google documents for tickets; the others follow their pattern.
 * Everything that reads or writes that string is here.
 */
import type { WalletItemData } from "@jeswr/solid-wallet";
import { type CardType, cardType } from "./card-types";

export type CodeKind =
  | "qr"
  | "aztec"
  | "pdf417"
  | "data-matrix"
  | "code128"
  | "ean"
  | "code39"
  | "itf"
  | "codabar";
export interface CardCode {
  kind: CodeKind;
  /** Exactly what a reader gets, spaces included. */
  content: string;
}
/** A card with its own code. The wallet model names the field `code`. */
export type Coded = { code?: string | undefined };
export type CodedItem = WalletItemData & Coded;

const digits = (content: string) => /^\d+$/.test(content);
/** The last digit of an EAN or UPC number is worked out from the others. */
function checks(content: string): boolean {
  const sum = [...content]
    .reverse()
    .reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}
interface CodeRule {
  /** What the person sees. */
  label: string;
  prefix: string;
  /** Bars, with what they hold written underneath, rather than a square of dots. */
  linear?: boolean;
  /** Only digits and the like fit, so the spaces a card prints are left out. */
  tight?: boolean;
  /** Nothing in it shows a misread, so the camera has to read the same twice. */
  unchecked?: boolean;
  /** Why this content can't be in such a code. */
  problem?: (content: string) => string | undefined;
}
export const CODE_RULES: Record<CodeKind, CodeRule> = {
  qr: { label: "QR code", prefix: "qrCode" },
  aztec: { label: "Aztec code", prefix: "aztecCode" },
  pdf417: { label: "PDF417 code", prefix: "pdf417" },
  "data-matrix": { label: "Data Matrix code", prefix: "dataMatrix" },
  code128: {
    label: "Code 128 barcode",
    prefix: "barcode128",
    linear: true,
    problem: (content) =>
      /^[ -~]+$/.test(content)
        ? undefined
        : "A Code 128 barcode holds only plain letters, digits and signs.",
  },
  ean: {
    label: "EAN barcode",
    prefix: "barcodeEAN",
    linear: true,
    tight: true,
    problem: (content) =>
      !digits(content) || ![8, 13].includes(content.length)
        ? "An EAN barcode holds 8, 12 or 13 digits."
        : checks(content)
          ? undefined
          : "These digits don't belong together. Check them against the card.",
  },
  code39: {
    label: "Code 39 barcode",
    prefix: "barcode39",
    linear: true,
    unchecked: true,
    problem: (content) =>
      /^[A-Z0-9 $%+./-]+$/.test(content)
        ? undefined
        : "A Code 39 barcode holds only capital letters, digits and the signs $ % + . / -",
  },
  itf: {
    label: "ITF barcode",
    prefix: "barcodeITF",
    linear: true,
    unchecked: true,
    tight: true,
    problem: (content) =>
      digits(content) && content.length % 2 === 0
        ? undefined
        : "An ITF barcode holds an even number of digits.",
  },
  codabar: {
    label: "Codabar barcode",
    prefix: "codabar",
    linear: true,
    unchecked: true,
    tight: true,
    problem: (content) =>
      /^[A-D][0-9$+./:-]+[A-D]$/.test(content)
        ? undefined
        : "A Codabar barcode holds digits between two letters from A to D, such as A40156B.",
  },
};
export const CODE_KINDS = Object.keys(CODE_RULES) as CodeKind[];
const UPC_A = "barcodeUPCA";

/** A 12-digit UPC-A number is drawn with the same bars as the EAN number with a 0 before it. */
const whole = (kind: CodeKind, content: string) =>
  kind === "ean" && /^\d{12}$/.test(content) ? `0${content}` : content;

/** The stored string. */
export function formatCode({ kind, content }: CardCode): string {
  const rule = CODE_RULES[kind];
  return `${rule.prefix}:${whole(kind, rule.tight ? content.replace(/\s+/g, "") : content)}`;
}
/** Kind and content of a stored string, or nothing when it is not one Wallet knows. */
export function parseCode(token: string | undefined): CardCode | undefined {
  const [prefix, content] = /^([^:]+):([\s\S]*)$/.exec(token ?? "")?.slice(1) ?? [];
  if (content === undefined) return undefined;
  if (prefix === UPC_A) return { kind: "ean", content: whole("ean", content) };
  const kind = CODE_KINDS.find((name) => CODE_RULES[name].prefix === prefix);
  return kind && { kind, content };
}
/** Why a code can't be drawn, or nothing when it can. */
export function codeProblem({ kind, content }: CardCode): string | undefined {
  if (!content.trim()) return "Type what the code holds, or remove the code.";
  // Some licences and parcels use separators no document in the pod can hold: they would be dropped.
  if (/(?![\t\n\r])\p{Cc}/u.test(content))
    return "This code has hidden signs in it that Wallet can't keep.";
  return CODE_RULES[kind].problem?.(content);
}
/** A code of the chosen kind for a number typed as the card prints it. */
export function codeOfNumber(kind: CodeKind, number: string): string {
  return formatCode({ kind, content: number.replace(/\s+/g, "") });
}
/** What a barcode holds as the card prints it: a UPC-A number without the 0 kept before it. */
export const printedContent = ({ kind, content }: CardCode): string =>
  kind === "ean" && /^0\d{12}$/.test(content) ? content.slice(1) : content;
/** The card number inside a code, when that is all it holds. */
export const plainNumber = (code: CardCode): string | undefined =>
  digits(code.content) ? printedContent(code) : undefined;

/** Whether the card's number, as Code 128, stands in for a code it doesn't have. */
export const drawsNumber = (type: CardType): boolean => !!type.scannable && !type.ownCode;
/** Whether holding this card up shows something to scan. */
export function showsCode(item: CodedItem): boolean {
  return item.code ? !!parseCode(item.code) : drawsNumber(cardType(item)) && !!item.identifier;
}
