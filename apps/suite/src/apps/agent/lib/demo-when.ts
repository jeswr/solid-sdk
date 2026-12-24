// AUTHORED-BY Claude Opus 5.6
/**
 * The part of a request for a task that says when: the end of it, or its start. "Buy 3pm tickets"
 * and "check the 5 March invoice" name something, so words in the middle stay in the title.
 */
export const WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
export const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WHEN = `(?:in half an hour|in (?:an?|one|two|three|four|five|six|\\d+) (?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?)|(?:once|twice|\\d+ times|three times) (?:a|per)|on|at|by|for|from|in|due|this|next|the|of|and|or|to|until|till|between|around|about|starting|${WEEKDAY}|week|weekend|month|year|today|tonight|tomorrow|morning|afternoon|evening|night|noon|midday|midnight|christmas|boxing|new year'?s|day|eve|every|each|other|daily|weekly|monthly|half|quarter|past|${MONTH}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm|a\\.m\\.|p\\.m\\.)|\\d{1,2}[:.]\\d{2}|\\d{1,2} o['’]?clock|\\d{1,2}(?:st|nd|rd|th)?|20\\d{2}|p[1-4]|!+\\w*|[a-z]{3,4} time|utc|gmt|[ecmp]st)`;
/** One word or phrase at a time, so that a long list of them takes no longer to read. */
const TOKEN = new RegExp(`(?<=^|[\\s,;(])${WHEN}(?=[\\s,;.!?)–-]|:\\s|$)`, "gi");
const tokens = (text: string) =>
  [...text.matchAll(TOKEN)].map((match) => ({
    said: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
const GAP = /^[\s,;.!?()–-]*$/;
const LEAD = /^(?:on|at|by|for|from|in|due|the|of|and|or|to|about|around)$/;

/** "Tomorrow to call Mum" and "for Monday: ring Bob", with the day moved to the end. */
export function firstWhen(text: string): string {
  let end = 0;
  let found = text;
  for (const token of tokens(text)) {
    if (!/^[\s,]*$/.test(text.slice(end, token.start))) break;
    end = token.end;
    const after = /^(?:\s*[:,]\s*(?:to\s+)?|\s+-\s+|\s+(?:to|called|named)\s+)(?=\S)/i.exec(
      text.slice(end),
    );
    if (after) found = `${text.slice(end + after[0].length)} ${text.slice(0, end)}`;
  }
  return found;
}

/** What to do, and the words after it that say when. `when` is empty if nothing there does. */
export function lastWhen(text: string): { head: string; when: string } {
  let from = text.length;
  const last: ReturnType<typeof tokens> = [];
  for (const token of tokens(text).reverse()) {
    if (!GAP.test(text.slice(token.end, from))) break;
    from = token.start;
    last.unshift(token);
  }
  // "Hand it in by Monday", "put the washing on tonight", "pay Ali 20 on Friday".
  while (last[0]) {
    const [{ said }, next] = last as [(typeof last)[number], (typeof last)[number]?];
    const leads =
      !!next &&
      !(LEAD.test(said) && LEAD.test(next.said) && next.said !== "the") &&
      !(/^(?:on|in)$/.test(said) && /^(?:today|tonight|tomorrow|this|next)$/.test(next.said)) &&
      !/^(?:and|or|of)$/.test(said) &&
      !(
        /^\d{1,2}$/.test(said) &&
        new RegExp(`^(?:on|at|by|for|in|due|this|next|today|tonight|tomorrow|${WEEKDAY})\\b`).test(
          next.said,
        )
      );
    if (leads || (!next && !LEAD.test(said) && !/^\d{1,2}$/.test(said))) break;
    last.shift();
  }
  const at = last[0]?.start ?? text.length;
  return {
    head: text.slice(0, at).replace(/[\s(]+$/, ""),
    when: text.slice(at).replace(/[()]/g, " "),
  };
}
