// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { type NumberRules, readNumber, whichNumber } from "../src/lib/amounts";

const pounds: NumberRules = { currency: "GBP", digits: 2 };
const value = (text: string, rules: NumberRules = pounds) => {
  const read = readNumber(text, rules);
  return read.kind === "number" ? read.value : read.kind;
};

it("reads a sign that is an abbreviation with its full stop", () => {
  const kroner = { currency: "DKK", digits: 2 };
  expect(value("kr.50", kroner)).toBe("50");
  expect(value("kr.500", kroner)).toBe("500");
  expect(value("kr. 1.234,50", kroner)).toBe("1234.50");
  expect(value("500 kr.", kroner)).toBe("500");
  expect(value("kr 0.50", kroner)).toBe("0.50");
  expect(value("Rs.500", { currency: "PKR", digits: 2 })).toBe("500");
  // The point could be the code's or the number's.
  expect(value("EUR.500", { currency: "EUR", digits: 2 })).toBe("unreadable");
  expect(value("CHF.50", { currency: "CHF", digits: 2 })).toBe("unreadable");
  expect(value("£.50")).toBe("0.50");
});

describe("reading a typed amount", () => {
  it.each([
    ["12.50", "12.50"],
    ["12,50", "12.50"],
    ["12,5", "12.5"],
    ["7", "7"],
    ["0", "0"],
    ["-0.00", "0.00"],
    ["007", "7"],
    [".5", "0.5"],
    ["£5", "5"],
    ["5 £", "5"],
    ["GBP 5", "5"],
    ["5 gbp", "5"],
    ["£1,234.56", "1234.56"],
    ["1.234,56", "1234.56"],
    ["1 234,56", "1234.56"],
    ["1\u202f234,56\u00a0£", "1234.56"],
    ["1’234.56", "1234.56"],
    ["1'234'567", "1234567"],
    ["1 234", "1234"],
    ["1,234,567", "1234567"],
    ["1.234.567", "1234567"],
    ["1,23,456.70", "123456.70"],
    ["-£5", "-5"],
    ["£-5", "-5"],
    ["−5", "-5"],
    ["+5", "5"],
    ["-1.234,56", "-1234.56"],
    // Too exact for pounds, and for the form to refuse: it is not a thousand.
    ["0.123", "0.123"],
    ["0,500", "0.50"],
    ["1234.567", "1234.567"],
    ["1,234.567", "1234.567"],
    ["12.5000", "12.50"],
  ])("reads %s as %s", (text, expected) => expect(value(text)).toBe(expected));

  it.each([
    "",
    "-",
    "£",
    "five",
    "5k",
    "$5",
    "5 EUR",
    "12 50",
    "1 2345",
    "1,2,3",
    "1,23,45",
    "1,234,56",
    "1.234.56",
    "1,23.45.6",
    "12,3456.78",
    "5.",
    "--5",
    "1e3",
    "(5)",
  ])("refuses %j rather than guess", (text) => expect(value(text)).toBe("unreadable"));

  it("never decides whether one separator before three digits means a thousand", () => {
    expect(readNumber("1,234", pounds)).toEqual({
      kind: "unclear",
      whole: "1234",
      fraction: "1.23",
    });
    expect(readNumber("1.234", pounds)).toEqual({
      kind: "unclear",
      whole: "1234",
      fraction: "1.23",
    });
    expect(readNumber("-£12.500", pounds)).toEqual({
      kind: "unclear",
      whole: "-12500",
      fraction: "-12.50",
    });
    // A dinar has a thousand fils.
    const dinar = { currency: "KWD", digits: 3 };
    expect(readNumber("1.234", dinar)).toEqual({
      kind: "unclear",
      whole: "1234",
      fraction: "1.2340",
    });
    // Without a limit on the places both are possible too.
    expect(readNumber("1.234")).toEqual({ kind: "unclear", whole: "1234", fraction: "1.2340" });
  });

  it("reads back either answer to that question one way", () => {
    for (const rules of [pounds, { currency: "KWD", digits: 3 }, {}])
      for (const text of ["1,234", "999.001", "10.000"]) {
        const read = readNumber(text, rules);
        if (read.kind !== "unclear") throw new Error(text);
        expect(Number(value(read.whole, rules))).toBe(Number(text.replace(/[.,]/, "")));
        expect(Number(value(read.fraction, rules))).toBeCloseTo(Number(text.replace(",", ".")), 1);
      }
  });

  it("knows a thousand where there are no decimals, and a decimal where there is no thousand", () => {
    const yen = { currency: "JPY", digits: 0 };
    expect(value("1,234", yen)).toBe("1234");
    expect(value("¥1.234", yen)).toBe("1234");
    expect(value("12.50", yen)).toBe("12.5");
    expect(value("75.125", { thousands: false })).toBe("75.125");
    expect(value("75,125", { thousands: false })).toBe("75.125");
    expect(value("75,5", { thousands: false })).toBe("75.5");
  });

  it("asks in a sentence", () =>
    expect(whichNumber({ whole: "1234", fraction: "1.23" })).toBe(
      "Is this 1234 or 1.23? Type the one you mean.",
    ));
});
