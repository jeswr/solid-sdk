// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { applyTone, emojiGroups, SKIN_TONES, searchEmoji } from "../src/apps/chat/lib/emoji";
import { isReactionEmoji } from "../src/apps/chat/lib/model";
import {
  EMOJI_SHORTCODES,
  isEmoji,
  largeEmoji,
  suggestShortcodes,
} from "../src/apps/chat/lib/text/emoji";

const all = emojiGroups().flatMap(({ emoji }) => emoji);
const found = (query: string) => searchEmoji(query).map(({ emoji }) => emoji);

it("offers only emoji that can be sent as a reaction, in every skin tone, each once", () => {
  expect(all.length).toBeGreaterThan(1500);
  const refused = all.flatMap(({ emoji, toned }) =>
    [emoji, ...(toned ? SKIN_TONES.map(({ tone }) => applyTone(emoji, tone)) : [])].filter(
      (each) => !isReactionEmoji(each) || largeEmoji(each) !== 1,
    ),
  );
  expect(refused).toEqual([]);
  expect(new Set(all.map(({ emoji }) => emoji)).size).toBe(all.length);
  expect(all.filter(({ name }) => !name.trim())).toEqual([]);
});

it("finds emoji by the words people use, the closest first", () => {
  expect(found("pizza")[0]).toBe("🍕");
  expect(found("PIZZA ")[0]).toBe("🍕");
  expect(found("thumbs up")[0]).toBe("👍");
  expect(found("uk")).toContain("🇬🇧");
  expect(found("Cote Ivoire")).toEqual(["🇨🇮"]);
  // By itself, as when it is pasted.
  expect(found("🍕")).toEqual(["🍕"]);
  expect(found("pizza thumbs")).toEqual([]);
  expect(found("")).toEqual([]);
  expect(found("?!")).toEqual([]);
});

it("suggests names being typed: those that start so, shortest first, then a later word", () => {
  expect(suggestShortcodes("smil").map(({ shortcode }) => shortcode)).toEqual([
    "smile",
    "smiley",
    "sweat_smile",
    "slightly_smiling_face",
  ]);
  const hearts = suggestShortcodes("HEART", 3).map(({ shortcode }) => shortcode);
  expect(hearts).toEqual(["heart", "heart_eyes", "blue_heart"]);
  expect(suggestShortcodes("")).toEqual([]);
  expect(suggestShortcodes("nothing-like-it")).toEqual([]);
  // One line for an emoji with two names.
  const thumbs = suggestShortcodes("t", 100).filter(({ emoji }) => emoji === "👍");
  expect(thumbs).toHaveLength(1);
});

it("has a real emoji behind every name", () => {
  expect(Object.values(EMOJI_SHORTCODES).filter((emoji) => !isEmoji(emoji))).toEqual([]);
});

it("tells emoji from digits and words", () => {
  expect(["1", "#", "*", "a", "", "👍a"].filter(isEmoji)).toEqual([]);
  expect(["1️⃣", "🇬🇧", "❤️"].every(isEmoji)).toBe(true);
  expect(["👍", "👍🏽 👍", "👍👍👍", "👍👍👍👍"].map(largeEmoji)).toEqual([1, 2, 3, 0]);
  expect(largeEmoji("👍 ".repeat(200))).toBe(0);
});
