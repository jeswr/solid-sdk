// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { linkParts } from "../src/apps/mail/lib/quotes";

const links = (text: string) =>
  linkParts(text)
    .filter((part) => part.href)
    .map((part) => [part.text, part.href]);

it.each([
  ["See https://shop.example/a_b?x=1&y=2.", "https://shop.example/a_b?x=1&y=2"],
  ["(https://shop.example/a)", "https://shop.example/a"],
  ["[http://shop.example/a], then", "http://shop.example/a"],
  ["https://wiki.example/Fern_(plant)", "https://wiki.example/Fern_(plant)"],
  ["“https://shop.example/a”…", "https://shop.example/a"],
  ["<https://shop.example/a>", "https://shop.example/a"],
  ["*https://shop.example/a*", "https://shop.example/a"],
  ["HTTPS://Shop.example/A!", "https://shop.example/A"],
])("links the address in %s without what surrounds it", (text, href) => {
  expect(links(text).map(([, target]) => target)).toEqual([href]);
  expect(
    linkParts(text)
      .map((part) => part.text)
      .join(""),
  ).toBe(text);
});
it("links names that start with www. and email addresses", () => {
  expect(links("Go to www.shop.example/sale, or write to help+uk@shop.example.")).toEqual([
    ["www.shop.example/sale", "https://www.shop.example/sale"],
    ["help+uk@shop.example", "mailto:help%2Buk@shop.example"],
  ]);
  expect(links("mailto:help@shop.example")).toEqual([
    ["help@shop.example", "mailto:help@shop.example"],
  ]);
});
it("shows the address a link opens when it was written to look like another", () => {
  expect(links("https://sh\u043Ep.example/a")).toEqual([
    ["https://xn--shp-ted.example/a", "https://xn--shp-ted.example/a"],
  ]);
  expect(links("http://0x7f.1/a")).toEqual([["http://127.0.0.1/a", "http://127.0.0.1/a"]]);
  // A change of writing direction ends the address.
  expect(links("https://shop.example/\u202Egnp.exe")).toEqual([
    ["https://shop.example/", "https://shop.example/"],
  ]);
});
it.each([
  "javascript:alert(1)",
  "ftp://shop.example/a",
  "file:///etc/passwd",
  "https://shop.example@other.example/",
  "https://",
  "http://[bad",
  "www.",
  "www.shop",
  "xhttps://shop.example",
  "me@home",
  "é.b@shop.exampleé",
  "",
])("leaves %s as text", (text) => {
  expect(links(text)).toEqual([]);
  expect(
    linkParts(text)
      .map((part) => part.text)
      .join(""),
  ).toBe(text);
});
it("reads long and unusual text quickly", () => {
  const started = performance.now();
  for (const text of [
    `https://a.example/${"'".repeat(500_000)}`,
    `https://a.example/${")'".repeat(1000)}`.repeat(200),
    "a.".repeat(500_000),
    "a@".repeat(500_000),
    "www.a.".repeat(200_000),
  ])
    expect(linkParts(text).length).toBeGreaterThan(0);
  expect(performance.now() - started).toBeLessThan(5000);
});
