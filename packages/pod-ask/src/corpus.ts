// AUTHORED-BY Claude Opus 5.6
/** The items of a pod, indexed once for the questions asked about them. */
import { addDays, type Calendar, type Moment } from "./calendar.js";
import type { PodFact, PodItem } from "./items.js";
import { MAX_COLUMNS } from "./tables.js";
import { fold, isStop, stem, stems, words } from "./words.js";

/** Long documents are read this far, so that one huge file cannot stall an answer. */
const MAX_TEXT = 60_000;

export interface Span {
  start: Moment;
  /** The last day it covers; an event that ends at midnight does not cover the next day. */
  lastDay: string;
  end?: Moment;
}
export interface Entry {
  readonly item: PodItem;
  readonly title: ReadonlySet<string>;
  /** Group, place, people and facts: what someone would file or describe it by. */
  readonly side: ReadonlySet<string>;
  readonly body: ReadonlyMap<string, number>;
  /** The names of its fields, such as "labels". They say nothing about this item. */
  readonly fields: ReadonlySet<string>;
  readonly length: number;
  readonly spans: readonly Span[];
  readonly due?: Moment;
  readonly date?: Moment;
}
export interface Person {
  readonly name: string;
  readonly tokens: readonly string[];
}
/** A name in the question and everybody it could mean. */
export interface Mention {
  readonly stems: readonly string[];
  readonly said: string;
  readonly people: readonly Person[];
  /** The whole name in the question, when it is of somebody else: "Bob Marley" for Bob Meadow. */
  readonly stranger?: string;
}
export interface Relevance {
  /** Share of the question's words found, with rare words counting for more. */
  coverage: number;
  /** The same, with a word in the title worth more than one in the body. */
  score: number;
  all: boolean;
}

export function fact(item: PodItem, ...labels: string[]): PodFact | undefined {
  return item.facts?.find(({ label }) => labels.includes(label.toLowerCase()));
}
/** An email that is being written: it was never sent, and nobody has it. */
export const isDraft = ({ item }: Entry): boolean =>
  item.kind === "email" && fact(item, "status")?.value.toLowerCase() === "draft";
/** Words that can follow a name without being a part of it. */
const NOT_NAMES = new Set(
  `email emails phone number address birthday message messages text texts call calls mail task tasks
  note notes chat chats contact flight flights meeting monday tuesday wednesday thursday friday
  saturday sunday january february march april may june july august september october november
  december christmas`.split(/\s+/u),
);
/** What stands before a surname: "Dr Farah" is Amina Farah. */
const HONORIFICS = new Set("dr doctor mr mrs ms miss mx prof professor sir dame".split(" "));
/** What people call the things in Health, which are filed under one word there. */
const HEALTH_NAMES: Record<string, string> = {
  medication: "medicine meds tablet pill supplement prescription dose",
  condition: "illness diagnosis diagnosed",
  immunisation: "immunization vaccine vaccination vaccinated jab booster",
  workout: "exercise",
};
const bookingType = (item: PodItem) => stem(fold(fact(item, "type")?.value ?? ""));

/** "Tom Price (tom@example.org)", as email says who it is from. */
const ADDRESS = /\s*[(<]([^\s()<>@]{1,100}@[^\s()<>@]{1,200})[)>]\s*$/u;
const withoutAddress = (name: string): string => name.replace(ADDRESS, "").trim() || name.trim();

export class Corpus {
  readonly entries: readonly Entry[];
  readonly people: readonly Person[];
  readonly #frequency: Map<string, number>;
  readonly #fields: Set<string>;
  /** People by their whole name, and by a first name that only one has. */
  #named?: { full: Map<string, Person>; first: Map<string, Person | undefined> };
  readonly #averageLength: number;
  readonly #byItem: ReadonlyMap<PodItem, Entry>;

  constructor(
    items: readonly PodItem[],
    readonly calendar: Calendar,
    readonly owner?: string,
    /** The same items, read in the same time zone: only the moment is another. */
    known?: Corpus,
  ) {
    if (known) {
      this.entries = known.entries;
      this.people = known.people;
      this.#frequency = known.#frequency;
      this.#fields = known.#fields;
      this.#averageLength = known.#averageLength;
      this.#byItem = known.#byItem;
      return;
    }
    this.#frequency = new Map();
    const seen = new Set<string>();
    const unique = items.filter(({ url }) => !seen.has(url) && seen.add(url));
    this.entries = unique.map((item) => this.#index(item, unique));
    this.#averageLength =
      this.entries.reduce((sum, { length }) => sum + length, 0) / (this.entries.length || 1);
    for (const { title, side, body } of this.entries)
      for (const term of new Set([...title, ...side, ...body.keys()]))
        this.#frequency.set(term, (this.#frequency.get(term) ?? 0) + 1);
    this.#fields = new Set(this.entries.flatMap(({ fields }) => [...fields]));
    this.people = this.#names();
    this.#byItem = new Map(this.entries.map((entry) => [entry.item, entry]));
  }

  entryOf(item: PodItem): Entry | undefined {
    return this.#byItem.get(item);
  }
  /** Whether some title has these two words side by side, such as "open day". */
  inTitle(first: string, second: string): boolean {
    return this.entries.some(({ title }) => {
      const parts = [...title];
      const at = parts.indexOf(first);
      return at >= 0 && parts[at + 1] === second;
    });
  }
  /** Whether anything in the pod has these words exactly, such as the name of a band. */
  #has(phrase: string): boolean {
    const wanted = fold(phrase);
    return this.entries.some(({ item }) =>
      [
        item.title,
        item.text,
        item.from,
        item.location,
        item.group,
        ...(item.people ?? []),
        ...(item.facts ?? []).map(({ value }) => value),
      ].some((text) => text && fold(text.slice(0, MAX_TEXT)).includes(wanted)),
    );
  }

  #index(item: PodItem, items: readonly PodItem[]): Entry {
    const { calendar } = this;
    const title = new Set(stems(item.title));
    const side = new Set(
      stems(
        [
          item.group,
          item.location,
          item.from,
          ...(item.people ?? []),
          ...(item.facts ?? []).flatMap(({ kind, value }) => (kind === "date" ? [] : [value])),
          item.kind === "health" ? HEALTH_NAMES[fact(item, "type")?.value ?? ""] : "",
        ]
          .filter(Boolean)
          .join(" . "),
      ),
    );
    const fields = new Set(
      stems(
        [
          ...(item.facts ?? []).map(({ label }) => label),
          ...(item.tables ?? []).flatMap(({ columns }) => columns.slice(0, MAX_COLUMNS)),
        ].join(" . "),
      ),
    );
    // The way home: the same kind of journey, the other way round, after the way out.
    const from = fact(item, "from")?.value;
    const to = fact(item, "to")?.value;
    if (
      from &&
      to &&
      items.some(
        (other) =>
          other !== item &&
          bookingType(other) === bookingType(item) &&
          fact(other, "from")?.value === to &&
          fact(other, "to")?.value === from &&
          (other.start ?? "") < (item.start ?? ""),
      )
    )
      for (const word of ["return", "home", "back"]) side.add(stem(word));
    const body = new Map<string, number>();
    const text = (item.text ?? "").slice(0, MAX_TEXT);
    let length = title.size + new Set([...side, ...fields]).size;
    for (const term of stems(text)) {
      body.set(term, (body.get(term) ?? 0) + 1);
      length++;
    }
    const spans = (
      item.occurrences?.length
        ? item.occurrences
        : item.start
          ? [{ start: item.start, end: item.end }]
          : []
    ).flatMap(({ start: first, end: last }): Span[] => {
      const start = calendar.read(first);
      if (!start) return [];
      const read = calendar.read(last);
      const end = read && read.day >= start.day ? read : undefined;
      const midnight = end?.time === "00:00" && end.day > start.day;
      return [
        {
          start,
          lastDay: midnight ? addDays(end.day, -1) : (end?.day ?? start.day),
          ...(end ? { end } : {}),
        },
      ];
    });
    const due = calendar.read(item.due);
    const date = calendar.read(item.date);
    return {
      item,
      title,
      side,
      body,
      fields,
      length,
      spans: spans.sort((a, b) => a.start.at - b.start.at),
      ...(due ? { due } : {}),
      ...(date ? { date } : {}),
    };
  }

  #names(): Person[] {
    const names = new Map<string, Person>();
    const add = (name: string | undefined) => {
      const called = withoutAddress(name ?? "");
      const tokens = words(fold(called));
      if (tokens.length && !names.has(tokens.join(" ")))
        names.set(tokens.join(" "), { name: called, tokens });
    };
    for (const { item } of this.entries) if (item.kind === "contact") add(item.title);
    for (const { item } of this.entries) {
      add(item.from);
      item.people?.forEach(add);
    }
    const all = [...names.values()];
    // "Bob" in a chat is the one Bob in the contacts, not a second person.
    return all.filter(
      (person) =>
        person.tokens.length > 1 ||
        !all.some((other) => other !== person && other.tokens[0] === person.tokens[0]),
    );
  }

  isOwner(name: string | undefined): boolean {
    return !!name && !!this.owner && fold(name) === fold(this.owner);
  }

  #contacts?: ReadonlyMap<string, PodItem>;
  /**
   * Whether a message is from a contact: "known" when a contact has that name, and "sure" when it
   * also has that address, or when it is a chat, which nobody can send in another's name.
   */
  fromContact({ from, kind }: PodItem): "sure" | "known" | undefined {
    this.#contacts ??= new Map(
      this.entries.flatMap(({ item }) =>
        item.kind === "contact" ? [[words(fold(item.title)).join(" "), item] as const] : [],
      ),
    );
    const contact = this.#contacts.get(this.person(from ?? "")?.tokens.join(" ") ?? "");
    const [, address] = ADDRESS.exec(from ?? "") ?? [];
    const known = (contact?.facts ?? []).flatMap(({ value }) => (value.includes("@") ? value : []));
    if (!contact) return undefined;
    if (kind === "chat" || known.some((one) => one.trim().toLowerCase() === address?.toLowerCase()))
      return "sure";
    // Another address than the one that is saved can be anybody's.
    return address && known.length ? undefined : "known";
  }

  /** The person that a name in an item means, so that "Bob" and "Bob Meadow" are one. */
  person(name: string): Person | undefined {
    const tokens = words(fold(withoutAddress(name)));
    if (!this.#named) {
      const [full, first] = [new Map<string, Person>(), new Map<string, Person | undefined>()];
      for (const person of this.people) {
        const name = person.tokens.join(" ");
        if (!full.has(name)) full.set(name, person);
        // A first name is somebody's only when one person has it.
        const [one = ""] = person.tokens;
        first.set(one, first.has(one) ? undefined : person);
      }
      this.#named = { full, first };
    }
    const { full, first } = this.#named;
    return (
      full.get(tokens.join(" ")) ?? (tokens.length === 1 ? first.get(tokens[0] ?? "") : undefined)
    );
  }

  /** Names in the question. `question` keeps its capitals: "Will" is a name, "will" is not. */
  mentions(question: string): Mention[] {
    const said = [...question.matchAll(/[\p{L}\p{M}\p{N}.'’-]+/gu)].flatMap(
      ({ 0: word, index }) => {
        const token = words(fold(word))[0];
        const capital = /^\p{Lu}/u.test(word) && question.slice(0, index).trim() !== "";
        const possessive = /['’]s?[.?,!]*$/u.test(word);
        const ends = possessive || /^(?:[.?,!;:]| ?&)/u.test(question.slice(index + word.length));
        return token
          ? [{ word: word.replace(/['’]s?$|[.?,!]+$/gu, ""), token, capital, possessive, ends }]
          : [];
      },
    );
    const mentions: Mention[] = [];
    // In A Title All Words Have A Capital, so it says nothing about any of them.
    const titled = said.length > 3 && said.slice(1).every(({ capital }) => capital);
    const partOfName = ({ token, capital, possessive }: (typeof said)[number], at: number) =>
      !isStop(token) &&
      !NOT_NAMES.has(token) &&
      !HONORIFICS.has(token) &&
      ((capital && !titled) || possessive || at === 0) &&
      !/^\d/u.test(token);
    for (let at = 0; at < said.length; at++) {
      const here = said[at] as (typeof said)[number];
      const usable = (person: Person) => !this.isOwner(person.name);
      const full = this.people
        .filter(usable)
        .filter(
          ({ tokens }) =>
            tokens.length > 1 && tokens.every((token, index) => said[at + index]?.token === token),
        )
        .sort((a, b) => b.tokens.length - a.tokens.length)[0];
      if (full) {
        const length = full.tokens.length;
        const people = this.people.filter(
          (person) => person.tokens.join(" ") === full.tokens.join(" "),
        );
        mentions.push({ stems: full.tokens.map(stem), said: full.name, people });
        at += length - 1;
        continue;
      }
      if (isStop(here.token) && !here.capital) continue;
      const matches = (token: string | undefined) =>
        token === here.token || (token !== undefined && `${token}s` === here.token);
      const people = this.people
        .filter(usable)
        .filter(
          ({ tokens }) => matches(tokens[0]) || (tokens.length > 1 && matches(tokens.at(-1))),
        );
      const first = people.filter(({ tokens }) => matches(tokens[0]));
      const chosen = first.length ? first : people;
      if (chosen.length) {
        const token = chosen[0]?.tokens.find(matches) as string;
        const after = said[at + 1];
        const before = said[at - 1];
        const other =
          first.length > 0
            ? after && !here.ends && partOfName(after, at + 1) && `${here.word} ${after.word}`
            : before && !before.ends && partOfName(before, at - 1) && `${before.word} ${here.word}`;
        // "The Bob Marley tribute" is not about the Bob in the contacts.
        if (other && this.#has(other)) continue;
        mentions.push({
          stems: [stem(token)],
          said: here.word,
          people: chosen,
          ...(other ? { stranger: other } : {}),
        });
      }
    }
    return mentions;
  }

  /** How much a word says about an item: rare words more, words in no item the most. */
  weight(term: string): number {
    const found = this.#frequency.get(term) ?? 0;
    return Math.log1p((this.entries.length - found + 0.5) / (found + 0.5));
  }
  stemsOf(text: string): string[] {
    return stems(text);
  }
  knows(term: string): boolean {
    return this.#frequency.has(term) || this.#fields.has(term);
  }
  get vocabulary(): Iterable<string> {
    return this.#frequency.keys();
  }

  relevance(entry: Entry, terms: readonly string[]): Relevance {
    let total = 0;
    let covered = 0;
    let score = 0;
    let all = true;
    for (const term of terms) {
      const weight = this.weight(term);
      const place = entry.title.has(term)
        ? 1
        : entry.side.has(term)
          ? 0.8
          : entry.body.has(term)
            ? 0.5
            : 0;
      total += weight;
      score += weight * place;
      if (place) covered += weight;
      else all = false;
    }
    return total
      ? { coverage: covered / total, score: score / total, all }
      : { coverage: 1, score: 1, all };
  }

  /** BM25 with the title counted three times and the side fields twice. */
  bm25(entry: Entry, terms: readonly string[]): number {
    let score = 0;
    const norm = 1.2 * (0.25 + 0.75 * (entry.length / (this.#averageLength || 1)));
    for (const term of terms) {
      const frequency =
        (entry.title.has(term) ? 3 : 0) +
        (entry.side.has(term) ? 2 : 0) +
        (entry.body.get(term) ?? 0);
      score += (this.weight(term) * frequency * 2.2) / (frequency + norm);
    }
    return score;
  }
}

const sentences = new Intl.Segmenter("en-GB", { granularity: "sentence" });
/** Lines of a text, with long ones cut into sentences. */
export function passages(text: string): string[] {
  return (
    text
      .slice(0, MAX_TEXT)
      .split(/\n+/u)
      .flatMap((line) =>
        line.length > 220 ? [...sentences.segment(line)].map(({ segment }) => segment) : [line],
      )
      // Bold text in a document is written with stars around it.
      .map((line) =>
        line
          .replace(/\*\*(\S[^*]*)\*\*/gu, "$1")
          .replace(/\s+/gu, " ")
          .trim(),
      )
      .filter((line) => /[\p{L}\p{N}]/u.test(line))
  );
}
