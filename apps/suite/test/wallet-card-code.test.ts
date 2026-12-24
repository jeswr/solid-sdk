// AUTHORED-BY Claude Opus 5.6
import type { WalletItemData } from "@jeswr/solid-wallet";
import { expect, it } from "vitest";
import {
  CODE_KINDS,
  CODE_RULES,
  codeOfNumber,
  codeProblem,
  drawsNumber,
  formatCode,
  parseCode,
  plainNumber,
  showsCode,
} from "@/apps/wallet/lib/card-code";
import { CARD_TYPES, type CardType } from "@/apps/wallet/lib/card-types";

const type = (id: string) => CARD_TYPES.find((entry) => entry.id === id) as CardType;
const card = (kind: WalletItemData["kind"], extra: object = {}) => ({
  kind,
  name: "Card",
  created: new Date(0),
  modified: new Date(0),
  ...extra,
});

it("stores a kind and what the code holds in one string, and gets both back", () => {
  expect(formatCode({ kind: "qr", content: "AB34" })).toBe("qrCode:AB34");
  expect(formatCode({ kind: "aztec", content: "M1WILDER/ALICE  X" })).toBe(
    "aztecCode:M1WILDER/ALICE  X",
  );
  expect(formatCode({ kind: "code128", content: "AB 34" })).toBe("barcode128:AB 34");
  for (const kind of CODE_KINDS)
    expect(parseCode(formatCode({ kind, content: "https://a.example/?t=1:2\nx" }))).toEqual({
      kind,
      content: CODE_RULES[kind].tight ? "https://a.example/?t=1:2x" : "https://a.example/?t=1:2\nx",
    });
  expect(new Set(CODE_KINDS.map((kind) => CODE_RULES[kind].prefix)).size).toBe(CODE_KINDS.length);
});
it("does not guess at a string it doesn't know", () => {
  for (const token of [undefined, "", "AB34", "https://a.example/ticket.png", "toString:1"])
    expect(parseCode(token)).toBeUndefined();
});
it("treats a 12-digit UPC-A number as the EAN number with the same bars", () => {
  expect(parseCode("barcodeUPCA:036000291452")).toEqual({ kind: "ean", content: "0036000291452" });
  expect(formatCode({ kind: "ean", content: "0360 0029 1452" })).toBe("barcodeEAN:0036000291452");
});
it("says why something can't be in a code of its kind", () => {
  const problem = (kind: (typeof CODE_KINDS)[number], content: string) =>
    codeProblem({ kind, content });
  expect(problem("qr", " ")).toContain("Type what the code holds");
  for (const kind of ["qr", "aztec", "pdf417", "data-matrix"] as const)
    expect(problem(kind, "zoë ☃")).toBeUndefined();
  expect(problem("qr", "one\ntwo\tthree")).toBeUndefined();
  expect(problem("qr", "one\u001dtwo")).toContain("hidden signs");
  expect(problem("code128", "GYM 108")).toBeUndefined();
  expect(problem("code128", "CAFÉ")).toContain("plain letters");
  expect(problem("ean", "5012345678900")).toBeUndefined();
  expect(problem("ean", "96385074")).toBeUndefined();
  expect(problem("ean", "5012345678901")).toContain("Check them against the card");
  expect(problem("ean", "50123")).toContain("8, 12 or 13");
  expect(problem("ean", "ABCDEFGH")).toContain("8, 12 or 13");
  expect(problem("code39", "AB-34")).toBeUndefined();
  expect(problem("code39", "ab34")).toContain("capital letters");
  expect(problem("itf", "1234")).toBeUndefined();
  expect(problem("itf", "123")).toContain("even number");
  expect(problem("itf", "12a4")).toContain("even number");
  expect(problem("codabar", "A40156B")).toBeUndefined();
  expect(problem("codabar", "40156")).toContain("between two letters");
});
it("makes a code from a number without the spaces the card prints", () => {
  expect(codeOfNumber("qr", "2901 5550")).toBe("qrCode:29015550");
});
it("finds the card number in a code only when it is all the code holds", () => {
  expect(plainNumber({ kind: "ean", content: "5012345678900" })).toBe("5012345678900");
  expect(plainNumber({ kind: "qr", content: "https://a.example/1" })).toBeUndefined();
});
it("offers codes on tickets, but never makes one up from a booking reference", () => {
  expect(type("ticket").scannable).toBe(true);
  expect(drawsNumber(type("ticket"))).toBe(false);
  expect(drawsNumber(type("loyalty"))).toBe(true);
  expect(drawsNumber(type("passport"))).toBe(false);
  expect(showsCode(card("ticket", { identifier: "EX4Q8R" }))).toBe(false);
  expect(showsCode(card("ticket", { code: "aztecCode:X" }))).toBe(true);
  expect(showsCode(card("ticket", { code: "https://a.example/ticket.png" }))).toBe(false);
  expect(showsCode(card("membership", { identifier: "GYM108" }))).toBe(true);
  expect(showsCode(card("membership"))).toBe(false);
});
