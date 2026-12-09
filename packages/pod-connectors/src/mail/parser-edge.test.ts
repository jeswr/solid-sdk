// AUTHORED-BY Claude Fable 5.2
/** Hostile and malformed input at the mail parsers' edges: the inert HTML tokenizer, the
 * HTML-to-text reader, the markup extractor's bounds and Google's receiver trace grammar. */
import { describe, expect, it } from "vitest";
import {
  googleAuthenticationResults,
  googleMxReceived,
} from "../../test-support/markup-fixtures.js";
import { htmlToText } from "./html-text.js";
import { extractEmailMarkup, extractEmailMarkupResult } from "./markup.js";
import { type HtmlMarkupToken, markupHtmlTokens } from "./markup-html.js";
import { googleAuthentication, googleReceivedTime, receiverHeaders } from "./receiver.js";

const tokens = (html: string): HtmlMarkupToken[] => [...markupHtmlTokens(html)];
const attrs = (token: HtmlMarkupToken | undefined): Record<string, string> =>
  token && "attrs" in token ? Object.fromEntries(token.attrs) : {};

describe("markup HTML tokenizer edges", () => {
  it("ends the scan at an unterminated comment", () => {
    expect(tokens("before<!-- never closed <p itemprop=name>hidden</p>")).toEqual([
      { kind: "text", value: "before" },
    ]);
  });
  it("skips declarations and tags that do not start with a letter", () => {
    expect(tokens("<!doctype html><1x>kept</1x><p>")).toEqual([
      { kind: "text", value: "kept" },
      { kind: "start", tag: "p", attrs: new Map(), void: false },
    ]);
  });
  it("reads self-closing syntax, a stray slash and a stray equals sign as no attribute", () => {
    const [br, a, b] = tokens('<br/><a / href="one"><b =x id=y>');
    expect(br).toEqual({ kind: "start", tag: "br", attrs: new Map(), void: true });
    expect(attrs(a)).toEqual({ href: "one" });
    expect(attrs(b)).toEqual({ x: "", id: "y" });
  });
  it("keeps the first spelling of a duplicated attribute", () => {
    expect(attrs(tokens("<a href=first HREF=second>")[0])).toEqual({ href: "first" });
  });
  it("stops at plaintext, whose content can never be closed", () => {
    expect(tokens("<p>a<plaintext><span itemprop=name>raw</span>")).toEqual([
      { kind: "start", tag: "p", attrs: new Map(), void: false },
      { kind: "text", value: "a" },
    ]);
  });
  it("needs a delimited raw-text end tag and stops when none follows", () => {
    // "</scripts" is not the end tag; the real one follows.
    expect(tokens("<script>a</scripts>b</script>c")).toEqual([
      { kind: "raw", tag: "script", attrs: new Map(), value: "a</scripts>b" },
      { kind: "text", value: "c" },
    ]);
    // An end tag cut off at the end of input closes nothing.
    expect(tokens("<script>a</script")).toEqual([]);
    // A delimited end tag runs to the next ">", wherever it is; without one the scan ends.
    expect(tokens("<title>a</title <p>after")).toEqual([
      { kind: "raw", tag: "title", attrs: new Map(), value: "a" },
      { kind: "text", value: "after" },
    ]);
    expect(tokens("<title>a</title ")).toEqual([
      { kind: "raw", tag: "title", attrs: new Map(), value: "a" },
    ]);
  });
});

describe("HTML to text edges", () => {
  it("keeps numeric references without digits literal", () => {
    expect(htmlToText("a &#; b &#x; c &#12a; d &#xzz; e &#65;")).toBe(
      "a &#; b &#x; c &#12a; d &#xzz; e A",
    );
  });
  it("drops skipped content whose end tag is cut off before its closing bracket", () => {
    expect(htmlToText("shown<style>p{color:red}</style")).toBe("shown");
  });
});

const ld = (value: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const ORDER = '<div itemscope itemtype="https://schema.org/Order">';

describe("email markup extractor bounds", () => {
  it("drops a nested node with an explicit unsupported type and keeps an untyped one", () => {
    const [item] = extractEmailMarkup(
      ld({
        "@type": "Order",
        orderNumber: "TEST-1",
        seller: { "@type": "https://evil.example.test/Organization", name: "Spoof" },
        broker: { name: "Untyped broker" },
      }),
    );
    expect(item?.properties.seller).toBeUndefined();
    expect(item?.properties.broker).toEqual([{ properties: { name: ["Untyped broker"] } }]);
  });
  it("keeps at most 64 values of one JSON-LD property", () => {
    const names = Array.from({ length: 70 }, (_, i) => `n${i}`);
    const [item] = extractEmailMarkup(ld({ "@type": "Order", name: names }));
    expect(item?.properties.name).toEqual(names.slice(0, 64));
  });
  it("keeps at most 64 values of one microdata property", () => {
    const spans = Array.from({ length: 70 }, (_, i) => `<span itemprop=name>n${i}</span>`);
    const [item] = extractEmailMarkup(`${ORDER}${spans.join("")}</div>`);
    expect(item?.properties.name).toHaveLength(64);
    expect(item?.properties.name?.[63]).toBe("n63");
  });
  it("drops a nested microdata scope without an item type", () => {
    const [item] = extractEmailMarkup(
      `${ORDER}<meta itemprop=orderNumber content=TEST-2>` +
        "<div itemprop=seller itemscope><span itemprop=name>Untyped</span></div></div>",
    );
    expect(item?.properties).toEqual({ orderNumber: ["TEST-2"] });
  });
  it("reads src and value attributes as microdata values and never the element text", () => {
    const [item] = extractEmailMarkup(
      `${ORDER}<img itemprop=image src="https://shop.example.test/mug.png">` +
        '<data itemprop=orderNumber value="TEST-3">shown text</data></div>',
    );
    expect(item?.properties).toEqual({
      image: ["https://shop.example.test/mug.png"],
      orderNumber: ["TEST-3"],
    });
  });
  it("skips a microdata attribute value over the string cap", () => {
    const [item] = extractEmailMarkup(
      `${ORDER}<meta itemprop=name content="${"x".repeat(8193)}">` +
        "<meta itemprop=orderNumber content=TEST-4></div>",
    );
    expect(item?.properties).toEqual({ orderNumber: ["TEST-4"] });
  });
  it("stops at the scalar character budget and reports truncation", () => {
    const names = Array.from({ length: 40 }, (_, i) => String(i % 10).repeat(8000));
    const result = extractEmailMarkupResult(ld({ "@type": "Order", name: names }));
    // 32 values of 8,000 characters fit the 256 KiB budget; the 33rd does not.
    expect(result.truncated).toBe(true);
    expect(result.items[0]?.properties.name).toEqual(names.slice(0, 32));
    expect(result.scalarCharacters).toBe(256_000);
  });
  it("refuses a number once strings have filled the scalar budget exactly", () => {
    const names = [...Array.from({ length: 32 }, () => "n".repeat(8000)), "n".repeat(6144)];
    const result = extractEmailMarkupResult(ld({ "@type": "Order", name: names, price: 7 }));
    expect(result.truncated).toBe(true);
    expect(result.scalarCharacters).toBe(256 * 1024);
    expect(result.items[0]?.properties.name).toHaveLength(33);
    expect(result.items[0]?.properties.price).toBeUndefined();
  });
  it("ignores an end tag that matches no open element", () => {
    const [item] = extractEmailMarkup(
      `${ORDER}</table><span itemprop=orderNumber>TEST-5</span></b></div>`,
    );
    expect(item?.properties).toEqual({ orderNumber: ["TEST-5"] });
  });
  it("ignores elements nested past the depth cap and resumes at the same level", () => {
    const result = extractEmailMarkupResult(
      ORDER +
        "<div>".repeat(31) +
        "<span itemprop=name>too <br>deep<i>er</i></span>" +
        "</div>".repeat(31) +
        "<span itemprop=name>Shallow</span></div>",
    );
    expect(result.truncated).toBe(true);
    expect(result.items).toEqual([{ type: "Order", properties: { name: ["Shallow"] } }]);
  });
  it("stops at the microdata scope cap, keeping the items already finished", () => {
    const scope = `${ORDER}<meta itemprop=orderNumber content=T></div>`;
    const result = extractEmailMarkupResult(scope.repeat(4097), {
      maxItems: 1000,
      maxBytes: 8 * 1024 * 1024,
    });
    expect(result.items).toHaveLength(1000);
    const empty = "<div itemscope></div>".repeat(4096);
    expect(extractEmailMarkup(empty + scope)).toEqual([]);
    expect(extractEmailMarkup("<div itemscope></div>".repeat(4095) + scope)).toHaveLength(1);
  });
});

const raw = (...headers: string[]) =>
  new TextEncoder().encode([...headers, "", "body"].join("\r\n"));
const FROM = "receipts@example.test";
const PASS = "dmarc=pass header.from=example.test";
const anchored = (results: string) =>
  raw(...googleMxReceived(), `Authentication-Results: ${results}`);

describe("Google receiver trace grammar", () => {
  it("skips lines that are not header fields", () => {
    expect(receiverHeaders(raw("not a header line", "Subject: kept"))).toEqual([
      ["subject", "kept"],
    ]);
  });
  it("accepts the anchored fixture, so each refusal below is the cause", () => {
    expect(
      googleAuthentication(raw(...googleMxReceived(), ...googleAuthenticationResults(PASS)), FROM),
    ).toEqual({ dmarc: "pass", alignedDomain: "example.test" });
    expect(googleAuthentication(anchored(`mx.google.com; ${PASS}`), FROM)).toEqual({
      dmarc: "pass",
      alignedDomain: "example.test",
    });
  });
  it.each([
    ["an unbalanced comment before the authserv-id", `(open mx.google.com; ${PASS}`],
    ["a stray closing parenthesis", `mx.google.com; ${PASS} )`],
    ["a quoted string ending in a backslash", `mx.google.com; ${PASS}; spf=pass reason="x\\`],
    ["a property without a value", "mx.google.com; dmarc=pass header.from="],
    ["a property whose value is a separator", "mx.google.com; dmarc=pass header.from=="],
  ])("refuses %s", (_name, results) => {
    expect(googleAuthentication(anchored(results), FROM)).toBeUndefined();
  });
  it("reads a quoted-pair inside a quoted reason as one value", () => {
    expect(
      googleAuthentication(
        anchored('mx.google.com; dmarc=pass reason="a\\"b" header.from=example.test'),
        FROM,
      ),
    ).toEqual({ dmarc: "pass", alignedDomain: "example.test" });
  });

  const traceDate = "Thu, 01 Jan 2026 08:00:00 +0000";
  const received = (clauses: string) => raw(`Received: ${clauses}; ${traceDate}`);
  it("reads the receipt time of a well-formed Google MX trace", () => {
    expect(
      googleReceivedTime(received("from mta.example.test by mx.google.com with ESMTPS id a1")),
    ).toEqual(new Date("2026-01-01T08:00:00Z"));
  });
  it.each([
    ["an odd number of clause tokens", "from mta.example.test by mx.google.com with"],
    ["a quoted clause value", 'from "mta.example.test" by mx.google.com with ESMTPS'],
    ["a quoted clause name", '"from" mta.example.test by mx.google.com with ESMTPS'],
    ["no by clause", "from mta.example.test with ESMTPS id a1"],
  ])("refuses a trace with %s", (_name, clauses) => {
    expect(googleReceivedTime(received(clauses))).toBeUndefined();
  });
  it("refuses a quoted token in the trace date", () => {
    expect(
      googleReceivedTime(
        raw(`Received: from mta.example.test by mx.google.com with ESMTPS; "${traceDate}"`),
      ),
    ).toBeUndefined();
  });

  /** An internal Google relay hop above the MX receipt, identified by an IP literal. */
  const relayed = (by: string) =>
    raw(`Received: by ${by} with SMTP id a1b2; ${traceDate}`, ...googleMxReceived(traceDate));
  it.each([
    "2002:a05:6a10:1234:b0:5ab:cdef:1234",
    "2002:a05::1234",
    "::1",
    "[192.0.2.7]",
  ])("walks through an internal relay at %s", (by) => {
    expect(googleReceivedTime(relayed(by))).toEqual(new Date("2026-01-01T08:00:00Z"));
  });
  it.each([
    ["two compressions", "2002::a05::1234"],
    ["an over-long group", "2002:a05:12345::1"],
    ["too few groups", "2002:a05:6a10:1234"],
    ["an octet over 255", "192.0.2.256"],
  ])("ends the Google block at a malformed IP literal with %s", (_name, by) => {
    expect(googleReceivedTime(relayed(by))).toBeUndefined();
  });
});
