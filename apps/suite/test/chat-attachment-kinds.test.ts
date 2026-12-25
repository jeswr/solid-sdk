// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  attachmentKind,
  attachmentTitle,
  clock,
  messageLinks,
  messagePreview,
  spokenLength,
} from "../src/apps/chat/lib/text";

const ROOM = "https://alice.example/chat/rooms/a/";
const file = (name: string) => `${ROOM}members/x/0a1b2c3d-${encodeURIComponent(name)}`;

it("tells a voice message, a sound, a video, a picture and a file apart by name", () => {
  const kinds = {
    "Voice message 2026-12-24 20.15.webm": "voice",
    "Voice message 2026-12-24 20.15.m4a": "voice",
    "Voice message to mum.webm": "video",
    "song.MP3": "audio",
    "note.oga": "audio",
    "clip.mov": "video",
    "beds.png": "picture",
    "logo.svg": "file",
    "plan.pdf": "file",
  };
  for (const [name, kind] of Object.entries(kinds)) expect(attachmentKind(file(name))).toBe(kind);
});

it("calls a voice message that in the list of conversations, not by its file name", () => {
  const voice = file("Voice message 2026-12-24 20.15.webm");
  expect(attachmentTitle(voice)).toBe("Voice message");
  expect(messagePreview(voice, ROOM)).toBe("Voice message");
  expect(messagePreview(file("plan.pdf"), ROOM)).toBe("plan.pdf");
});

it("lists the web links of a message once each, without its files", () => {
  const text = `See https://example.org/a and *https://example.org/a*\n\n- https://example.org/b\n\n${file("a.png")}\n\n\`\`\`\nhttps://example.org/code\n\`\`\``;
  expect(messageLinks(text, ROOM)).toEqual(["https://example.org/a", "https://example.org/b"]);
});

it("writes a length as a clock, and says it in words", () => {
  expect([0, 5.9, 65, 3723].map(clock)).toEqual(["0:00", "0:05", "1:05", "1:02:03"]);
  expect([0, 1, 65, 7200].map(spokenLength)).toEqual([
    "0 seconds",
    "1 second",
    "1 minute 5 seconds",
    "2 hours",
  ]);
});
