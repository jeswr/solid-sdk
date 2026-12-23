// AUTHORED-BY Claude Opus 5.6
/** Words of a question and of an item, folded so that different forms of one word meet. */

const segmenter = new Intl.Segmenter("en-GB", { granularity: "word" });

/** Lower case, one apostrophe style, no accents, and no invisible control characters. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019\u02bc\u00b4`]/gu, "'")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "")
    .toLowerCase();
}

const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/\bwhat'?s\b/gu, "what is"],
  [/\bwhen'?s\b/gu, "when is"],
  [/\bwhere'?s\b/gu, "where is"],
  [/\bwho'?s\b/gu, "who is"],
  [/\bhow's\b/gu, "how is"],
  [/\bthere's\b/gu, "there is"],
  [/\bi'm\b/gu, "i am"],
  [/\bi've\b/gu, "i have"],
  [/\bi'll\b/gu, "i will"],
  [/\bwe're\b/gu, "we are"],
  [/\bwe've\b/gu, "we have"],
  [/\bhaven't\b/gu, "have not"],
  [/\bhasn't\b/gu, "has not"],
  [/\bwen\b/gu, "when"],
  [/\bfood shop(?:s|ping)?\b/gu, "groceries"],
  [/\bdon't\b/gu, "do not"],
  [/\be-mail(s?)\b/gu, "email$1"],
  // One act under several names: a website, shop or map that opens to the public.
  [/\b(?:go|goes|going|went|gone) live\b/gu, "launch"],
  [/\bto-?dos?\b/gu, "todo"],
  [/\bget togethers?\b/gu, "meeting"],
  [/\bdate of birth\b/gu, "birthday"],
  [/\bpost ?code\b/gu, "postcode"],
  [/\bspread ?sheets?\b/gu, "spreadsheet"],
];

export function normalise(text: string): string {
  let result = fold(text);
  for (const [pattern, replacement] of PHRASES) result = result.replace(pattern, replacement);
  return result.replace(/\s+/gu, " ").trim();
}

export function words(text: string): string[] {
  const found: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(text))
    if (isWordLike) found.push(segment.replace(/'s$|'$/u, "").replace(/'/gu, ""));
  return found.filter(Boolean);
}

const IRREGULAR: Record<string, string> = {
  fly: "flight",
  flew: "flight",
  flying: "flight",
  flights: "flight",
  plane: "flight",
  hotel: "stay",
  accommodation: "stay",
  lodging: "stay",
  apartment: "stay",
  flat: "stay",
  airbnb: "stay",
  hostel: "stay",
  staying: "stay",
  stayed: "stay",
  telephone: "phone",
  mobile: "phone",
  cell: "phone",
  born: "birthday",
  bday: "birthday",
  supermarket: "grocery",
  bought: "buy",
  paid: "pay",
  spent: "spend",
  spending: "spend",
  written: "write",
  wrote: "write",
  met: "meet",
  meeting: "meet",
  meetings: "meet",
  took: "take",
  taken: "take",
  made: "make",
  sent: "send",
  found: "find",
  chose: "choose",
  chosen: "choose",
  children: "child",
  people: "person",
  colour: "color",
  colours: "color",
  movie: "cinema",
  movies: "cinema",
  film: "cinema",
  films: "cinema",
  vacation: "holiday",
  holidays: "holiday",
  xmas: "christmas",
  cafes: "cafe",
};

const cache = new Map<string, string>();
/** A light English stemmer: plurals, -ing, -ed and a final e. It never invents a word. */
export function stem(word: string): string {
  const known = cache.get(word);
  if (known) return known;
  let result = IRREGULAR[word] ?? word;
  if (/^[a-z]+$/u.test(result) && result.length > 3) {
    if (/ies$/u.test(result) && result.length > 4) result = `${result.slice(0, -3)}y`;
    else if (/(?:s|x|z|ch|sh)es$/u.test(result)) result = result.slice(0, -2);
    else if (/[^aiosu]s$/u.test(result) || /[^s]os$/u.test(result)) result = result.slice(0, -1);
    const cut = /^(.*[aeiouy].*?)(?:ing|ed)$/u.exec(result)?.[1];
    if (cut && cut.length > 2) {
      result = /([b-df-hj-km-np-rtv-z])\1$/u.test(cut) ? cut.slice(0, -1) : cut;
      if (/i$/u.test(result)) result = `${result.slice(0, -1)}y`;
    }
    result = IRREGULAR[result] ?? result;
    if (/[^aeiou]e$/u.test(result) && result.length > 3) result = result.slice(0, -1);
  }
  if (cache.size > 20_000) cache.clear();
  cache.set(word, result);
  return result;
}

export function stems(text: string): string[] {
  return words(normalise(text)).map(stem);
}

/** Words to leave out of a subject, in the form that a reading has them in. */
export const stemmed = (list: string): ReadonlySet<string> => new Set(list.split(" ").map(stem));

/** Words that carry no subject. They are dropped from a question before anything is looked up. */
const STOP = new Set(
  `a about all also am an and any anybody anyone anything are around as at be been being but by can
  could did do does doing done each else ever every everybody everyone everything for from get gets
  getting go goes going gone got had has have having he her here hers him his how i if in into is it
  its just know last latest left let like list long look made make many me mine more most much must
  my myself need needs new next no not now of off ok on one ones only or other our ours out over
  please put really recent recently right say said says saying see seeing seen shall she should show
  so some somebody someone something soon still tell than thank thanks that the their them then there
  these they thing things this those through to told too up us use very want wants was we went were
  what when where which while who whom whose why will with would yes yet you your remind find give
  hi hello hey come coming comes came happen happens happening happened plan plans planned planning
  write wrote written wrote mention mentioned ask asked talk talked talking bring currently ago
  pod exactly actually again before after since until till during today tomorrow yesterday tonight`
    .split(/\s+/u)
    .filter(Boolean),
);
export const isStop = (word: string): boolean => STOP.has(word) || /^[a-z]$/u.test(word);
