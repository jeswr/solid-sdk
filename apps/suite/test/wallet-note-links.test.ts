// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { noteLinks } from "@/apps/wallet/lib/note-links";

it.each([
  ["Help +44 (0)20 7946 0001.", "+44 (0)20 7946 0001", "tel:+442079460001"],
  ["Call (415) 555-0100", "(415) 555-0100", "tel:4155550100"],
  ["Hotline 08001234567", "08001234567", "tel:08001234567"],
  ["+1-415-555-0100", "+1-415-555-0100", "tel:+14155550100"],
  ["Ask sales+after@example.org.", "sales+after@example.org", "mailto:sales+after@example.org"],
  [
    "Visit (https://example.org/claim?x=7&b=9#how).",
    "https://example.org/claim?x=7&b=9#how",
    "https://example.org/claim?x=7&b=9#how",
  ],
  ["See www.example.org/uk!", "www.example.org/uk", "https://www.example.org/uk"],
  [
    "Info https://example.org/page(a)",
    "https://example.org/page(a)",
    "https://example.org/page(a)",
  ],
])("keeps the exact words and links one contact in %s", (note, text, href) => {
  const pieces = noteLinks(note as string);
  expect(pieces.map((p) => p.text).join("")).toBe(note);
  expect(pieces.filter((p) => p.href)).toMatchObject([{ text, href }]);
});
it("keeps repeated addresses and line breaks", () => {
  const note = "one@a.test\ntwo@a.test\none@a.test";
  expect(
    noteLinks(note)
      .filter((p) => p.href)
      .map((p) => p.href),
  ).toEqual(["mailto:one@a.test", "mailto:two@a.test", "mailto:one@a.test"]);
  expect(
    noteLinks(note)
      .map((p) => p.text)
      .join(""),
  ).toBe(note);
  expect(noteLinks("")).toEqual([]);
});
it.each([
  "https://user:secret@example.org/path",
  "http://[abc",
  "http://a\\b.com",
  "data:text/html,test",
  "javascript:alert(1)",
  "https://a.test/\u202ebad",
  "https://a.test/%0aevil",
  "sms:12345678",
  "2028-05-22",
  "22-05-2028",
  "Claim: 1234567890",
  "Booking reference 1234567890",
  "abc123456789",
  "12345678901234567",
  "001234",
  "123.234.123.233",
  "me@host",
  "me@host.example?subject=no",
  "a..b@example.com",
  "x@a-.org",
])("keeps a date, reference or unsafe destination as plain text (%s)", (note) => {
  expect(noteLinks(note).some((p) => p.href)).toBe(false);
  expect(
    noteLinks(note)
      .map((p) => p.text)
      .join(""),
  ).toBe(note);
});
