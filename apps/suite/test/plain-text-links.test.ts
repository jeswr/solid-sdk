// AUTHORED-BY Claude Opus 5.5
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { plainTextLinks } from "../src/lib/plain-text-links";

const html = (text: string) =>
  renderToStaticMarkup(createElement(Fragment, null, ...plainTextLinks(text)));
const link = (href: string, label = href) =>
  `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

describe("plainTextLinks (int10 590-F15)", () => {
  it("leaves trailing sentence punctuation and unbalanced brackets outside the link", () => {
    expect(html("See https://a.example/x.")).toBe(`See ${link("https://a.example/x")}.`);
    expect(html("(see https://a.example/x).")).toBe(`(see ${link("https://a.example/x")}).`);
    expect(html("[https://a.example/x]!?")).toBe(`[${link("https://a.example/x")}]!?`);
    expect(html('"https://a.example/x",')).toBe(`&quot;${link("https://a.example/x")}&quot;,`);
  });
  it("keeps balanced brackets and inner punctuation inside the link", () => {
    expect(html("https://en.example/wiki/Foo_(bar)")).toBe(
      link("https://en.example/wiki/Foo_(bar)"),
    );
    expect(html("https://a.example/a.b?c=1;d=2 x")).toBe(
      `${link("https://a.example/a.b?c=1;d=2")} x`,
    );
  });
  it("does not linkify URLs with userinfo or malformed URLs", () => {
    expect(html("https://trusted.example@other.example/")).toBe(
      "https://trusted.example@other.example/",
    );
    expect(html("https://u:p@a.example/ ok")).toBe("https://u:p@a.example/ ok");
    expect(html("https://[bad")).toBe("https://[bad");
    expect(html("https://.")).toBe("https://.");
  });
  it("gives repeated links distinct keys", () => {
    const nodes = plainTextLinks("https://a.example https://a.example");
    const keys = nodes.flatMap((node) => (typeof node === "string" ? [] : [node.key]));
    expect(keys).toEqual(["https://a.example-1", "https://a.example-2"]);
  });
});
