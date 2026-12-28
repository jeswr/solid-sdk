// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
/** Deterministic map of the names people type between colons; unknown ones remain literal text. */
export const EMOJI_SHORTCODES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    `
  smile 😄
  smiley 😃
  grin 😁
  grinning 😀
  laughing 😆
  sweat_smile 😅
  joy 😂
  rofl 🤣
  slightly_smiling_face 🙂
  upside_down_face 🙃
  wink 😉
  blush 😊
  innocent 😇
  heart_eyes 😍
  star_struck 🤩
  kissing_heart 😘
  yum 😋
  stuck_out_tongue 😛
  zany_face 🤪
  hugs 🤗
  shushing_face 🤫
  thinking 🤔
  raised_eyebrow 🤨
  neutral_face 😐
  expressionless 😑
  no_mouth 😶
  smirk 😏
  unamused 😒
  roll_eyes 🙄
  grimacing 😬
  relieved 😌
  pensive 😔
  sleepy 😪
  sleeping 😴
  mask 😷
  nauseated_face 🤢
  exploding_head 🤯
  partying_face 🥳
  sunglasses 😎
  nerd_face 🤓
  confused 😕
  worried 😟
  open_mouth 😮
  astonished 😲
  flushed 😳
  pleading_face 🥺
  fearful 😨
  cry 😢
  sob 😭
  scream 😱
  disappointed 😞
  weary 😩
  tired_face 😫
  yawning_face 🥱
  triumph 😤
  angry 😠
  rage 😡
  skull 💀
  poop 💩
  clown_face 🤡
  ghost 👻
  alien 👽
  robot 🤖
  see_no_evil 🙈
  hear_no_evil 🙉
  speak_no_evil 🙊
  heart ❤️
  orange_heart 🧡
  yellow_heart 💛
  green_heart 💚
  blue_heart 💙
  purple_heart 💜
  black_heart 🖤
  white_heart 🤍
  broken_heart 💔
  two_hearts 💕
  sparkling_heart 💖
  100 💯
  boom 💥
  zzz 💤
  wave 👋
  raised_hand ✋
  vulcan_salute 🖖
  ok_hand 👌
  v ✌️
  crossed_fingers 🤞
  metal 🤘
  call_me_hand 🤙
  point_left 👈
  point_right 👉
  point_up 👆
  point_down 👇
  thumbsup 👍
  +1 👍
  thumbsdown 👎
  -1 👎
  fist ✊
  clap 👏
  raised_hands 🙌
  handshake 🤝
  pray 🙏
  writing_hand ✍️
  muscle 💪
  eyes 👀
  brain 🧠
  facepalm 🤦
  shrug 🤷
  dog 🐶
  cat 🐱
  bug 🐛
  bee 🐝
  turtle 🐢
  unicorn 🦄
  seedling 🌱
  evergreen_tree 🌲
  four_leaf_clover 🍀
  rose 🌹
  sunflower 🌻
  tulip 🌷
  apple 🍎
  banana 🍌
  strawberry 🍓
  avocado 🥑
  bread 🍞
  pizza 🍕
  hamburger 🍔
  cookie 🍪
  cake 🍰
  birthday 🎂
  coffee ☕
  tea 🍵
  beer 🍺
  beers 🍻
  wine_glass 🍷
  champagne 🍾
  sunny ☀️
  cloud ☁️
  rainbow 🌈
  snowflake ❄️
  snowman ⛄
  umbrella ☔
  zap ⚡
  fire 🔥
  star ⭐
  sparkles ✨
  moon 🌙
  earth_africa 🌍
  rocket 🚀
  airplane ✈️
  car 🚗
  bike 🚲
  train 🚆
  house 🏠
  tent ⛺
  tada 🎉
  confetti_ball 🎊
  balloon 🎈
  gift 🎁
  christmas_tree 🎄
  trophy 🏆
  medal_sports 🏅
  soccer ⚽
  basketball 🏀
  dart 🎯
  art 🎨
  musical_note 🎵
  headphones 🎧
  guitar 🎸
  camera 📷
  phone ☎️
  computer 💻
  bulb 💡
  books 📚
  book 📖
  memo 📝
  pencil2 ✏️
  paperclip 📎
  pushpin 📌
  calendar 📆
  email 📧
  package 📦
  lock 🔒
  key 🔑
  hammer 🔨
  wrench 🔧
  gear ⚙️
  link 🔗
  mag 🔍
  bell 🔔
  hourglass ⌛
  alarm_clock ⏰
  moneybag 💰
  chart_with_upwards_trend 📈
  warning ⚠️
  question ❓
  exclamation ❗
  x ❌
  white_check_mark ✅
  heavy_check_mark ✔️
  recycle ♻️
  checkered_flag 🏁
`
      .trim()
      .split("\n")
      .map((line) => line.trim().split(" ") as [string, string]),
  ),
);

export interface EmojiShortcode {
  shortcode: string;
  emoji: string;
}
/**
 * The emoji to offer for a name being typed after a colon, one line each: names that start with it,
 * shortest first, then names with a later word that does.
 */
export function suggestShortcodes(typed: string, limit = 8): EmojiShortcode[] {
  const wanted = typed.toLowerCase();
  if (!wanted) return [];
  const found = new Map<string, EmojiShortcode>();
  const all = Object.entries(EMOJI_SHORTCODES).sort(([a], [b]) => a.length - b.length);
  for (const fits of [
    (name: string) => name.startsWith(wanted),
    (name: string) => name.includes(`_${wanted}`),
  ])
    for (const [shortcode, emoji] of all)
      if (fits(shortcode) && !found.has(emoji)) found.set(emoji, { shortcode, emoji });
  return [...found.values()].slice(0, limit);
}

const TYPED_NAME = /(?:^|[\s([{"'])(:([a-z+-][a-z0-9_+-]{1,29}|\d{2,3}))$/iu;
/**
 * The name being typed after a colon that ends at `caret`, from its second letter on. A colon
 * inside a word, a time or an address starts none, and nor does an emoticon.
 */
export function emojiQuery(
  text: string,
  caret: number,
): { from: number; to: number; query: string } | undefined {
  const [, typed, query] = TYPED_NAME.exec(text.slice(0, caret)) ?? [];
  if (typed === undefined || query === undefined) return undefined;
  // In the middle of a word it is not being typed.
  if (/^[\p{L}\p{N}_:]/u.test(text.slice(caret))) return undefined;
  return { from: caret - typed.length, to: caret, query };
}

const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\p{Emoji_Presentation})+$/u;
// Digits, # and * are Emoji_Component but only form an emoji inside a keycap sequence.
const KEYCAP = /[0-9#*]\ufe0f?\u20e3/gu;
const BARE_KEYCAP_BASE = /[0-9#*]/u;
/** Whether text is emoji and nothing else. Bare digits, # and * are not. */
export function isEmoji(value: string): boolean {
  return (
    EMOJI_ONLY.test(value) &&
    PICTOGRAPH.test(value) &&
    !BARE_KEYCAP_BASE.test(value.replace(KEYCAP, ""))
  );
}
/** The most emoji in a message that shows them large. */
export const MAX_LARGE_EMOJI = 3;
/** How many emoji a text consists of, when it is one to three of them and nothing else; else 0. */
export function largeEmoji(text: string): number {
  const bare = text.replace(/\s+/g, "");
  // Longer than three of the longest emoji: not worth taking apart.
  if (bare.length > 3 * 32 || !isEmoji(bare)) return 0;
  const count = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(bare)]
    .length;
  return count <= MAX_LARGE_EMOJI ? count : 0;
}
