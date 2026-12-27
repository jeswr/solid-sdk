// AUTHORED-BY Claude Opus 5.6
/**
 * One cell, row or column of a spreadsheet: "How much did we plan for design?", "Which plant is the
 * cheapest?", "When does the lighthouse open?". Every word of the question has to be in the table,
 * in its name or in what it is asked for, or there is no answer from it. Cells are given as they
 * are written.
 */
import { addDays, clockText, dateText, startOfWeek, weekdayName } from "../calendar.js";
import type { Corpus, Entry } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import { measured } from "../measures.js";
import { type Period, readPeriod } from "../period.js";
import { amountOf, capital, clean, join, listed, quote, result, titleOf } from "../phrases.js";
import {
  type Column,
  dayName,
  daysIn,
  numberIn,
  PART_OF_DAY,
  type Row,
  type Sheet,
  sheetsOf,
  timeIn,
  unitIn,
  WHO,
} from "../tables.js";
import { fold, isFiller, isStop, stem, stemmed, stems, type Token, words } from "../words.js";
import { type Answerer, type Context, inPeriod } from "./common.js";
import { MOVING } from "./trends.js";

/** Words for what a column holds that its heading does not use. */
const MEANS: readonly (readonly [said: RegExp, heading: RegExp])[] = [
  [
    /\b(?:plan|planned|planning|budget|budgeted|allowed|allow|expected)\b/gu,
    /\b(?:plan|planned|budget|estimate|expected|allowed)\b/iu,
  ],
  [/\b(?:spen[dt]|spending|cost|costs|actually|actual|used)\b/gu, /\b(?:actual|spent|spend)\b/iu],
  [/\b(?:left|remaining|remains?|unspent)\b/gu, /\b(?:left|remaining|remains|balance)\b/iu],
  [
    /\bhow much (?:is|are|was|were)\b|\b(?:prices?|priced|costs?|expensive|cheap|cheaper|cheapest|dearer|dearest|pay|sell(?:s|ing)?|sold|charg(?:e|ing))\b/gu,
    /\b(?:price|cost|amount)\b(?! paid)|^total$/iu,
  ],
  [/\bopen(?:s|ing|ed)?(?: (?:hours|times))?\b/gu, /^(?:opens?|opening|open from)\b/iu],
  [
    /\b(?:clos(?:e|es|ed|ing)|shuts?|open (?:until|till)|opening (?:hours|times)|until|till)\b/gu,
    /^(?:closes?|closing|shuts?|open until)\b/iu,
  ],
  [
    /\b(?:ow(?:e|es|ed|ing)|(?:still )?(?:(?:has|have|had|needs?|left) )?to pay)\b/gu,
    /\b(?:owes?|owed|to pay|outstanding)\b/iu,
  ],
  [
    /\b(?:coming|come|attending|attend|going)\b/gu,
    /\b(?:rsvp|attending|coming|reply|response)\b/iu,
  ],
  [/\b(?:got|get|caught|catch|used|rode) (?:on )?(?=the\b)/gu, /^took\b/iu],
  [/\b(?:paid|pay|pays|bought|buy)\b/gu, /\b(?:paid|payer|bought)\b/iu],
  [
    /\b(?:people|visitors?|visited|(?:came|come|walked|went) (?:past|by)|passed|came|attended)\b/gu,
    /\b(?:people|visitors?|attendance)\b/iu,
  ],
];
/** Words about the table itself, or about work that its headings leave unsaid. */
const SAYS_LITTLE = stemmed(
  "spreadsheet sheet table row column figure number entry according work worked working job jobs task down listed value time times hour hours each per bit part against",
);
const HIGHEST =
  /\b(?:most|highest|biggest|largest|greatest|dearest|busiest|top|maximum|max|longest)\b/gu;
const LOWEST = /\b(?:least|lowest|smallest|cheapest|fewest|quietest|minimum|min|shortest)\b/gu;
const EARLIEST = /\b(?:earliest|first)\b/gu;
const LATEST = /\b(?:latest|last)\b/gu;
/** What a size is measured by, under other headings. */
const SIZES: readonly (readonly [said: RegExp, heading: RegExp])[] = [
  [
    /\b(?:long|short)est\b/u,
    /\b(?:length|pages|duration|minutes|mins|hours|distance|km|miles)\b/iu,
  ],
  [/\b(?:busiest|quietest)\b/u, /\b(?:people|visitors?|attendance|guests|count)\b/iu],
  [/\b(?:best|top)\b/u, /\b(?:rating|score|stars|points|marks?)\b/iu],
  [
    /\b(?:biggest|largest|highest|smallest|lowest|most|least|dearest|cheapest)\b/u,
    /^(?:amount|price|cost|total|value|spent)\b/iu,
  ],
];
const SUM =
  /\b(?:totals?|altogether|in all|overall|combined|sum|all (?:the )?(?:\p{L}+ )?together)\b/gu;
const AVERAGE = /\b(?:averages?|on average|mean|typical(?:ly)?)\b/gu;
const OVER = /\b(?:over ?budget|overspent|overspend|went over|gone over|go over|over)\b/gu;
const UNDER = /\b(?:under ?budget|underspent|under)\b/gu;
/** "Which slots still need someone?": the rows with nobody in them. */
const GAPS =
  /\b(?:still )?(?:needs?|missing|without|lacks?|has no|have no|got no) (?:someone|somebody|anyone|anybody|one|people|a person|volunteers?|helpers?)\b|\b(?:still )?(?:empty|unfilled|uncovered|free|gaps?|spare)\b/gu;
const NOBODY = /^(?:|gap|empty|vacant|free|open|nobody|no ?one|none|needed|tb[acd]|\?+|-+|x)$/iu;
const EVERYONE = /^(?:everyone|everybody|all|all of us)$/iu;
const NEGATED = /\b(?:not|no|without)\b/gu;
const YES = /^(?:yes|y|true|x|✓|✔)$/iu;
const NO = /^(?:no\b.*|n|false|none|-)$/iu;
const ALWAYS = /^(?:always|24 ?hours|24\/7|all day)$/iu;

const COUNTED = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** "Three weeks ago" as the Monday of that week. */
function weekIn(label: string, today: string): string | undefined {
  const text = fold(label);
  const [, said = ""] = /^(\p{L}+|\d{1,2}) weeks? ago$/u.exec(text) ?? [];
  const ago = text === "this week" ? 0 : text === "last week" ? 1 : COUNTED.indexOf(said) + 1;
  const weeks = ago || Number(said || Number.NaN);
  return text === "this week" || weeks > 0
    ? addDays(startOfWeek(today), -7 * (weeks || 0))
    : undefined;
}

/** What a question says, apart from the words that every question has. */
interface Asked {
  /** The question says which sheet it is about. */
  readonly strict: boolean;
  readonly context: Context;
  readonly tokens: readonly Token[];
  readonly stemOf: (token: Token) => string;
}
/** One reading of the question in one table. */
interface Match {
  readonly entry: Entry;
  readonly sheet: Sheet;
  readonly score: number;
  readonly answer: PodAnswer;
  readonly used: readonly Token[];
}

/** The words that a time was read from, such as "at 7pm" or "on 20 November". */
const timeWords = ({ context: { reading } }: Asked) =>
  reading.tokens.filter((token) =>
    reading.taken.some(([start, end]) => token.start >= start && token.end <= end),
  );
const CLOCK =
  /^(?:at|by|around|about|\d{1,2}(?:[:.]\d{2})?(?:am|pm)?|am|pm|noon|midday|midnight|now|oclock|half|past|quarter|to)$/u;

const titleStems = (entry: Entry, { name }: Sheet) =>
  new Set([...entry.title, ...stems(name ?? "")].filter((term) => !isStop(term)));

/** "Lisbon costs" as it is called, or as "the Lisbon costs sheet". */
function isNamed({ item }: Entry, { name }: Sheet, full: string): boolean {
  const said = ` ${words(full).map(stem).join(" ")} `;
  return [item.title, name ?? ""].some((title) => {
    const parts = stems(title);
    return (
      parts.filter((part) => !isStop(part)).length > 1 && said.includes(` ${parts.join(" ")} `)
    );
  });
}

function read(asked: Asked, entry: Entry, sheet: Sheet): Match | undefined {
  const { context, stemOf } = asked;
  const { corpus, reading } = context;
  const { full, period } = reading;
  const { calendar, owner } = corpus;
  const used = new Set<Token>();
  const says = (pattern: RegExp): boolean => {
    let found = false;
    for (const { 0: text, index } of full.matchAll(pattern)) {
      found = true;
      for (const token of reading.tokens)
        if (token.start >= index && token.end <= index + text.length) used.add(token);
    }
    return found;
  };
  const inTitle = titleStems(entry, sheet);
  // A file about the harbour map is often only in the folder of that name.
  const around = new Set(stems(entry.item.group ?? ""));
  const rowed = sheet.words;

  // "Last week" can be the name of a row, and "2026" a part of the title.
  const timed = timeWords(asked);
  const literal = timed.filter(({ word }) => !isFiller(word));
  // A timesheet can have a column for each day, or a row: "Tue" is what "on Tuesday" asks for.
  const single = period?.from && period.from === period.to ? period.from : undefined;
  /** "Tuesday", also for "tomorrow" on a Monday. */
  const weekdayOf = ({ word }: Token) =>
    single && /^(?:today|tonight|tomorrow|yesterday)$/u.test(word)
      ? weekdayName(single).toLowerCase()
      : dayName(word);
  const daily = [...literal, ...asked.tokens.filter((token) => weekdayOf(token))];
  const headed = sheet.columns.filter(({ at, name }) => {
    const day = dayName(name);
    const part = PART_OF_DAY.test(name) ? stem(fold(name)) : "";
    return (
      !sheet.label.includes(at) &&
      daily.some((token) => (day ? weekdayOf(token) === day : part && stemOf(token) === part))
    );
  });
  const inRow = (row: Row, token: Token) => {
    const day = weekdayOf(token);
    return !!day && row.cells.some((text) => text.length < 12 && dayName(text) === day);
  };
  const inRows = daily.filter((token) => sheet.rows.some((row) => inRow(row, token)));
  const isPlaced = (token: Token) =>
    CLOCK.test(token.word) ||
    inRows.includes(token) ||
    headed.some(({ name }) =>
      dayName(name) ? dayName(name) === weekdayOf(token) : stem(fold(name)) === stemOf(token),
    );
  const placed = (headed.length > 0 || inRows.length > 0) && literal.every(isPlaced);
  const written = (token: Token) =>
    rowed.has(stemOf(token)) || inTitle.has(stemOf(token)) || inTitle.has(token.word);
  const spelledOut =
    placed ||
    (literal.length > 0 &&
      literal.every(written) &&
      (literal.every((token) => inTitle.has(stemOf(token)) || inTitle.has(token.word)) ||
        sheet.rows.some(({ labelStems }) =>
          literal.every((token) => labelStems.includes(stemOf(token))),
        )));
  let rows: readonly Row[] = sheet.rows;
  let unread = false;
  let dated = false;
  let weekly = false;
  // The days in a table are mostly of things that were counted or paid, so "1 December" is the
  // last one, unless the table has the one to come: "27 December" in a rota.
  const dayColumn = sheet.columns.find(({ holds }) => holds === "day");
  const daysOn = dayColumn ? daysIn(sheet, dayColumn, calendar) : new Map<Row, string>();
  const isOn = (row: Row, time: Period) => {
    const on = daysOn.get(row);
    return on !== undefined && inPeriod({ day: on, at: 0 }, { ...time, fromTime: "", toTime: "" });
  };
  const hasDay = (time: Period) => rows.some((row) => isOn(row, time));
  const when =
    period && !spelledOut
      ? (period.from ?? "") > calendar.today && !/\b\d{4}\b/u.test(full) && !hasDay(period)
        ? (readPeriod(full, calendar, true).period ?? period)
        : period
      : undefined;
  const opens = sheet.columns.find(({ name }) => /^(?:opens?|opening|open from)\b/iu.test(name));
  const closes = sheet.columns.find(({ name }) =>
    /^(?:closes?|closing|shuts?|open until)\b/iu.test(name),
  );
  const openAt = opens && closes && /\bopen\b/u.test(full) && !/\bwhen\b|\bwhat time\b/u.test(full);
  if (when) {
    const clockOnly = timed.every(({ word }) => CLOCK.test(word));
    const day = dayColumn;
    const time = sheet.columns.find(({ holds }) => holds === "time");
    const weeks = new Map(rows.map((row) => [row, weekIn(row.label, calendar.today)]));
    weekly = !clockOnly && !day && rows.length > 0 && [...weeks.values()].every(Boolean);
    if (weekly)
      rows = rows.filter((row) => {
        const from = weeks.get(row) as string;
        return (!when.to || from <= when.to) && (!when.from || addDays(from, 6) >= when.from);
      });
    else if (!clockOnly && day) rows = rows.filter((row) => isOn(row, when));
    // A table of opening hours says nothing about one day.
    else if (!clockOnly && !(openAt || opens)) return undefined;
    else if (!clockOnly) unread = true;
    if (when.fromTime && !openAt) {
      if (!time) return undefined;
      rows = rows.filter(({ cells }) => {
        const at = timeIn(cells[time.at]);
        return at !== undefined && at >= (when.fromTime as string) && at <= (when.toTime as string);
      });
    }
    if (!rows.length) return undefined;
    if (!unread) for (const token of timed) used.add(token);
    dated = !unread && rows.length < sheet.rows.length;
  }

  // Which columns the question names, by their headings or by other words for them.
  const everyWord = new Set(reading.tokens.map(stemOf));
  const scores = sheet.columns.map((column) => {
    // "What colour are the flowers on 3 January?" asks for what a day is called by here.
    const naming = sheet.label.indexOf(column.at);
    const isAsked = naming > 0 && !!period && /^(?:and )?wh(?:at|o)\b/u.test(full);
    if (naming >= 0 && column.holds === "text" && !isAsked) return 0;
    const content = column.stems.filter((term) => !isStop(term));
    // "Planned" is an everyday word in a question, and the whole of a heading.
    const heading = content.length ? content : column.stems;
    const own = asked.tokens.filter((token) => heading.includes(stemOf(token)));
    // Every word of "Took the ferry" counts, and "the" does not.
    const share = new Set(own.map(stemOf)).size / (heading.length || 1);
    if (share >= 0.5) for (const token of own) used.add(token);
    // "Still to pay" is meant before "Paid" when all of it was said.
    const spoken = column.stems.filter((term) => everyWord.has(term)).length;
    if (share >= 0.5) return new Set(own.map(stemOf)).size * share + spoken / 100;
    return MEANS.some(([said, name]) => name.test(column.name) && full.search(said) >= 0) ? 0.5 : 0;
  });
  const best = Math.max(...scores);
  let columns = best > 0 ? sheet.columns.filter((_, at) => scores[at] === best) : [];
  for (const [said, name] of MEANS)
    if (columns.some((column) => name.test(column.name))) says(said);
  if (openAt || /\bopening (?:hours|times)\b/u.test(full))
    if (opens && closes) {
      columns = [opens, closes];
      says(/\bopen(?:ing)?(?: (?:hours|times))?\b|\bnow\b|\bstill\b/gu);
    }

  if (placed) {
    if (headed.length) columns = headed;
    // "Tuesday at 10", in a table with a column for each part of the day.
    const parts = sheet.columns.filter(({ name }) => PART_OF_DAY.test(name));
    const at = period?.fromTime;
    const part = at && !headed.length ? parts.find(({ name }) => partOf(at).test(name)) : undefined;
    if (part) columns = [part];
    for (const token of [...timed, ...daily]) used.add(token);
    if (inRows.length) rows = rows.filter((row) => inRows.every((token) => inRow(row, token)));
    const time = sheet.columns.find(({ holds }) => holds === "time");
    // "Tuesday at 10", in a table with a row for each hour.
    if (at && !part && !headed.some(({ name }) => PART_OF_DAY.test(name))) {
      if (!time) return undefined;
      rows = rows.filter(({ cells }) => {
        const its = timeIn(cells[time.at]);
        return its && its >= at && its <= (period.toTime as string);
      });
    }
    if (!rows.length) return undefined;
    dated = rows.length < sheet.rows.length;
  }
  // A column that only counts the rows is no amount.
  const counting = sheet.label[0] === 1 ? sheet.columns[0] : undefined;
  columns = columns.filter((column) => column !== counting);
  // "How many have paid?", "Which are done?": a column of yes and no, by any word of its heading.
  const flags = sheet.columns.filter(
    (column) => !sheet.label.includes(column.at) && isFlag(column, sheet),
  );
  const flagged = flags.filter(({ stems }) => {
    const own = stems.filter((term) => !isStop(term));
    return (own.length ? own : stems).some((term) => everyWord.has(term) && !inTitle.has(term));
  });
  // "How many are coming?" can be under "RSVP".
  const meant = flags.filter(({ name }) =>
    MEANS.some(([said, heading]) => heading.test(name) && full.search(said) >= 0),
  );
  if (!flagged.length) flagged.push(...meant);
  for (const [said, heading] of MEANS) if (meant.some(({ name }) => heading.test(name))) says(said);
  // "How much did Tom pay?" and "how many adults are coming?" add up a number, where the answer is yes.
  let condition = "";
  const amount =
    /\bhow (?:much|many)\b/u.test(full) && flagged.length === 1
      ? (columns.find(({ holds }) => holds === "number") ??
        (/\bhow much\b/u.test(full) ? onlyNumber(sheet) : undefined))
      : undefined;
  if (amount) {
    const [flag] = flagged as [Column];
    const not = says(NEGATED);
    const answers = rows.filter(({ total }) => !total);
    const isSaid = ({ cells }: Row, pattern: RegExp) => pattern.test(cells[flag.at] ?? "");
    const kept = answers.filter((row) => isSaid(row, not ? NO : YES));
    if (!kept.length) return undefined;
    // "Maybe" is no yes, and neither is an empty cell.
    const other = answers.filter((row) => !isSaid(row, NO) && !isSaid(row, YES)).length;
    rows = kept;
    condition = ` with ${quote(`${clean(flag.name, 60)}: ${not ? "No" : "Yes"}`)}${other ? ` (${amountOf(other, "other row")} ${other === 1 ? "says" : "say"} neither yes nor no)` : ""}`;
    columns = [amount];
    for (const token of reading.tokens) if (flag.stems.includes(stemOf(token))) used.add(token);
  } else if (flagged.length && !columns.some((column) => flagged.includes(column))) {
    columns = flagged;
    for (const token of reading.tokens)
      if (flagged.some(({ stems }) => stems.includes(stemOf(token)))) used.add(token);
  }

  // Said before the rows are looked at, because a table can have a row called "Total".
  const sums = says(SUM);
  const mean = says(AVERAGE);

  // "Bed 2": a number that follows the heading of its column.
  const filters: string[] = [];
  asked.tokens.forEach((token) => {
    const number = numberIn(token.word);
    const before = reading.tokens[reading.tokens.indexOf(token) - 1];
    const column =
      number === undefined || !before
        ? undefined
        : sheet.columns.find(({ stems }) => stems.includes(stemOf(before)));
    if (!column || !before) return;
    const kept = rows.filter(({ cells }) => numberIn(cells[column.at]) === number);
    if (!kept.length) return;
    rows = kept;
    used.add(token).add(before);
    columns = columns.filter((other) => other !== column);
    filters.push(`${column.name} ${token.word}`);
  });

  // Which rows it names. A word that only the rows have has to be in the row.
  const open = () => asked.tokens.filter((token) => !used.has(token));
  const needed = open().filter(
    (token) =>
      rowed.has(stemOf(token)) &&
      !inTitle.has(stemOf(token)) &&
      !inTitle.has(token.word) &&
      !around.has(stemOf(token)),
  );
  // "The long run": a word that says little alone, in the whole name of a row.
  const spoken = rows.filter((row) =>
    sheet.label.some((at) => {
      const own = fold(row.cells[at] ?? "").replace(/ \d+$/u, "");
      return /\p{L} \p{L}/u.test(own) && ` ${full} `.includes(` ${own} `);
    }),
  );
  const isSpoken = spoken.length > 0 && spoken.length < rows.length;
  if (isSpoken) rows = spoken;
  const need = [...new Set(needed.map(stemOf))];
  const said = new Set(reading.tokens.map(stemOf));
  const called = rows.filter(({ labelStems, total }) => {
    if ((sums && total) || weekly) return false;
    const own = labelStems.filter((term) => !isStop(term));
    return own.length > 0 && own.every((term) => said.has(term));
  });
  const me = stem(fold(owner ?? "").split(" ")[0] ?? "");
  let picked = isSpoken || (dated && rows.length < 5);
  if (need.length) {
    const all = rows.filter(({ stems }) => need.every((term) => stems.has(term)));
    const exact = all.filter((row) => called.includes(row));
    // "Basil and tomato" are two rows.
    const several = called.filter(({ stems }) => need.some((term) => stems.has(term)));
    rows = exact.length
      ? exact
      : all.length
        ? all
        : several.length > 1 && need.every((term) => several.some(({ stems }) => stems.has(term)))
          ? several
          : [];
    if (!rows.length) return undefined;
    for (const token of needed) used.add(token);
    picked = true;
  } else if (called.length && called.length < rows.length) {
    rows = called;
    picked = true;
  }
  // "How many hours did I do?", when each person has a row.
  const isMine = /\b(?:i|my|me)\b/u.test(full);
  if (!picked && isMine && isPeople(sheet.columns[sheet.label[0] as number], sheet, corpus)) {
    const mine = rows.filter(({ labelStems }) => me && labelStems.includes(me));
    if (mine.length) {
      rows = mine;
      picked = true;
    }
  }
  // What the owner is down for: "What am I doing on the open day rota?"
  const own = sheet.columns.find(({ stems }) => me && stems.includes(me));
  if (own?.holds === "number" && !columns.length && !need.length && /\b(?:my|i)\b/u.test(full))
    columns = [own];
  if (
    !need.length &&
    me &&
    /\b(?:am i|i am|do i|my|me)\b/u.test(full) &&
    /\b(?:doing|down for|jobs?|shifts?|turns?|slots?|on the|on at|do)\b/u.test(full)
  ) {
    const mine = rows.some(({ stems }) => stems.has(me))
      ? rows.filter(
          ({ stems, cells }) => stems.has(me) || cells.some((cell) => EVERYONE.test(cell)),
        )
      : [];
    if (mine.length && !sheet.columns.some(({ stems }) => stems.includes(me))) {
      rows = mine;
      picked = true;
      need.push(me);
      says(/\bjobs?|shifts?|turns?|slots?\b/gu);
    }
  }

  const title = `${quote(titleOf(entry.item))}`;
  const tab =
    sheet.name && !same(sheet.name, entry.item.title) && (entry.item.tables?.length ?? 0) > 1
      ? `, under ${quote(sheet.name, 60)},`
      : "";
  const table = `${title}${tab.replace(/,$/u, "")}`;
  const stated = `${title} says${tab}`;
  /** "2026-12-01" as it would be said. */
  const dated_ = (text: string) =>
    text.replace(/^\d{4}-\d{2}-\d{2}(?=$|,)/u, (day) => dateText(day, calendar.today));
  const again =
    counting &&
    /\p{L}{3}/u.test(counting.name) &&
    new Set(sheet.rows.map(({ label }) => label)).size < sheet.rows.length;
  const name = (row: Row) => {
    const said = dated_(clean(row.label, 80)) || "a row without a name";
    // "Order 1 (Tom)", where Tom has more than one.
    return again ? `${clean(counting.name, 40)} ${row.cells[0]} (${said})` : said;
  };
  const cell = (row: Row, column: Column) => {
    const text = clean(row.cells[column.at] ?? "", 120);
    return column.holds === "time" && timeIn(text)
      ? clockText(timeIn(text) as string)
      : dated_(text);
  };
  const labelled = (row: Row, shown: readonly Column[]) =>
    shown
      .filter((column) => cell(row, column))
      .map((column) =>
        column.name ? `${clean(column.name, 60)} ${cell(row, column)}` : cell(row, column),
      )
      .join(", ");
  const others = sheet.columns.filter(
    (column) => !sheet.label.includes(column.at) && column !== counting,
  );
  const plain = rows.filter(({ total }) => !total);
  const numeric = (candidates: readonly Column[]) =>
    candidates.filter(({ holds }) => holds === "number");
  const measure = () => numeric(columns)[0] ?? numeric(others)[0];
  /** "The longest book" is by its pages, and never by whichever number comes first. */
  // "Which season had the most wins?" is about seasons, by their wins.
  const [, asksFor = ""] = /\b(?:which|what) (\p{L}+)/u.exec(full) ?? [];
  const subject = sheet.columns.find(({ stems }) => stems.includes(stem(asksFor)));
  const ranked = () => {
    const isMeasure = (column: Column) =>
      column !== subject &&
      !sheet.label.includes(column.at) &&
      !/^(?:years?|seasons?)$/iu.test(column.name);
    const named = numeric(columns).filter(isMeasure);
    const [one, more] = named.length ? named : numeric(others).filter(isMeasure);
    if (named.length || !more) return one;
    const [, unit] = SIZES.find(([said]) => said.test(full)) ?? [];
    return numeric(others).find(({ name }) => unit?.test(name));
  };
  /** The time that something begins, for a column of the times that it ends. */
  const beginning = ({ at }: Column) =>
    sheet.columns.find((column) => column.holds === "time" && column.at < at);
  /** A place that closes at two in the morning closes later than one that closes at ten at night. */
  const worthOf = (row: Row, column: Column) => {
    if (column.holds !== "time") return numberIn(row.cells[column.at]) ?? Number.NaN;
    const time = timeIn(row.cells[column.at]);
    const from = timeIn(row.cells[beginning(column)?.at ?? -1]);
    return time ? Number(time.replace(":", "")) + (from && time < from ? 2400 : 0) : Number.NaN;
  };
  /** Whether 00:10 beside 23:40 is known to be earlier or later. */
  const hasClearHours = (column: Column) => {
    const times = plain.flatMap(({ cells }) => timeIn(cells[column.at]) ?? []);
    return (
      !!beginning(column) ||
      !(times.some((time) => time < "05:00") && times.some((time) => time >= "17:00"))
    );
  };
  /** The one column of numbers that two rows can be compared by, when none is named. */
  const only = () =>
    numeric(columns).length || numeric(others).length === 1 ? measure() : undefined;
  /** What to say of numbers that can't be added up or compared. */
  const isApart = (column: Column) =>
    finish(
      "fact",
      `The numbers under ${quote(column.name, 60)} in ${table} are not all of one kind (${join([...units(column)].map((unit) => unit || "no unit"))}), so they can't be added up or compared.`,
    );
  /** Pounds and euros, or 5% and £5, can't be compared or added up. */
  const units = (column: Column) =>
    new Set(
      plain
        .map((row) => row.cells[column.at])
        .filter((text) => numberIn(text) !== undefined)
        .map(unitIn),
    );
  const isMixed = (column: Column) =>
    units(column).size > 1 && [...units(column)].filter(Boolean).length > 1;
  const amountText = (column: Column, amount: number) => {
    const [unit = ""] = [...units(column)].filter(Boolean);
    const number = new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: unit && unit !== "%" && amount % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(Math.abs(amount));
    return `${amount < 0 ? "-" : ""}${unit === "%" ? `${number}%` : `${unit}${number}`}`;
  };
  const on = condition
    ? condition
    : filters.length
      ? ` with ${join(filters)}`
      : when && !openAt
        ? ` ${when.label}`
        : "";
  const who = /^(?:and )?(?:who|whose)\b/u.test(full);
  const many = /\bhow many\b/u.test(full);
  let sure = 0;
  // "Which plant": what the rows are.
  const rowWords = new Set(
    [...sheet.label, ...(counting ? [counting.at] : [])].flatMap(
      (at) => sheet.columns[at]?.stems ?? [],
    ),
  );
  const finish = (kind: PodAnswer["kind"], text: string, amount?: number): Match | undefined => {
    for (const token of open())
      if (
        inTitle.has(stemOf(token)) ||
        inTitle.has(token.word) ||
        around.has(stemOf(token)) ||
        rowWords.has(stemOf(token)) ||
        SAYS_LITTLE.has(stemOf(token))
      )
        used.add(token);
    // "How many are coming?" of a list that doesn't say who is.
    if (
      many &&
      !columns.length &&
      reading.tokens.some(
        (token) =>
          !used.has(token) && /^(?:coming|attending|done|finished|ready)$/u.test(token.word),
      )
    )
      return undefined;
    if (!asked.strict && /^(?:and )?(?:is|are|was|were)\b/u.test(full) && !columns.length)
      return undefined;
    const left = open();
    // What a time was read from is left for the caller to name.
    if (left.some((token) => !(unread && timed.includes(token)))) {
      return undefined;
    }
    const own = [...said].filter((term) => inTitle.has(term)).length;
    // "Where did I plant the sunflowers?" is better answered by a note than by some row.
    if (!asked.strict && !columns.length && /^(?:and )?where\b/u.test(full)) return undefined;
    if (
      !isFitting(
        full,
        columns.length
          ? [...columns, ...sheet.label.map((at) => sheet.columns[at] as Column)]
          : sheet.columns,
      )
    )
      return undefined;
    const answer = result(
      kind,
      sheet.cut ? `${text} Only the first ${sheet.rows.length} rows of it were read.` : text,
      [entry],
      `${columns.length ? `${join(columns.map((column) => clean(column.name, 60)))} in` : "Rows of"} ${table}`,
    );
    return {
      entry,
      sheet,
      answer: measured(answer, amount === undefined ? undefined : { amount, exact: true }),
      used: [...used],
      score:
        own / (inTitle.size || 1) +
        // All of a longer title was said, or there is a row or number of what was asked for.
        (own > 1 && own === inTitle.size ? 0.5 : 0) +
        sure +
        (dated || who ? 0.5 : 0) +
        (filters.length ? 1.2 : 0) +
        // "Claim it back" was said in full.
        (best >= 2 && columns.length ? 0.5 : 0) +
        // "Which job" says what kind of thing the rows are.
        ([...rowWords].some((term) => said.has(term)) ? 0.5 : 0) +
        (columns.length ? 1 : 0) +
        (picked ? 1 : 0) +
        (picked && rows.every((row) => called.includes(row)) ? 1 : 0),
    };
  };

  // "When is maths on Wednesday?", in a timetable with a column for each day.
  const [inside, twoOf] = columns;
  const [head] = placed
    ? headed
    : WHEN.test(full) && inside?.holds === "text" && !twoOf && !sheet.label.includes(inside.at)
      ? [inside]
      : [];
  if (head && need.length && !called.length) {
    const found = plain.filter((row) => {
      const own = stems(row.cells[head.at] ?? "");
      return need.every((term) => own.includes(term));
    });
    if (!found.length) return undefined;
    return finish(
      "fact",
      `${stated} under ${quote(head.name, 60)}: ${listed(found.map((row) => `${cell(row, head)} (${name(row)})`))}.`,
    );
  }

  // "How much more on build than on design?", "Which stays open later, the club or the kiosk?"
  const compares =
    picked && rows.length === 2 && rows.every((row) => called.includes(row))
      ? /\b(?:(?:how much|how many) (?:more|less|fewer)|difference|gap|against|compared|versus|vs)\b/u.test(
          full,
        )
        ? "gap"
        : /\bor\b|^(?:is|are|was|were|does|do|did) .* than\b/u.test(full)
          ? "choice"
          : undefined
      : undefined;
  if (compares === "gap") {
    const column = only();
    const [one, two] = rows as [Row, Row];
    const [a, b] = column
      ? [numberIn(one.cells[column.at]), numberIn(two.cells[column.at])]
      : [undefined, undefined];
    if (!column || isMixed(column) || a === undefined || b === undefined) return undefined;
    says(
      /\b(?:how (?:much|many)|more|less|fewer|difference|gap|between|against|compared (?:to|with)|than|versus|vs)\b/gu,
    );
    columns = [column];
    const gap = Math.abs(Math.round((a - b) * 100) / 100);
    const [high, low] = a >= b ? [one, two] : [two, one];
    return finish(
      "fact",
      gap
        ? `${name(high)} is ${amountText(column, gap)} more than ${name(low)}: ${labelled(high, [column])} against ${cell(low, column)}, in ${table}.`
        : `${name(one)} and ${name(two)} are the same: ${labelled(one, [column])}, in ${table}.`,
      gap,
    );
  }

  // "Which went over budget?" compares two columns of a row.
  const planned = sheet.columns.find(
    (column) =>
      column.holds === "number" &&
      /\b(?:plan|planned|budget|estimate|expected)\b/iu.test(column.name),
  );
  const actual = sheet.columns.find(
    (column) => column.holds === "number" && /\b(?:actual|spent|spend)\b/iu.test(column.name),
  );
  if (
    planned &&
    actual &&
    (picked || !/\bhow much\b/u.test(full)) &&
    /\b(?:over|under)(?: ?budget|spen[dt])?\b/u.test(full)
  ) {
    const over = says(OVER);
    if (!over) says(UNDER);
    says(/\b(?:budget|planned|plan|spend|spent|did|went|go)\b/gu);
    columns = [planned, actual];
    const gap = (row: Row) =>
      (numberIn(row.cells[actual.at]) ?? Number.NaN) -
      (numberIn(row.cells[planned.at]) ?? Number.NaN);
    const found = plain.filter((row) => (over ? gap(row) > 0 : gap(row) < 0));
    const by = (row: Row) =>
      `${amountText(actual, Math.abs(Math.round(gap(row) * 100) / 100))} ${over ? "over" : "under"}`;
    says(/\b(?:how much|by)\b/gu);
    const blank = plain.filter((row) => Number.isNaN(gap(row)));
    if (picked && blank.length === plain.length)
      return finish(
        "fact",
        `${stated} for ${listed(blank.map(name))}: ${join([planned, actual].map((column) => (cell(blank[0] as Row, column) ? labelled(blank[0] as Row, [column]) : `nothing yet under ${quote(column.name, 60)}`)))}.`,
      );
    if (!found.length)
      return finish(
        "fact",
        `Nothing in ${table} is ${over ? "over" : "under"} what was planned${picked ? ` for ${listed(rows.map(name))}` : ""}.`,
      );
    return finish(
      found.length > 1 ? "list" : "fact",
      `${over ? "Over" : "Under"} what was planned in ${table}: ${listed(
        found.map(
          (row) => `${name(row)}, ${by(row)} (${cell(row, actual)} against ${cell(row, planned)})`,
        ),
        8,
      )}.`,
    );
  }

  // "Which places are open at 7pm?"
  if (openAt && (when?.fromTime || /\bnow\b/u.test(full))) {
    const at = when?.fromTime ?? (calendar.now.time as string);
    if (unread) return undefined;
    const isOpen = (row: Row) => {
      const [from, to] = [row.cells[opens.at], row.cells[closes.at]];
      if (ALWAYS.test(from ?? "")) return true;
      const [start, end] = [timeIn(from), timeIn(to)];
      if (!start || !end) return undefined;
      return end > start ? at >= start && at < end : at >= start || at < end;
    };
    const known = plain.filter((row) => isOpen(row) !== undefined);
    const shut = says(NEGATED);
    const found = known.filter((row) => isOpen(row) !== shut);
    const clock = clockText(at);
    if (picked && rows.length === 1) {
      const [row] = rows as [Row];
      const state = isOpen(row);
      if (state === undefined) return undefined;
      return finish(
        "fact",
        `${state !== shut ? "Yes" : "No"}. ${stated} for ${name(row)}: ${labelled(row, [opens, closes])}.`,
      );
    }
    return finish(
      found.length ? "list" : "fact",
      found.length
        ? `${shut ? "Not open" : "Open"} at ${clock}, by the times in ${table}: ${listed(found.map(name), 12)}.`
        : `Nothing in ${table} is ${shut ? "closed" : "open"} at ${clock}.`,
    );
  }

  const peopleColumns = numeric(others).filter(({ name }) => isPerson(name, context));
  // "Are my hours going up?": the figures in the order that they are written.
  const moving = full.search(MOVING) >= 0;
  if (moving && (picked || plain.length < 3)) return undefined;
  if (moving) {
    says(MOVING);
    says(/\b(?:use|used|using|usage)\b/gu);
    const mine =
      me && /\b(?:my|i|am)\b/u.test(full)
        ? peopleColumns.filter(({ stems }) => stems.includes(me))
        : [];
    const [column, more] = numeric(columns).length
      ? numeric(columns)
      : mine.length
        ? mine
        : numeric(others);
    if (!column || more || isMixed(column)) return undefined;
    says(/\b(?:up|down)\b/gu);
    const label = sheet.columns[sheet.label[0] as number] as Column;
    const dated = daysIn(sheet, label, calendar);
    const days = plain.map((row) => dated.get(row));
    const newest = days[0] && days.at(-1) && (days[0] as string) > (days.at(-1) as string);
    // A week that is not over never looks like a fall.
    const inOrder = (newest ? [...plain].reverse() : plain).filter(
      (row) =>
        numberIn(row.cells[column.at]) !== undefined &&
        weekIn(row.label, calendar.today) !== startOfWeek(calendar.today),
    );
    const values = inOrder.map((row) => numberIn(row.cells[column.at]) as number);
    const [from, to] = [values[0] as number, values.at(-1) as number];
    if (values.length < 3) return undefined;
    columns = [column];
    // Every reading of a meter is higher than the last: what counts is by how much.
    if (
      /\b(?:meter|readings?)\b/iu.test(`${entry.item.title} ${sheet.name ?? ""} ${label.name}`) &&
      !unitIn(inOrder[0]?.cells[column.at]) &&
      !/\b(?:costs?|price|paid|bill|spent)\b/iu.test(column.name) &&
      values.every((value, at) => !at || value >= (values[at - 1] as number))
    ) {
      const steps = values
        .slice(1)
        .map((value, at) => Math.round((value - (values[at] as number)) * 100) / 100);
      return finish(
        "fact",
        `${clean(column.name, 60)} between one row and the next of ${table}: ${join(steps.map(String))}. The last is ${(steps.at(-1) as number) > (steps[0] as number) ? "more than" : (steps.at(-1) as number) < (steps[0] as number) ? "less than" : "the same as"} the first.`,
      );
    }
    return finish(
      "fact",
      `${to > from ? "Up" : to < from ? "Down" : "No change"} from first to last. ${stated} under ${quote(column.name, 60)}: ${listed(
        inOrder.slice(-12).map((row) => `${cell(row, column)} (${name(row)})`),
        12,
      )}.`,
    );
  }

  // "Which slots still need someone?"
  const manned = others.filter(
    (column) => column.holds === "text" && isPeople(column, sheet, corpus),
  );
  if (manned.length && full.search(GAPS) >= 0) {
    says(GAPS);
    sure = 1;
    says(/\b(?:slots?|shifts?|turns?|jobs?|anything|any)\b/gu);
    const found = plain.filter(
      (row) =>
        manned.some((column) => NOBODY.test(row.cells[column.at] ?? "")) &&
        !manned.some((column) => EVERYONE.test(row.cells[column.at] ?? "")),
    );
    return finish(
      found.length ? "list" : "fact",
      found.length
        ? `${table} has nobody under ${join([...new Set(found.flatMap((row) => manned.filter((column) => NOBODY.test(row.cells[column.at] ?? "")).map((column) => quote(column.name, 40))))])} for ${listed(found.map(name), 12)}.`
        : `Every row of ${table} has somebody in it.`,
    );
  }

  // "Who has put in the most hours?", when every person has a column.
  if (
    who &&
    !picked &&
    peopleColumns.length > 1 &&
    (full.search(HIGHEST) >= 0 || full.search(LOWEST) >= 0)
  ) {
    const most = says(HIGHEST);
    if (!most) says(LOWEST);
    says(/\b(?:put in|put|done|did|does|worked|spent|got|had)\b/gu);
    const sums = peopleColumns
      .map((column) => ({
        column,
        amount:
          Math.round(
            plain.reduce((all, row) => all + (numberIn(row.cells[column.at]) ?? 0), 0) * 100,
          ) / 100,
      }))
      .sort((a, b) => (most ? b.amount - a.amount : a.amount - b.amount));
    const [first] = sums as [(typeof sums)[number]];
    columns = peopleColumns;
    sure = 1;
    return finish(
      "fact",
      `${join(sums.filter(({ amount }) => amount === first.amount).map(({ column }) => clean(column.name, 60)))}, with ${first.amount}. ${table} adds up to ${join(sums.map(({ column, amount }) => `${amount} for ${clean(column.name, 60)}`))}, in ${amountOf(plain.length, "row")}.`,
      first.amount,
    );
  }
  // "How much is the tile workshop each?", when everybody has a column.
  if (
    /\beach\b(?! (?:day|week|month|year|time))/u.test(full) &&
    rows.length === 1 &&
    peopleColumns.length > 1
  )
    columns = peopleColumns;

  // "The most expensive", "the busiest", "opens first".
  const timely = columns.find(({ holds }) => holds === "time");
  const high =
    full.search(HIGHEST) >= 0 || (/\bexpensive\b/u.test(full) && /\b(?:most|which)\b/u.test(full));
  const low = full.search(LOWEST) >= 0;
  const early = !!timely && full.search(EARLIEST) >= 0;
  const late = !!timely && full.search(LATEST) >= 0;
  // "List the plants by price, dearest first": the word "first" is about the order of the list.
  const order =
    /\b(dearest|highest|biggest|largest|most(?: expensive)?|cheapest|lowest|smallest|least|fewest) first\b/u.exec(
      full,
    )?.[1];
  if (order && plain.length > 1) {
    const column = measure();
    if (!column || isMixed(column)) return undefined;
    says(/\b(?:list|by|in order(?: of)?|sorted?(?: by)?|\p{L}+(?: expensive)? first)\b/gu);
    const down = !/^(?:cheapest|lowest|smallest|least|fewest)$/u.test(order);
    const worth = (row: Row) => numberIn(row.cells[column.at]);
    const sorted = plain
      .filter((row) => worth(row) !== undefined)
      .sort((a, b) => ((worth(b) as number) - (worth(a) as number)) * (down ? 1 : -1));
    if (!sorted.length) return undefined;
    columns = [column];
    return finish(
      "list",
      `By ${quote(clean(column.name, 60) || "number")} in ${table}, ${down ? "highest" : "lowest"} first: ${listed(
        sorted.map((row) => `${name(row)} ${cell(row, column)}`),
        12,
      )}.`,
    );
  }
  if (compares === "choice") {
    const later = /\blater\b/u.test(full);
    const column =
      later || /\bearlier\b/u.test(full)
        ? later && /\bopen\b/u.test(full) && !/^(?:does|do|did)\b/u.test(full) && closes
          ? closes
          : timely
        : only();
    const said =
      /\b(later|earlier|more expensive|more|higher|bigger|busier|dearer|longer|less|fewer|lower|cheaper|quieter|smaller)\b/u.exec(
        full,
      )?.[1];
    if (!column || !said || isMixed(column)) return undefined;
    says(
      /\b(?:later|earlier|more expensive|more|higher|bigger|busier|dearer|longer|less|fewer|lower|cheaper|quieter|smaller|or|than|stays?|open)\b/gu,
    );
    if (column.holds === "time" && !hasClearHours(column)) return undefined;
    const worth = (row: Row) => worthOf(row, column);
    const [one, two] = rows as [Row, Row];
    if (Number.isNaN(worth(one)) || Number.isNaN(worth(two))) return undefined;
    const least = /^(?:earlier|less|fewer|lower|cheaper|quieter|smaller)$/u.test(said);
    const [best, other] = worth(one) > worth(two) !== least ? [one, two] : [two, one];
    columns = [column];
    // "Is the tomato dearer than the basil?" is about the one that it names first.
    const than = full.search(/\bthan\b/u);
    const before = new Set(reading.tokens.filter(({ end }) => end <= than).map(stemOf));
    const isFirst = ({ labelStems }: Row) =>
      labelStems.some((term) => !isStop(term) && before.has(term));
    const verdict = /\bor\b/u.test(full)
      ? ""
      : worth(one) !== worth(two) && isFirst(best) && !isFirst(other)
        ? "Yes. "
        : "No. ";
    if (verdict && isFirst(one) === isFirst(two)) return undefined;
    return finish(
      "fact",
      worth(one) === worth(two)
        ? `${verdict}They are the same: ${labelled(one, [column])} for ${name(one)} and ${name(two)}, in ${table}.`
        : `${verdict}${name(best)}: ${labelled(best, [column])}, against ${cell(other, column)} for ${name(other)}, in ${table}.`,
    );
  }
  if ((high || low || early || late) && plain.length > 1) {
    // "Which team had the most wins?" names what is compared, and by what.
    if (subject && columns.some((column) => column !== subject && column.holds === "number"))
      sure = 0.6;
    const column = early || late ? timely : ranked();
    if (column && isMixed(column)) {
      says(HIGHEST);
      says(LOWEST);
      columns = [column];
      return isApart(column);
    }
    if (!column || isMixed(column)) return undefined;
    // "The busiest day", when each day has many rows, is the one with the highest sum.
    const repeats = new Set(plain.map(({ label }) => label)).size < plain.length;
    const group = sheet.columns.find(
      (candidate) =>
        (candidate.holds !== "number" || candidate === subject) &&
        // Prices and marks don't add up to anything.
        !/\b(?:scores?|ratings?|prices?|temperature|marks?|age|average)\b/iu.test(column.name) &&
        candidate.at !== column.at &&
        !flags.includes(candidate) &&
        // "Who has paid the most?", when somebody has more than one row.
        ((who && repeats && candidate.at === sheet.label[0]) ||
          (/\b(?:what time|(?:which|what) hour)\b/u.test(full)
            ? candidate.holds === "time"
            : new RegExp(
                `\\b${fold(candidate.name).replace(/[^\p{L}\p{N} ]/gu, ".")}s?\\b`,
                "u",
              ).test(full))),
    );
    const kinds = new Map<string, number>();
    if (group && column.holds === "number")
      for (const row of plain) {
        const key = cell(row, group);
        const amount = numberIn(row.cells[column.at]);
        if (key && amount !== undefined) kinds.set(key, (kinds.get(key) ?? 0) + amount);
      }
    if (group && kinds.size > 1 && kinds.size < plain.length) {
      says(high ? HIGHEST : LOWEST);
      says(/\b(?:expensive|busy|what time(?: of (?:the )?day)?|hour)\b/gu);
      const top = high ? Math.max(...kinds.values()) : Math.min(...kinds.values());
      const found = [...kinds].flatMap(([key, amount]) => (amount === top ? [key] : []));
      columns = [column];
      return finish(
        "fact",
        `${listed(found, 6)}: ${clean(column.name, 60)} ${amountText(column, Math.round(top * 100) / 100)} in all, the ${high ? "highest" : "lowest"} of ${amountOf(kinds.size, `different ${clean(group.name, 40).toLowerCase() || "group"}`)} in ${table}.`,
        top,
      );
    }
    says(high ? HIGHEST : low ? LOWEST : early ? EARLIEST : LATEST);
    says(/\b(?:expensive|busy)\b/gu);
    if (column.holds === "time" && !hasClearHours(column)) return undefined;
    const worth = (row: Row) => worthOf(row, column);
    const values = plain.map(worth).filter((value) => !Number.isNaN(value));
    if (!values.length) return undefined;
    const top = high || late ? Math.max(...values) : Math.min(...values);
    const found = plain.filter((row) => worth(row) === top);
    columns = [column];
    return finish(
      "fact",
      `${listed(found.map(name), 6)}: ${labelled(found[0] as Row, subject && subject !== column && !sheet.label.includes(subject.at) ? [subject, column] : [column])}, the ${late ? "latest" : early ? "earliest" : high ? "highest" : "lowest"}${on} in ${table}.`,
      top,
    );
  }

  // "The first reading", "the latest": rows in the order they are written.
  const ordered = open().find(({ word }) =>
    /^(?:first|last|latest|current|newest|recent)$/u.test(word),
  );
  if (ordered && !picked && plain.length > 1) {
    says(/\b(?:first|last|latest|current|newest|most recent|recent)\b/gu);
    const [day, time] = ["day", "time"].map((kind) =>
      sheet.columns.find(({ holds }) => holds === kind),
    );
    const at = (row: Row) =>
      `${daysOn.get(row) ?? ""} ${time ? (timeIn(row.cells[time.at]) ?? "") : ""}`;
    // "My last run" is behind us, and "which exam is last" is not.
    const isPast =
      ordered.word !== "first" &&
      !/^(?:and )?(?:when|which|who|what \p{L}+) (?:\p{L}+ )?(?:is|are|will)\b/u.test(full);
    const inTime = day || time ? plain.filter((row) => at(row).trim()) : plain;
    const known =
      isPast && day ? inTime.filter((row) => at(row).slice(0, 10) <= calendar.today) : inTime;
    const sorted = day || time ? [...known].sort((a, b) => (at(a) < at(b) ? -1 : 1)) : known;
    const one = ordered.word === "first" ? sorted[0] : sorted.at(-1);
    if (!one) return undefined;
    rows = [one];
    picked = true;
  }

  // "How many plants are in the stall prices?" counts the rows, whatever the title says of prices.
  const [, counted = ""] = /\bhow many (\p{L}+)/u.exec(full) ?? [];
  if (!picked && (rowWords.has(stem(counted)) || /^(?:rows?|lines?|entries)$/u.test(counted))) {
    says(/\bhow many \p{L}+/gu);
    // What was said of the rows themselves can't be left out of the count.
    for (const column of columns)
      if (!flagged.includes(column))
        for (const token of reading.tokens)
          if (
            column.stems.includes(stemOf(token)) &&
            !inTitle.has(stemOf(token)) &&
            !inTitle.has(token.word)
          )
            used.delete(token);
    columns = columns.filter((column) => flagged.includes(column));
    sure = 0.5;
  }
  const yesNo = columns.find(
    (column) =>
      flags.includes(column) ||
      (column.holds === "text" && plain.some(({ cells }) => NO.test(cells[column.at] ?? ""))),
  );
  /** An empty cell is a no where nobody writes one, and is not known where they do. */
  const isNo = (row: Row) => {
    const text = row.cells[(yesNo as Column).at] ?? "";
    return text
      ? NO.test(text)
      : plain.every(({ cells }) => !NO.test(cells[(yesNo as Column).at] ?? ""));
  };
  // "Which are step free?", "Which receipts can I claim back?"
  if (yesNo && (rows.length > 1 || !picked)) {
    const not = says(NEGATED);
    const found = plain.filter((row) => (row.cells[yesNo.at] || isNo(row)) && isNo(row) === not);
    const exact = found.every((row) => YES.test(row.cells[yesNo.at] ?? "") || not);
    says(/\bhow many\b/gu);
    const heading = `${clean(yesNo.name, 60)}: ${not ? "No" : exact ? "Yes" : "not No"}`;
    return finish(
      many ? "total" : found.length ? "list" : "fact",
      `${
        many
          ? capital(amountOf(found.length, "row"))
          : found.length
            ? listed(
                found.map((row) => (exact ? name(row) : `${name(row)} (${cell(row, yesNo)})`)),
                12,
              )
            : "None"
      }, by ${quote(heading)} in ${table}${many && found.length ? `: ${listed(found.map(name), 12)}` : ""}.`,
      many ? found.length : undefined,
    );
  }

  const people = others.filter(
    (column) => column.holds === "text" && isPeople(column, sheet, corpus),
  );
  if (who) {
    if (picked) {
      const named = columns.filter((column) => people.includes(column));
      const shown = named.length ? named : people;
      if (!shown.length || rows.length > 4) return undefined;
      if (rows.every((row) => !labelled(row, shown)))
        return finish(
          "fact",
          `${table} has nobody ${named.length ? `under ${listed(named.map((column) => quote(column.name, 60)))} ` : ""}for ${listed(rows.map(name))}.`,
        );
      return finish(
        "fact",
        `${stated} for ${rows.map((row) => `${name(row)}: ${labelled(row, shown)}`).join("; ")}.`,
      );
    }
    // "Who still owes money?": the rows are people, with something above nothing.
    const [column] = numeric(columns);
    if (!column || !isPeople(sheet.columns[sheet.label[0] as number], sheet, corpus))
      return undefined;
    says(/\b(?:money|anything|still)\b/gu);
    const found = plain.filter((row) => (numberIn(row.cells[column.at]) ?? 0) > 0);
    return finish(
      "list",
      found.length
        ? `${stated} under ${quote(column.name, 60)}: ${listed(
            found.map((row) => `${name(row)} ${cell(row, column)}`),
            12,
          )}.`
        : `Nobody in ${table} has anything under ${quote(column.name, 60)}.`,
    );
  }

  // Sums, over all of the rows or over those that were named.
  const whole = many || sums || mean || (/\bhow much\b/u.test(full) && !picked);
  if (whole && (rows.length > 1 || (sums && !picked))) {
    if (sums || mean) sure = 0.5;
    says(/\b(?:money|amount)\b/gu);
    const [sum] = picked || mean || filters.length || dated ? [] : grandTotals(rows, full);
    const asks = numeric(columns);
    // "What is the total?" could be about any table there is.
    if (!asks.length && !picked && ![...inTitle, ...around].some((term) => everyWord.has(term)))
      return undefined;
    if (sum && (asks.length || !many)) {
      sure = 0.5;
      const shown = asks.length ? asks : others;
      const amount = numberIn(sum.cells[(asks[0] ?? others[0])?.at ?? 0]);
      return finish("total", `${stated} for ${name(sum)}: ${labelled(sum, shown)}.`, amount);
    }
    const wanted = asks.length
      ? asks.slice(0, /\b(?:against|and|versus|vs|compared)\b/u.test(full) ? 3 : 1)
      : sums || mean
        ? // A balance or a meter reading says where things stand, and is no part of a sum.
          numeric(others)
            .filter(
              ({ name }) =>
                mean ||
                (!/\b(?:running|cumulative|reading|price|rate|rating|unit|each)\b/iu.test(name) &&
                  // Of accounts side by side a balance does add up, and of days it does not.
                  (!dayColumn || !/\b(?:balance|left|remaining)\b/iu.test(name))),
            )
            .slice(0, 5)
        : [];
    const added = wanted.map((column) => {
      const values = plain.flatMap((row) => numberIn(row.cells[column.at]) ?? []);
      const total = Math.round(values.reduce((all, value) => all + value, 0) * 100) / 100;
      return {
        column,
        count: values.length,
        unread: plain.filter(
          ({ cells }) => cells[column.at] && numberIn(cells[column.at]) === undefined,
        ).length,
        amount: mean ? Math.round((total / values.length) * 100) / 100 : total,
      };
    });
    const [one] = added;
    const apart = added.find(({ column }) => isMixed(column));
    if (apart) {
      columns = [apart.column];
      return isApart(apart.column);
    }
    // Percentages have an average, and no sum.
    if (added.some(({ column }) => isMixed(column) || (!mean && units(column).has("%"))))
      return undefined;
    if (one?.count) {
      columns = wanted;
      const over =
        on ||
        (!picked
          ? ""
          : ` for ${rows.length > 4 ? quote(needed.map(({ word }) => word).join(" "), 60) : listed([...new Set(rows.map(name))])}`);
      const numbers = added.map(
        ({ column, amount }) => `${clean(column.name, 60)} ${amountText(column, amount)}`,
      );
      return finish(
        "total",
        `${join(numbers)}, ${mean ? "the average of" : "adding up"} ${amountOf(one.count, "row")}${over} in ${table}.${one.unread ? ` ${capital(amountOf(one.unread, "row"))} ${one.unread === 1 ? "has" : "have"} something else than a number there.` : ""}`,
        one.amount,
      );
    }
    if (many && !mean && !columns.length)
      return finish(
        "total",
        `${table} has ${amountOf(plain.length, "row")}${on}: ${listed(plain.map(name), 12)}.`,
        plain.length,
      );
    return undefined;
  }
  if (sums || mean) return undefined;

  if (!picked && !filters.length && !when) {
    // "What did we plan?" about a whole column, when it is short enough to say.
    // "And what time?" is not a question about every row of some table.
    const isMeant = [...inTitle, ...around].some((term) => everyWord.has(term));
    if (!columns.length || rows.length > 12 || !isMeant) return undefined;
  }
  // "What is Dana doing?": the rows she is in, by name.
  if (picked && need.length > 0 && !columns.length && rows.length > 1) {
    return finish(
      "list",
      `${table} has that in ${amountOf(rows.length, "row")}: ${listed(rows.map(name), 12)}.`,
    );
  }
  if (rows.length > 12) return undefined;
  const shown = columns.length ? columns : others;
  /** "INV-2 (Boiler repair)": the cell that says it is what was asked for, beside a number. */
  const what = (row: Row) => {
    if (!/\d/u.test(row.label)) return "";
    const missing = need.filter((term) => !row.labelStems.includes(term));
    const column = others.find((other) => {
      const own = other.holds === "text" && !shown.includes(other) ? cell(row, other) : "";
      const said = stems(own);
      return own.length < 60 && missing.some((term) => said.includes(term));
    });
    return column ? ` (${cell(row, column)})` : "";
  };
  const [one] = rows as [Row];
  // "How much water since the fifth reading?" is what came after it.
  if (/\bsince\b/u.test(full)) {
    const [column, more] = numeric(columns);
    const last = sheet.rows.filter(({ total }) => !total).at(-1);
    const [from, to] = column
      ? [numberIn(one.cells[column.at]), numberIn(last?.cells[column.at])]
      : [undefined, undefined];
    if (
      !column ||
      more ||
      rows.length > 1 ||
      !last ||
      last === one ||
      from === undefined ||
      to === undefined
    )
      return undefined;
    says(/\b(?:since|used?|how much)\b/gu);
    const gap = Math.round((to - from) * 100) / 100;
    return finish(
      "fact",
      `${amountText(column, gap)}: ${clean(column.name, 60)} went from ${cell(one, column)} (${name(one)}) to ${cell(last, column)} (${name(last)}) in ${table}.`,
      gap,
    );
  }
  // "What did Dana do on Tuesday?", of an empty cell.
  if (columns.length && rows.every((row) => !labelled(row, columns)))
    return finish(
      "fact",
      `${stated.replace(/,$/u, "")} nothing under ${join(columns.map((column) => quote(column.name, 60)))} for ${listed(rows.map(name), 4)}.`,
    );
  if (rows.length === 1) {
    // "What time is the garden walk?": its time is a part of what the row is called.
    const [only] = shown;
    if (only && shown.length === 1 && sheet.label.length > 1 && sheet.label.includes(only.at)) {
      const rest = sheet.label
        .filter((at) => at !== only.at)
        .map((at) => clean(one.cells[at] ?? "", 80));
      return finish("fact", `${stated} for ${join(rest)}: ${cell(one, only)}.`);
    }
    const text = labelled(one, shown);
    if (!text) return undefined;
    const number = shown.length === 1 ? numberIn(one.cells[(shown[0] as Column).at]) : undefined;
    // Another row has the same name, so what tells them apart has to be said: "Ecology (Essay plan)".
    const alike = sheet.rows.filter(({ label, total }) => label === one.label && !total);
    const more = sheet.rows.filter((row) => row !== one && !row.total);
    const which = sheet.columns
      .filter(
        ({ at }) =>
          !sheet.label.includes(at) &&
          !shown.some((column) => column.at === at) &&
          /^\p{L}/u.test(one.cells[at] ?? "") &&
          new Set(sheet.rows.map((row) => row.cells[at])).size === sheet.rows.length,
      )
      .map(({ at }) => clean(one.cells[at] ?? "", 60));
    const apart =
      which[0] &&
      more.length &&
      (alike.length > 1 ||
        more.some(({ label }, at) =>
          more.some((row, other) => other !== at && row.label === label),
        ))
        ? ` (${which[0]})`
        : what(one);
    return finish("fact", `${stated} for ${name(one)}${apart}: ${text}.`, number);
  }
  if (filters.length && !columns.length)
    return finish(
      "list",
      `${table} has ${amountOf(rows.length, "row")}${on}: ${listed(rows.map(name), 12)}.`,
    );
  // A row with nothing there is no answer.
  const parts = rows
    .filter((row) => !columns.length || labelled(row, shown))
    .map((row) => `${name(row)}${what(row)}, ${labelled(row, shown)}`);
  return finish("list", `${stated.replace(/,$/u, "")}${on}: ${parts.join("; ")}.`);
}
const same = (one: string, two: string) => stems(one).join(" ") === stems(two).join(" ");

const isPerson = (name: string, { corpus }: Pick<Context, "corpus">) =>
  !!name && (words(fold(name))[0] === words(fold(corpus.owner ?? ""))[0] || !!corpus.person(name));

const people = new WeakMap<Corpus, WeakMap<Column, boolean>>();
/** Whether nearly all of a column's cells are people that the pod knows, or the owner. */
function isPeople(column: Column | undefined, { rows }: Sheet, corpus: Corpus): boolean {
  if (!column) return false;
  if (WHO.test(column.name)) return column.holds === "text";
  const known = people.get(corpus) ?? new WeakMap<Column, boolean>();
  people.set(corpus, known);
  const before = known.get(column);
  if (before !== undefined) return before;
  const cells = new Set<string>();
  // The first hundred are enough to say what a column holds.
  if (column.holds === "text")
    for (const { total, cells: row } of rows) {
      const cell = fold((row[column.at] ?? "").slice(0, 200));
      if (!total && cell) cells.add(cell);
      if (cells.size >= 100) break;
    }
  const first = words(fold(corpus.owner ?? ""))[0];
  const named = [...cells].filter((cell) => words(cell)[0] === first || !!corpus.person(cell));
  const found = named.length > 0 && named.length >= cells.size / 3;
  known.set(column, found);
  return found;
}

/** The one column of numbers, when there is one. */
const onlyNumber = ({ columns, label }: Sheet): Column | undefined => {
  const [one, more] = columns.filter(
    ({ holds, at }) => holds === "number" && !label.includes(at) && !(at === 0 && label[0] === 1),
  );
  return more ? undefined : one;
};
/** The heading that a time of day belongs under. */
const partOf = (time: string) =>
  time < "12:00"
    ? /^(?:mornings?|am)$/iu
    : time < "17:00"
      ? /^(?:afternoons?|pm)$/iu
      : /^(?:evenings?|nights?|pm)$/iu;
/** Yes and no in every cell that is filled, or nearly. */
function isFlag({ at, holds }: Column, { rows }: Sheet): boolean {
  if (holds !== "text") return false;
  const filled = rows
    .filter(({ total, cells }) => !total && cells[at])
    .map(({ cells }) => cells[at] as string);
  const plain = filled.filter(
    (cell) => /^(?:yes|no)\b/iu.test(cell) || YES.test(cell) || NO.test(cell),
  );
  return plain.length > 0 && plain.length >= filled.length * 0.5;
}
/** The row that adds up all of the others. A part of them is meant only when it is asked for. */
function grandTotals(rows: readonly Row[], full: string): readonly Row[] {
  const sums = rows.filter(({ total }) => total);
  const parts = sums.filter(({ label }) => /\bsub-?\s?total/iu.test(label));
  if (/\bsub-?\s?totals?\b/u.test(full)) return parts;
  const whole = sums.filter((row) => !parts.includes(row));
  const grand = whole.filter(({ label }) => /\bgrand\b/iu.test(label));
  return grand.length ? grand : whole;
}
const WHEN = /^(?:and )?(?:when|what (?:time|day|date))\b/u;
const WHEREABOUTS =
  /\b(?:where|place|location|room|venue|address|bed|area|site|town|city|table|shelf|box|seat|platform|stop|building|floor|gate|stand|pool|park|hall|court|pitch|track|school|office|station|aisle|drawer)\b/iu;
/** "When" is answered by a day or a time, and "where" by a place. */
function isFitting(full: string, columns: readonly Column[]): boolean {
  if (WHEN.test(full))
    return columns.some(
      ({ holds, name }) =>
        holds === "day" ||
        holds === "time" ||
        /\b(?:when|day|date|time|week|month|until|opens?|closes?|due|birthday)\b/iu.test(name),
    );
  return !/^(?:and )?where\b/u.test(full) || columns.some(({ name }) => WHEREABOUTS.test(name));
}
/** Questions for the calendar, the tasks, the contacts or the bank, unless they name the sheet. */
const ELSEWHERE =
  /\b(?:(?:am|are) (?:i|we)|is \p{L}+) (?:free|busy|available)\b|(?:'s|’s|\bmy|\bhis|\bher|\btheir) job\b|\bwhere (?:does|do|did|is|are) .*\bwork|\bmy (?:\p{L}+ )?(?:account|balance)\b|\b(?:get|got|getting|been) paid\b|\bwhen (?:did|do) (?:i|we) (?:\p{L}+ )?pay\b|\bon time\b/u;
/** "Which trips do I have?" and "how many tasks are left?" are about the things themselves. */
function asksForKind({ reading: { full, kind, kindStems } }: Context, sheet: Entry): boolean {
  if (!kind || kind.kinds.includes("sheet") || kind.kinds.includes("transaction")) return false;
  const headings = new Set(
    (sheet.item.tables ?? []).flatMap(({ columns }) => stems(columns.join(" "))),
  );
  return (
    /^(?:and )?(?:which|what|how many|list|show|do i have)\b/u.test(full) &&
    words(full)
      .slice(0, 4)
      .map(stem)
      .some((word) => kindStems.has(word) && !headings.has(word))
  );
}

function answer(context: Context, strict: boolean): PodAnswer | undefined {
  const { corpus, reading, claims } = context;
  const { full } = reading;
  if (/^(?:why|how (?:do|can|should|could|would) (?:i|we|you))\b/u.test(full)) return undefined;
  if (!strict && ELSEWHERE.test(full)) return undefined;
  const asked: Asked = {
    strict,
    context,
    stemOf: (token) => reading.termOf(token),
    tokens: reading.tokens.filter(({ word }) => !isFiller(word)),
  };
  // "How much was it last month?" says nothing that a table could be found by.
  const timed = timeWords(asked);
  if (asked.tokens.every((token) => timed.includes(token))) return undefined;
  const matches = corpus.entries
    .flatMap((entry) => sheetsOf(entry.item).map((sheet) => [entry, sheet] as const))
    .filter(([entry, sheet]) =>
      strict ? isNamed(entry, sheet, full) : !asksForKind(context, entry),
    )
    .flatMap(([entry, sheet]) => (sheet.rows.length ? (read(asked, entry, sheet) ?? []) : []))
    .filter(({ score }) => strict || score >= 1.2)
    .sort((a, b) => b.score - a.score);
  const [first] = matches;
  if (!first) return undefined;
  const taken = new Set(first.used);
  for (const token of reading.tokens)
    if (taken.has(token) || isFiller(token.word)) claims.says(at(token));
  // Two tables that fit as well as each other may not agree.
  const [, second] = matches;
  const others = matches.filter(({ score }) => score === first.score).length - 2;
  if (
    !strict &&
    second &&
    second.score === first.score &&
    second.entry !== first.entry &&
    second.answer.text !== first.answer.text
  )
    return {
      ...first.answer,
      kind: "list",
      text: `${first.answer.text} ${second.answer.text}${others ? ` ${capital(amountOf(others, "other table"))} ${others === 1 ? "fits" : "fit"} the question as well.` : ""}`,
      sources: [first.entry.item, second.entry.item],
    };
  return first.answer;
}
/** Matches the one place in the question where this word stands. */
const at = ({ start, end }: Token) => new RegExp(`(?<=^.{${start}}).{${end - start}}(?!^)`, "gsu");

/** A question that says which spreadsheet it is about. */
export const namedSheet: Answerer = (context) => answer(context, true);
/** A question whose every word is in one row, or in the headings of a spreadsheet. */
export const cells: Answerer = (context) =>
  // "Did Maya find a flat?" is about the finding, which no row of costs has.
  /^(?:did|has|have) .+ (?:find|found)\b/u.test(context.reading.full)
    ? undefined
    : answer(context, false);
