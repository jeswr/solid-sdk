// AUTHORED-BY Claude Opus 5.6
/**
 * Writes Chat's emoji list, `src/apps/chat/lib/emoji/data.ts`, from two files of Unicode's own:
 *
 *   node scripts/make-chat-emoji.mjs <emoji-test.txt> <annotations.json>
 *
 * emoji-test.txt: unicode-org/unicodetools, unicodetools/data/emoji/16.0/emoji-test.txt
 * annotations.json: unicode-org/cldr-json, cldr-json/cldr-annotations-full/annotations/en/
 *
 * Skin tones, and the woman and man of an emoji that has a neutral person, are marked rather than
 * listed, and a country's flag is only its two letters: the app works those out. What the app would
 * work out wrongly is an error here.
 */
import { readFileSync, writeFileSync } from "node:fs";

const [testFile, annotationFile] = process.argv.slice(2);
const test = readFileSync(testFile, "utf8");
const annotations = JSON.parse(readFileSync(annotationFile, "utf8")).annotations.annotations;
/** The newest emoji version offered: later ones are still boxes on many devices. */
const NEWEST = 15.1;
/** Words kept besides the name: those that most other emoji share, which are the ones people think of. */
const KEYWORDS = 2;
const EMPTY = new Set(
  `face person people body human bae bff bestie ily xoxo hand finger fingers eye eyes geometric waving
  animal bird smile smiling open building character function word party fantasy tool weapon sport game
  nature celebration weather place phone stop light down up mouth object`.split(/\s+/),
);
/** The words people look for the most used ones by, which the annotations lack or bury. */
const WORDS = {
  "👍": "yes good like ok",
  "👎": "no bad dislike",
  "❤️": "love like",
  "😂": "lol laugh haha",
  "🤣": "lol laugh haha rofl",
  "😀": "happy smile",
  "😄": "happy smile laugh",
  "😆": "laugh haha",
  "😅": "phew nervous laugh",
  "😊": "happy blush",
  "🙂": "happy smile",
  "😮": "wow surprised",
  "😢": "sad tear",
  "😭": "sad sob",
  "🙏": "thanks please pray sorry",
  "🎉": "congratulations celebrate hooray",
  "👏": "well done applause bravo",
  "🙌": "hooray celebrate",
  "👋": "hello hi bye",
  "👀": "look watching",
  "🔥": "hot lit great",
  "💯": "perfect agree",
  "✅": "done yes tick",
  "❌": "no wrong",
  "🤔": "hmm wonder",
  "🤷": "dunno whatever",
  "🤦": "oops disbelief",
  "💪": "strong muscle",
  "👌": "okay perfect",
  "🥳": "birthday celebrate",
  "🎂": "birthday",
  "😡": "angry mad",
  "😎": "cool",
  "🤗": "hug",
  "😴": "tired asleep",
  "🤯": "mind blown",
  "🚀": "launch fast",
};

const shared = new Map();
for (const { default: words = [] } of Object.values(annotations))
  for (const word of words) shared.set(word, (shared.get(word) ?? 0) + 1);
const TONE = /[\u{1f3fb}-\u{1f3ff}]/u;
const LABELS = {
  "Smileys & Emotion": "Smileys",
  "People & Body": "People",
  "Animals & Nature": "Nature",
  "Food & Drink": "Food",
  "Travel & Places": "Travel",
  Activities: "Activities",
  Objects: "Objects",
  Symbols: "Symbols",
  Flags: "Flags",
};
const { applyTone, genders } = await import("../src/apps/chat/lib/emoji/variants.ts");

const all = new Map();
let group = "";
for (const line of test.split("\n")) {
  const heading = /^# group: (.+)/.exec(line);
  if (heading) group = heading[1];
  const entry = /^([0-9A-F ]+?)\s*; fully-qualified\s*# \S+ E([\d.]+) (.+)$/.exec(line);
  if (!entry) continue;
  const emoji = String.fromCodePoint(
    ...entry[1].split(" ").map((code) => Number.parseInt(code, 16)),
  );
  all.set(emoji, { group, version: Number(entry[2]), name: entry[3] });
}
const groups = new Map(Object.values(LABELS).map((label) => [label, []]));
const countries = [];
const covered = new Set();
for (const [emoji, { group, version, name }] of all) {
  if (version > NEWEST || TONE.test(emoji) || covered.has(emoji) || name.endsWith("facing right"))
    continue;
  // Every make-up of a family, which phones no longer offer: the plain family stands for them.
  if (/^family: .*\b(?:man|woman)\b/.test(name)) continue;
  if (/^\p{Regional_Indicator}{2}$/u.test(emoji)) {
    countries.push([...emoji].map((c) => String.fromCharCode(c.codePointAt(0) - 0x1f1a5)).join(""));
    continue;
  }
  let marks = "";
  if (all.has(applyTone(emoji, 1)) && applyTone(emoji, 1) !== emoji) {
    for (const tone of [1, 2, 3, 4, 5])
      if (!all.has(applyTone(emoji, tone))) throw new Error(`No tone ${tone} for ${name}`);
    marks += "*";
  }
  const pair = genders(emoji, name);
  if (pair.every((variant) => all.has(variant.emoji))) {
    marks += "=";
    for (const variant of pair) {
      covered.add(variant.emoji);
      if (all.get(variant.emoji).name !== variant.name)
        console.warn(variant.name, "is", all.get(variant.emoji).name);
      if (marks.includes("*") && !all.has(applyTone(variant.emoji, 3)))
        throw new Error(`No tones for ${variant.name}`);
    }
  }
  const known = annotations[emoji] ?? annotations[emoji.replaceAll("\ufe0f", "")];
  const words = new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const extra =
    WORDS[emoji]?.split(" ") ??
    (known?.default ?? [])
      .filter(
        (word) =>
          /^(?:[a-z]{3,}|[+-]1)$/.test(word) &&
          !EMPTY.has(word) &&
          shared.get(word) > 1 &&
          ![...words].some((has) => has.startsWith(word) || word.startsWith(has)),
      )
      .sort((a, b) => shared.get(b) - shared.get(a))
      .slice(0, KEYWORDS);
  if (/[;|\n`$\\]/.test(name)) throw new Error(`Can't write ${name}`);
  groups
    .get(LABELS[group])
    .push(`${emoji}${marks} ${name}${extra.length ? `|${extra.join(" ")}` : ""}`);
}
// The women and men found after their neutral person are left out here, whatever the order.
const listed = [...groups].map(([label, entries]) => [
  label,
  entries.filter((entry) => !covered.has(entry.slice(0, entry.indexOf(" ")).replace(/[*=]+$/, ""))),
]);
writeFileSync(
  new URL("../src/apps/chat/lib/emoji/data.ts", import.meta.url),
  `// AUTHORED-BY Claude Opus 5.6
// Written by scripts/make-chat-emoji.mjs: change that and run it again, not this file.
// Data: Unicode emoji-test.txt 16.0 (emoji up to version ${NEWEST}) and CLDR 49 English annotations.
// Copyright © 1991-2024 Unicode, Inc. Unicode License v3 (SPDX: Unicode-3.0),
// https://www.unicode.org/license.txt

/** One emoji a line: it, "*" if it takes a skin tone, "=" if it has a woman and a man, its name, more words. */
export const EMOJI_GROUPS: readonly (readonly [label: string, entries: string])[] = [
${listed.map(([label, entries]) => `  [\n    ${JSON.stringify(label)},\n    \`${entries.join("\n")}\`,\n  ],`).join("\n")}
];
/** The countries and regions with a flag. */
export const FLAG_REGIONS =
  "${countries.join(" ")}";
`,
);
