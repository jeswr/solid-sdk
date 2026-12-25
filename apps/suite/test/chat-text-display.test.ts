// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  AVATAR_TONES,
  avatarTone,
  initials,
  isImageAttachment,
  joinAttachments,
  MAX_PREVIEW_LENGTH,
  messageAttachments,
  messagePlainText,
  messagePreview,
  shortWhen,
  splitAttachments,
} from "../src/apps/chat/lib/text";

const ROOM = "https://alice.example/chat/rooms/garden/";
const PLAN = `${ROOM}members/abc/0a1b2c3d-Garden%20plan.pdf`;
const PHOTO = `${ROOM}members/abc/0a1b2c3d-beds.png`;
const chip = '@[Sowing dates](https://alice.example/tasks/a.ttl#it "chip:task")';

describe("messagePlainText", () => {
  it("shows a chip as its title and a file as its name", () => {
    expect(messagePlainText(`See ${chip} now`)).toBe("See Sowing dates now");
    expect(messagePlainText(chip)).not.toContain("/tasks/");
    expect(messagePlainText(PLAN, ROOM)).toBe("Garden plan.pdf");
    // Without the room, or in another one, it is a link like any other.
    expect(messagePlainText(PLAN)).toBe(PLAN);
    expect(messagePlainText("Read https://example.org/plan", ROOM)).toBe(
      "Read https://example.org/plan",
    );
  });
  it("shows a mention as its label", () => {
    expect(messagePlainText("Ask @[Bob](https://bob.example/#me)")).toBe("Ask @Bob");
  });
  it("drops formatting marks and keeps blocks on their own lines", () => {
    expect(
      messagePlainText("**bold** _soft_ `code`\n\n- one\n- *two*\n\n> quoted\n\n```\nlet a\n```"),
    ).toBe("bold soft code\none\ntwo\nquoted\nlet a");
  });
});

describe("messagePreview", () => {
  it("is one line, cut at a whole character", () => {
    expect(messagePreview("Hello\n\n*there*  you")).toBe("Hello there you");
    expect(messagePreview(PHOTO, ROOM)).toBe("beds.png");
    // A reply that quotes what it answers is told by its own words; a quote alone by itself.
    expect(messagePreview("> Lunch on Sunday?\n\nYes please")).toBe("Yes please");
    expect(messagePreview("> Lunch on Sunday?")).toBe("Lunch on Sunday?");
    const long = messagePreview("🌱".repeat(MAX_PREVIEW_LENGTH + 1));
    expect([...long]).toHaveLength(MAX_PREVIEW_LENGTH);
    expect(long.endsWith("🌱…")).toBe(true);
  });
});

describe("avatars", () => {
  it("gives an address one tone within the palette", () => {
    const tones = Array.from({ length: 200 }, (_, i) => avatarTone(`https://p${i}.example/#me`));
    expect(tones).toEqual(
      Array.from({ length: 200 }, (_, i) => avatarTone(`https://p${i}.example/#me`)),
    );
    expect(new Set(tones).size).toBe(AVATAR_TONES);
    expect(Math.max(...tones)).toBe(AVATAR_TONES - 1);
  });
  it.each([
    ["Bob Fennick", "BF"],
    ["garden club committee", "GC"],
    ["Zoë", "Z"],
    ["bob (alice.example)", "B"],
    ["(only brackets)", "("],
    ["🎉", "🎉"],
    ["", "?"],
  ])("initials of %s", (name, expected) => expect(initials(name)).toBe(expected));
});

describe("shortWhen", () => {
  const now = new Date(2026, 11, 23, 12, 0);
  it.each([
    [new Date(2026, 11, 23, 9, 5), "09:05"],
    [new Date(2026, 11, 23, 12, 1), "12:01"],
    [new Date(2026, 11, 22, 23, 59), "Yesterday"],
    [new Date(2026, 11, 18, 1, 0), "Fri"],
    [new Date(2026, 11, 16, 23, 0), "16 Dec"],
    [new Date(2025, 11, 31, 1, 0), "31 Dec 2025"],
  ])("%s", (at, expected) => expect(shortWhen(at, now, "en-GB")).toBe(expected));
});

describe("attachments in a draft", () => {
  it("splits trailing file lines from the words and joins them back unchanged", () => {
    const draft = `Two files\n${PLAN}\n${PHOTO}`;
    expect(splitAttachments(draft, ROOM)).toEqual({ text: "Two files", files: [PLAN, PHOTO] });
    expect(joinAttachments("Two files", [PLAN, PHOTO])).toBe(draft);
    expect(splitAttachments(PLAN, ROOM)).toEqual({ text: "", files: [PLAN] });
    expect(joinAttachments("", [PLAN, PHOTO])).toBe(`${PLAN}\n${PHOTO}`);
    // A file named mid-sentence, and a link elsewhere, are words.
    const words = `${PLAN} is the one\nhttps://example.org/a.pdf`;
    expect(splitAttachments(words, ROOM)).toEqual({ text: words, files: [] });
  });
  it("takes files on lines of their own out of a message, but not out of its code", () => {
    expect(messageAttachments(`Before\n${PHOTO}\nAfter`, ROOM)).toEqual({
      text: "Before\nAfter",
      files: [PHOTO],
    });
    const code = `\`\`\`\n${PHOTO}\n\`\`\``;
    expect(messageAttachments(code, ROOM)).toEqual({ text: code, files: [] });
    expect(messageAttachments(`${code}\n${PLAN}`, ROOM)).toEqual({ text: code, files: [PLAN] });
  });
  it("treats only raster types as images", () => {
    expect(isImageAttachment(PHOTO)).toBe(true);
    expect(isImageAttachment(`${ROOM}a.JPEG`)).toBe(true);
    expect(isImageAttachment(`${ROOM}a.svg`)).toBe(false);
    expect(isImageAttachment(PLAN)).toBe(false);
  });
});
