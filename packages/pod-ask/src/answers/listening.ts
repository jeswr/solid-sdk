// AUTHORED-BY Claude Opus 5.6
/** The music that was played: what, by whom, how often and when. */
import { clockText, type Moment, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { Period } from "../period.js";
import { amountOf, capital, clean, listed, quote, result, timesText, titleOf } from "../phrases.js";
import { type Answerer, asks, during, having, inPeriod } from "./common.js";

interface Heard {
  readonly entry: Entry;
  readonly at: Moment;
}
const by = ({ item }: Entry) => clean(fact(item, "by")?.value ?? "", 80);
const song = (entry: Entry) =>
  `${quote(titleOf(entry.item), 80)}${by(entry) ? ` by ${by(entry)}` : ""}`;

/** Every time that a song was played, newest first. */
function heard(corpus: Corpus, period?: Period): Heard[] {
  return corpus.entries
    .flatMap((entry) =>
      (entry.item.plays ?? []).flatMap((play) => {
        const at = corpus.calendar.read(play);
        return at && (!period || inPeriod(at, period)) ? [{ entry, at }] : [];
      }),
    )
    .sort((a, b) => b.at.at - a.at.at);
}
/** The most played first, by song or by artist. */
function ranked(plays: readonly Heard[], key: (entry: Entry) => string) {
  const found = new Map<string, { count: number; entries: Set<Entry> }>();
  for (const { entry } of plays) {
    const name = key(entry);
    if (!name) continue;
    const known = found.get(name) ?? { count: 0, entries: new Set<Entry>() };
    known.count++;
    known.entries.add(entry);
    found.set(name, known);
  }
  return [...found]
    .map(([name, { count, entries }]) => ({ name, count, entries: [...entries] }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
const when = ({ day, time }: Moment, today: string) =>
  `${onDay(day, today)}${time ? ` at ${clockText(time)}` : ""}`;

const RECENT =
  /^what (?:music |songs? )?(?:have i been|was i|am i|did i|have i) (?:listening to|playing|listen to|listened to|play|played|hear|heard)(?: (?:recently|lately))?$|^what (?:music|songs?) (?:have i|did i) (?:listen(?:ed)? to|play(?:ed)?)(?: (?:recently|lately))?$|^(?:my )?(?:listening|play) history$/u;
const LAST =
  /^what (?:is|was) the (?:last|latest|most recent) (?:song|track|music|thing) (?:that )?i (?:have )?(?:played|listened to|heard)$|^what (?:song )?did i last (?:listen to|play)$|^what did i (?:listen to|play) last$/u;
const MOST =
  /^(?:what|who|which) (?:is|are) my (?:favourite|favorite|most played|most listened to|top) (?:\d+ )?(song|track|artist|band|singer|musician)s?$|^(?:who|which (?:artist|band|singer)) (?:do|did|have) i (?:listen(?:ed)? to|play(?:ed)?) (?:the )?most(?: often)?$|^(?:what|which) (song|track|music) (?:do|did|have) i (?:listen(?:ed)? to|play(?:ed)?) (?:the )?most(?: often)?$|^what (?:have i been|am i|was i) (?:listening to|playing) (?:the )?most(?: often)?$|^what (?:do|did|have) i (?:listen(?:ed)? to|play(?:ed)?) (?:the )?most(?: often)?$/u;
const COUNT = /^how many (?:songs|tracks) (?:did|have) i (?:listen(?:ed)? to|play(?:ed)?|heard)$/u;
const WHEN =
  /^when did i last (?:play|listen to|hear) (.+)$|^when was the last time i (?:played|listened to|heard) (.+)$|^how (?:often|many times) (?:do|did|have) i (?:play(?:ed)?|listen(?:ed)? to) (.+)$/u;

/** "Who sings Blue Hour?", "What is on my Ghent playlist?" */
export const songs: Answerer = (context) => {
  const { corpus, reading } = context;
  const text = reading.full
    .trim()
    .replace(/[\s?.!,]+$/u, "")
    .slice(0, 200);
  const match =
    /^who (?:sings|sang|plays|played|performs|wrote|made|is) (?:the (?:song|track) )?(.+?)(?: by)?$/u.exec(
      text,
    ) ??
    /^(?:what|which)(?: songs| tracks| music)? (?:is|are) (?:on|in) (?:my |the )?(.+?) ?playlist$/u.exec(
      text,
    );
  if (!match) return undefined;
  // "Who is Carol?" is about her, and not about a song of that name.
  if (/^who is /u.test(text) && !/ by$/u.test(text) && reading.mentions.length) return undefined;
  const isPlaylist = text.endsWith("playlist");
  const terms = corpus.stemsOf(match[1] ?? "");
  const found = corpus.entries.filter(
    (entry) =>
      fact(entry.item, "type")?.value === (isPlaylist ? "playlist" : "song") &&
      terms.length > 0 &&
      terms.every((term) => entry.title.has(term)) &&
      (isPlaylist || entry.title.size === terms.length),
  );
  const [first] = found;
  if (!first || (found.length > 1 && isPlaylist) || (!isPlaylist && !by(first))) return undefined;
  context.claims.all();
  if (!isPlaylist) return result("fact", `${listed(found.map(song))}.`, found, "Who a song is by");
  const names = (first.item.text ?? "").split("\n").filter(Boolean);
  return result(
    names.length ? "list" : "not-found",
    names.length
      ? `The playlist ${quote(titleOf(first.item), 80)} has ${amountOf(names.length, "song")}: ${listed(
          names.map((name) => quote(name, 80)),
          10,
        )}.`
      : `The playlist ${quote(titleOf(first.item), 80)} has no songs in your pod.`,
    [first],
    "The songs of a playlist",
  );
};

/** "What have I been listening to?" */
export const listening: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  if (!corpus.entries.some(({ item }) => item.plays?.length)) return undefined;
  const { today } = corpus.calendar;
  const none = (understood: string) =>
    result(
      "not-found",
      `Your listening history has nothing${period ? ` ${period.label}` : ""}.`,
      [],
      understood,
    );

  if (asks(context, LAST)) {
    const [last] = heard(corpus, period);
    const understood = `The last song you played${during(period)}`;
    return last
      ? result(
          "fact",
          `The last song you played was ${song(last.entry)}, ${when(last.at, today)}.`,
          [last.entry],
          understood,
        )
      : none(understood);
  }
  if (asks(context, COUNT)) {
    const plays = heard(corpus, period);
    const understood = `Songs you played${during(period)}`;
    if (!plays.length) return none(understood);
    const different = ranked(plays, ({ item }) => item.url).length;
    return result(
      "total",
      `${capital(period?.label ?? "in all")}, you played ${amountOf(plays.length, "song")}${different < plays.length ? `, ${different} of them different` : ""}.`,
      ranked(plays, ({ item }) => item.url).flatMap(({ entries }) => entries),
      understood,
    );
  }
  const most = asks(context, MOST);
  if (most) {
    const songs = /^(?:song|track|music)$/u.test(most[1] ?? most[2] ?? "");
    const plays = heard(corpus, period);
    const understood = `Your most played ${songs ? "songs" : "artists"}${during(period)}`;
    const top = ranked(plays, songs ? ({ item }) => item.url : by);
    const [first] = top;
    if (!first) return none(understood);
    const name = ({ name, entries }: (typeof top)[number]) =>
      songs ? song(entries[0] as Entry) : name;
    const same = top.filter(({ count }) => count === first.count);
    const times = first.count === 1 ? "once" : timesText(first.count);
    const next = top.slice(same.length, same.length + 3);
    return result(
      "fact",
      same.length > 1
        ? `${same.length} ${songs ? "songs" : "artists"} share the first place${period ? ` ${period.label}` : ""}, each played ${times}: ${listed(same.map(name), 5)}.`
        : `You played ${name(first)} most${period ? ` ${period.label}` : ""}: ${times}.${next.length ? ` After that: ${listed(next.map((one) => `${name(one)} (${one.count})`))}.` : ""}`,
      [...same, ...next].flatMap(({ entries }) => entries),
      understood,
    );
  }
  if (asks(context, RECENT)) {
    const plays = heard(corpus, period);
    const understood = `What you listened to${during(period)}`;
    if (!plays.length) return none(understood);
    // Without a period, the last few days say what somebody listens to now.
    const shown = [...new Set(plays.map(({ entry }) => entry))];
    const artists = ranked(period ? plays : plays.slice(0, 50), by).slice(0, 3);
    return result(
      "list",
      `${period ? `${capital(period.label)}, you played` : "Most recently you played"} ${listed(shown.map(song), 6)}.${artists.length && shown.length > 1 ? ` You listened to ${artists[0]?.name} most.` : ""}`,
      shown,
      understood,
    );
  }
  // Only when what is named is a song or an artist: "play" is also what is done with a ball.
  const named = WHEN.exec(
    reading.text
      .trim()
      .replace(/[\s?.!,]+$/u, "")
      .slice(0, 200),
  );
  const terms = named ? corpus.stemsOf(named[1] ?? named[2] ?? named[3] ?? "") : [];
  if (!terms.length) return undefined;
  const songs = new Set(
    having(corpus, terms, ["media"])
      .filter(({ entry }) => entry.item.plays)
      // "Tennis" is not the song "Tennis Court".
      .filter(
        ({ entry }) =>
          entry.title.size <= terms.length ||
          corpus.stemsOf(by(entry) ?? "").every((term) => terms.includes(term)),
      )
      .map(({ entry }) => entry),
  );
  if (!songs.size || !asks(context, WHEN)) return undefined;
  const plays = heard(corpus, period).filter(({ entry }) => songs.has(entry));
  const what = quote(named?.[1] ?? named?.[2] ?? named?.[3] ?? "", 80);
  const understood = `When you played ${what}${during(period)}`;
  const [last] = plays;
  if (!last)
    return result(
      "not-found",
      `Your listening history doesn't have ${what}${period ? ` ${period.label}` : ""}.`,
      [...songs],
      understood,
    );
  return result(
    "fact",
    named?.[3]
      ? `You played ${what} ${timesText(plays.length)}${period ? ` ${period.label}` : ""}, the last time ${when(last.at, today)}.`
      : `You last played ${song(last.entry)} ${when(last.at, today)}.`,
    [...new Set(plays.map(({ entry }) => entry))],
    understood,
  );
};
