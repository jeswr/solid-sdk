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
  // "What time's my flight?" and "what times my flight" on a phone.
  [/\bwhat (time|day|date)(?:'s|s(?= (?:my|the|our|is)\b))(?! is\b)/gu, "what $1 is"],
  [/\b(what|who|where|when|how)'?ve\b/gu, "$1 have"],
  [/\b(what|who|where|when|how)'d\b/gu, "$1 did"],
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
  [/\b(i|we|you|he|she|they)'d\b(?! better)/gu, "$1 would"],
  // "Not" is a word of its own, so that no answer can pass over it.
  [/\bwon'?t\b(?! be able)/gu, "will not"],
  [/\b(?:can't|cannot|cant)\b/gu, "can not"],
  [
    /\b(is|are|was|were|do|does|did|have|has|had|would|could|should|must|need)n(?:'t|t)\b/gu,
    "$1 not",
  ],
  [/\b([a-z]+-)ups\b/gu, "$1up"],
  [/\bstandups?\b/gu, "stand-up"],
  // "Up to" is only the end of a time when a day follows it alone.
  [/\b((?:am|are|is|was|were|have|has|been) (?:i|we|you|\p{L}+)(?: been)?) up to\b/gu, "$1 doing"],
  [/\bwhats\b/gu, "what is"],
  [/\bwhos\b/gu, "who is"],
  [/\bwen\b/gu, "when"],
  [/(?<![\p{L}\p{N}])'?til\b/gu, "until"],
  [/\blately\b/gu, "recently"],
  [/\b(?:ticked|checked|crossed) off\b/gu, "completed"],
  [/\b(?<=(?:school|nursery|the|doing) )pick up\b/gu, "pick-up"],
  [/\bpickup(s?)\b/gu, "pick-up$1"],
  [
    /\b(membership|account|policy|card|passport|phone|reference|licen[cs]e|booking|flight|order) no\b\.?(?=\W*$)/gu,
    "$1 number",
  ],
  // How people type these on a phone.
  [/\btme\b/gu, "time"],
  [/\b(?:tmrw|tmr|tmw|tmoro|2moro|2morrow)\b/gu, "tomorrow"],
  [/\b(?:tonite|2nite|2night)\b/gu, "tonight"],
  [/\b(?:yday|yest)\b/gu, "yesterday"],
  [/\bwknd\b/gu, "weekend"],
  [/\bmtg(s?)\b/gu, "meeting$1"],
  [/\bappt(s?)\b/gu, "appointment$1"],
  [/\bfood shop(?:s|ping)?\b/gu, "groceries"],
  [/\be-mail(s?)\b/gu, "email$1"],
  // One act under several names: a website, shop or map that opens to the public.
  [/\b(?:go|goes|going|went|gone) live\b/gu, "launch"],
  [/^((?:is|are|was|were) .+?) live(?=(?: yet| already| now)?\W*$)/gu, "$1 launch"],
  [/\bto-?dos?\b/gu, "todo"],
  [/\b(\d{1,2}(?::\d{2})?) (?:o'?clock )?in the morning\b/gu, "$1am"],
  [/\b(\d{1,2}(?::\d{2})?) (?:o'?clock )?(?:in the (?:afternoon|evening)|at night)\b/gu, "$1pm"],
  [/\bhow much (?:money )?went (?:to|on)\b/gu, "how much did i spend at"],
  [/\bdid (i|we) get up to\b/gu, "did $1 do"],
  [/\badds? up(?: to)?\b/gu, "total"],
  [/\b(since|from) the (?:very )?(?:start|beginning) of\b/gu, "$1"],
  [/\bwhose (?:house|place|home) (?:is|was) (it|that|the .+?)(?: at)?(?=\W*$)/gu, "where is $1"],
  [/\bso far\b(?= (?:this|today|in|for|on|at)\b|\W*$)/gu, " "],
  [
    /\bhow much (?:money )?(did|have) (i|we) (?:get|got|gotten) back from\b/gu,
    "how much $1 $2 receive from",
  ],
  [/\bin date\b(?=\W*$)/gu, "still valid"],
  [/\b(booking|order|flight|ferry|customer|payment) ref\b/gu, "$1 reference"],
  [/\bam i allergic to (?:anything|something)\b/gu, "do i have any allergies"],
  [/^(what is .{2,40}?) (?:meant|supposed) to be(?=\W*$)/gu, "$1"],
  // "Refunded by Peak" says who did it, and "by Friday" says until when.
  [
    /\brefunded by (?=(?:the )?(?!(?:the|end|mon|tues|wednes|thurs|fri|satur|sun|today|tomorrow|next|this|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d)\p{L})/gu,
    "refunded from ",
  ],
  [/\bmusic by\b/gu, "songs by"],
  [/\bon the (morning|afternoon|evening) of (.+?)(?=\W*$)/gu, "on $2 in the $1"],
  [/\bwi-?fi (?:details?|code|login|info(?:rmation)?|key)\b/gu, "wifi password"],
  [/\bnotice period\b/gu, "notice"],
  [/\bjobs(?= .*\bpriority\b)/gu, "tasks"],
  [
    /\bwhere (?:are|am) (?:we|i) (?:eating|having dinner) (?=tonight|this evening)/gu,
    "where is dinner ",
  ],
  [/\bhow (?:well|badly|long) did i sleep\b/gu, "how did i sleep"],
  [/^what (?:is )?in my wallet (?=expires?\b)/gu, "what "],
  [
    /^is (my .+?insurance) (?:still )?valid (?:while|when|for when) (?:i am|we are) in (\w+)(?=\W*$)/gu,
    "does $1 cover the $2 trip",
  ],
  [/\bget togethers?\b/gu, "meeting"],
  [/\bdate of birth\b/gu, "birthday"],
  [/\bpost ?code\b/gu, "postcode"],
  [/\bspread ?sheets?\b/gu, "spreadsheet"],
];

export function normalise(text: string): string {
  let result = fold(text);
  for (const [pattern, replacement] of PHRASES) result = result.replace(pattern, replacement);
  return result
    .replace(/\s+/gu, " ")
    .replace(/^[\s,.]*(?:(?:please|hi|hello|hey|ok|okay|so|and|also|well)\b[\s,]*)+/u, "")
    .replace(
      /\b(?:do you know|(?:can|could|would) you (?:please )?tell me) (?=when|what|where|who|how|which)/u,
      "",
    )
    .replace(
      /\b(?:do you know|(?:can|could|would) you (?:please )?(?:tell me|check|see)|tell me|let me know|check|see|i wonder|wondering) (?:if|whether) (?:(?=(?:i|we) have\b)|)/u,
      (_all, at: number, whole: string) =>
        /^(?:i|we) have\b/u.test(whole.slice(at).replace(/^.*?\b(?:if|whether) /u, ""))
          ? "do "
          : "",
    )
    .trim();
}

export interface Token {
  readonly word: string;
  readonly start: number;
  readonly end: number;
  /** The second half of a word such as "check-in", which means more than "in". */
  readonly joined?: boolean;
}
export function tokensOf(text: string): Token[] {
  const found: Token[] = [];
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    if (!isWordLike) continue;
    const word = segment.replace(/'s$|'$/u, "").replace(/'/gu, "");
    const joined = text[index - 1] === "-" && index > 1;
    if (word)
      found.push({
        word,
        start: index,
        end: index + segment.length,
        ...(joined ? { joined } : {}),
      });
  }
  return found;
}
export const words = (text: string): string[] => tokensOf(text).map(({ word }) => word);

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
  gift: "present",
  electricity: "energy",
  electric: "energy",
  license: "licence",
  petrol: "fuel",
  diesel: "fuel",
  rail: "train",
  railway: "train",
  practise: "practice",
  practis: "practice",
  married: "wed",
  marry: "wed",
  podiatrist: "podiatry",
  physiotherapist: "physio",
  physiotherapy: "physio",
  teacher: "teach",
  fix: "repair",
  mend: "repair",
  foggy: "fog",
  snowy: "snow",
  rainy: "rain",
  sunny: "sun",
  rehearse: "rehearsal",
  rehearsing: "rehearsal",
  rehearsed: "rehearsal",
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
    if (/(?:[^aeiou]|gu)e$/u.test(result) && result.length > 3) result = result.slice(0, -1);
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
  so some somebody someone something soon still stuff tell than thank thanks that the their them then there
  these they thing things this those through to told too up us use very want wants was we went were
  what when where which while who whom whose why will with would yes yet you your remind find give
  hi hello hey come coming comes came happen happens happening happened plan plans planned planning
  write wrote written wrote mention mentioned ask asked talk talked talking bring currently ago
  pod exactly actually again before after since until till during today tomorrow yesterday tonight
  often previous never nor neither none nothing except besides excluding without unless than`
    .split(/\s+/u)
    .filter(Boolean),
);
export const isStop = (word: string): boolean => STOP.has(word) || /^[a-z]$/u.test(word);

/**
 * Words that say too little to look anything up by, but still change what is asked. They are stop words, but an answer that
 * did not take one into account has to say so.
 */
const TURNS = new Set(
  `often after before during else every except excluding besides but if last latest least less more most
  neither never new next no none nor not nothing now off only other over previous recent recently same since
  soon still than till too unless until without currently today tomorrow yesterday tonight yes or
  anybody anyone somebody someone everybody everyone know write wrote written ask asked bring
  mention mentioned talk talked talking plan plans planned planning made make put use want wants
  like need needs left say said saying told`.split(/\s+/u),
);
/** Words that a name or a thing follows: "my umbrella", "in Paris", "do I have insurance". */
const INTRODUCES = new Set(
  "a an the my our your his her their this that these those any some no in on at for of from with about by near under over have has had got which what called mention mentions and or".split(
    " ",
  ),
);
export const introduces = (word: string): boolean => INTRODUCES.has(word);

/** A word that can be passed over without changing the meaning of a question. */
export const isFiller = (word: string): boolean => isStop(word) && !TURNS.has(word);

/** Words that turn a question round or narrow it, so that not even the closest text is an answer. */
const REVERSES = new Set(
  "not no never neither nor none nothing other except excluding besides but without unless if than".split(
    " ",
  ),
);
export const reverses = (word: string): boolean => REVERSES.has(word);
