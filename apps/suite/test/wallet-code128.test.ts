// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { code128, code128Values, MAX_CODE_LENGTH, QUIET_ZONE } from "@/apps/wallet/lib/code128";

/** The encoder's output as a string of modules, 1 for a bar. */
function modules(number: string): string {
  const code = code128(number);
  if (!code.ok) throw new Error(code.reason);
  const row = Array<string>(code.width).fill("0");
  for (const bar of code.bars) row.fill("1", bar.x, bar.x + bar.width);
  return row.join("");
}

it("encodes the published PJJ123C example, with its check character and stop pattern", () => {
  // Symbol patterns written out from the ISO/IEC 15417 table: Start B, P J J 1 2 3 C, check, stop.
  // Weighted sum 104 + 48 + 84 + 126 + 68 + 90 + 114 + 245 = 879, and 879 mod 103 is 55.
  const symbols = [
    "11010010000",
    "11101110110",
    "10110111000",
    "10110111000",
    "10011100110",
    "11001110010",
    "11001011100",
    "10001000110",
    "11101000110",
    "1100011101011",
  ];
  const quiet = "0".repeat(QUIET_ZONE);
  expect(modules("PJJ123C")).toBe(`${quiet}${symbols.join("")}${quiet}`);
});
it("packs long digit runs two to a symbol and nothing else", () => {
  expect(code128Values("12345678")).toEqual([105, 12, 34, 56, 78]);
  expect(code128Values("12")).toEqual([105, 12]);
  // An odd run gives its first digit to set B.
  expect(code128Values("12345")).toEqual([104, 17, 99, 23, 45]);
  expect(code128Values("1234AB")).toEqual([105, 12, 34, 100, 33, 34]);
  // Too short a run in the middle would cost more symbols than it saves.
  expect(code128Values("A1234B")).toEqual([104, 33, 17, 18, 19, 20, 34]);
  expect(code128Values("A123456B")).toEqual([104, 33, 99, 12, 34, 56, 100, 34]);
});
it("leaves out the spaces cards print, and keeps the blank margins", () => {
  const code = code128("6330 0555 0192 8841");
  expect(code).toMatchObject({ ok: true, text: "6330055501928841" });
  if (!code.ok) return;
  expect(code.bars[0]?.x).toBe(10);
  const last = code.bars.at(-1);
  expect(code.width - (last?.x ?? 0) - (last?.width ?? 0)).toBe(10);
  // Start, eight pairs, check and stop.
  expect(code.width).toBe(20 + 11 * 10 + 13);
});
it("says plainly when there is no barcode to show", () => {
  const reason = (number?: string) => {
    const code = code128(number);
    return code.ok ? "" : code.reason;
  };
  expect(reason()).toContain("no number");
  expect(reason("   ")).toContain("no number");
  expect(reason("Café-12")).toContain("“é”");
  expect(reason("CARD💳")).toContain("“💳”");
  expect(reason("7".repeat(MAX_CODE_LENGTH + 1))).toContain("too long");
  expect(code128("7".repeat(MAX_CODE_LENGTH)).ok).toBe(true);
});
