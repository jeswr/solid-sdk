// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { messageLine } from "../src/apps/chat/lib/text";

const ROOM = "https://alice.example/chat/rooms/a/";
const file = (name: string) => `${ROOM}12345678-${encodeURIComponent(name)}`;
const VOICE = "Voice message 2026-12-24 09.30.webm";

it.each([
  ["Hello *there*", { kind: "text", text: "Hello there", words: true }],
  [file("beach.jpg"), { kind: "photo", text: "Photo", words: false }],
  [`${file("a.jpg")}\n${file("b.png")}`, { kind: "photo", text: "2 photos", words: false }],
  [`Look at this\n\n${file("a.jpg")}`, { kind: "photo", text: "Look at this", words: true }],
  [file(VOICE), { kind: "voice", text: "Voice message", words: false }],
  [file("minutes.pdf"), { kind: "file", text: "minutes.pdf", words: false }],
  [
    `${file("minutes.pdf")}\n${file("a.jpg")}`,
    { kind: "file", text: "minutes.pdf and 1 more", words: false },
  ],
])("says in one line what a message is: %s", (source, line) => {
  expect(messageLine(source, ROOM)).toEqual(line);
});

it("shows a reply by the person's own words, and a bare quote by the quote", () => {
  expect(messageLine("> Lunch?\n> At one\n\nYes please", ROOM).text).toBe("Yes please");
  expect(messageLine("> Lunch?", ROOM).text).toBe("Lunch?");
});
