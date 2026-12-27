// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { START_PAGE, START_PAGE_NAME, safeNext } from "../src/shell/lib/next";

describe("safeNext", () => {
  it("opens Home by default now that the Home app is available", () => {
    expect(START_PAGE).toBe("/home");
    expect(START_PAGE_NAME).toBe("Home");
    expect(safeNext(null)).toBe("/home");
  });
  it.each([
    null,
    undefined,
    "",
    "//evil.example",
    "/\\evil",
    "https://evil",
    "%2F%2Fevil",
    "javascript:",
    "/%2fevil",
    "/%5cevil",
    "/%0aevil",
    "/\nevil",
    "/\u0000evil",
    "/%252f%252fevil",
    "/%zz",
    "/path//evil",
    "/../\\evil",
    // Another site, written so that only a browser reads it that way.
    "///evil.example/a?b",
    "//evil.example?next=/home",
    "//evil.example#/home",
    "/\t/evil.example",
    "/\n/evil.example",
    "\t//evil.example",
    " //evil.example",
    " /home",
    "/.//evil.example",
    "/..//evil.example",
    "/%2e%2e//evil.example",
    "/%2e%2e%2f%2fevil.example",
    "/%2F/evil.example",
    "/%5C/evil.example",
    "/%09/evil.example",
    "/drive%3f//evil.example",
    "/drive%23//evil.example",
    // Another scheme, credentials, or no leading slash.
    "HTTPS://evil.example/home",
    "https:evil.example",
    "https:/evil.example",
    "javascript:alert(1)//",
    "data:text/html,x",
    "blob:https://evil.example/a",
    "//user:pass@evil.example/home",
    "//user@suite.invalid/home",
    "//:pass@suite.invalid/home",
    "//suite.invalid/..//chat",
    "https://suite.invalid/home",
    "//suite.invalid/home",
    "@evil.example",
    ".evil.example",
    "?next=/home",
    "#/home",
    // A backslash or control character is refused wherever it is written.
    "/chat/new?with=\\\\evil.example",
    "/chat/new?with=a\r\nLocation: https://evil.example",
    "/chat/new#\u007f",
  ])("rejects %j", (value) => {
    expect(safeNext(value)).toBe(START_PAGE);
  });
  it.each([
    START_PAGE,
    "/drive/my",
    "/drive/f/abc?view=list#item",
    "/search?q=hello%20world",
    "/docs/d/abc/history",
    "/chat/new?with=https://pod.example/alice/profile/card#me",
    "/chat/new?with=https%3A%2F%2Fpod.example%2Falice%2Fprofile%2Fcard%23me",
    "/safe?target=https://evil",
    "/signin?next=%2Fchat%2Fnew%3Fwith%3Dhttps%253A%252F%252Fpod.example%252Falice",
    "/search?q=100%25+%5Cn%0Atext",
    "/drive#https://pod.example/a//b",
    "/search?text=100%25&where=https://example.org/a//b#section",
  ])("keeps a local path: %s", (value) => expect(safeNext(value)).toBe(value));

  it("keeps every accepted destination on the site it is opened from", () => {
    const parts = ["/", "//", "%2f", "%5c", "\\", "\t", ".", "%2e", "..", "?", "#", "@", ":", "a"];
    for (const a of parts)
      for (const b of parts)
        for (const c of parts)
          for (const d of parts) {
            const opened = new URL(
              safeNext(`${a}${b}${c}${d}evil.example`),
              "https://suite.example/signin",
            );
            expect(opened.origin).toBe("https://suite.example");
            expect(opened.pathname.startsWith("//")).toBe(false);
          }
  });
});
