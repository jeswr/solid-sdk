// AUTHORED-BY Claude Opus 5.6
/**
 * Chrono reads a run of durations ("2 days 3 hours") with a pattern that can split each space
 * several ways, so its work multiplies with every part: eight "a couple days" in a row froze the
 * page. A run no one means as a date is hidden from it before it looks.
 */
const amount =
  "(?:\\d+(?:\\.\\d+)?|half(?:\\s*an?)?|an?\\s*few|a?\\s*couple(?:\\s*of)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|few|several|the|an?)";
const unit =
  "(?:seconds?|sec|minutes?|mins?|min|hours?|hrs?|days?|weeks?|months?|mons?|mos?|quarters?|qtr|years?|yrs?|[smhdwy])";
const part = new RegExp(`${amount}\\s*${unit}`, "giu");
const connector = /^\s*,?\s*(?:and)?\s*$/i;
/** "1 year 2 months 3 weeks 4 days 5 hours 6 minutes 7 seconds" costs 64. */
const MAX_READINGS = 512;
/** No date is written as one unbroken word this long. */
const longWord = /\S{120,}/g;

const blank = (text: string, start: number, end: number) =>
  text.slice(0, start) + "\u0000".repeat(end - start) + text.slice(end);

/** How many ways chrono can divide the spaces in this stretch between its optional parts. */
const readings = (text: string) =>
  [...text.matchAll(/\s+/g)].reduce((ways, [space]) => ways * (space.length + 1), 1);

/** The text with every stretch that would stall the date parser replaced, offsets unchanged. */
export function boundDates(text: string): string {
  let result = text;
  for (const word of text.matchAll(longWord))
    result = blank(result, word.index, word.index + word[0].length);
  let start = 0;
  let end = -1;
  let inner = 1;
  const close = () => {
    if (inner > MAX_READINGS) result = blank(result, start, end);
  };
  for (const match of result.matchAll(part)) {
    const gap = end < 0 ? undefined : text.slice(end, match.index);
    // Spaces inside a part and between two parts both count; a plain "2 days" counts one way.
    const own = readings(match[0].replace(/^(\S*)\s(\S*)$/, "$1$2"));
    if (gap !== undefined && connector.test(gap)) inner *= Math.max(readings(gap), 2) * own;
    else {
      close();
      start = match.index;
      inner = own;
    }
    end = match.index + match[0].length;
  }
  close();
  return result;
}

/** A reminder phrase starts at once and is short, so later text never needs reading for it. */
export const PHRASE_WINDOW = 160;
/** Reminders past these stay in the title. */
export const MAX_MARKERS = 6;
export const phraseWindow = (text: string) =>
  text.length <= PHRASE_WINDOW ? text : text.slice(0, PHRASE_WINDOW).replace(/\S*$/, "");
