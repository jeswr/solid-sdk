// AUTHORED-BY Claude Opus 5.6
export interface StepTimer {
  seconds: number;
  /** "20 min", or "20 to 25 min" when the step gives a range. The timer runs for the shorter time. */
  duration: string;
  /** What is happening for that long, when the sentence says: "Simmer". */
  action?: string | undefined;
}

const WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
};
const VALUE = `(?:\\d+(?:\\.\\d+)?\\s?[½¼¾]?|[½¼¾]|${Object.keys(WORDS).join("|")})`;
const UNIT = "(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)";
const TIME = new RegExp(
  `\\b(half an hour|an hour and a half|(${VALUE})(?:\\s*(?:-|–|—|to|or)\\s*(${VALUE}))?[\\s-]*${UNIT}\\b(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:minutes?|mins?|m)\\b)?)`,
  "gi",
);
const HALF = new RegExp(`(?<!\\d)([½¼¾])\\s*${UNIT}\\b`, "gi");
const ACTIONS =
  /\b(simmer|boil|bake|roast|cook|fry|sauté|saute|rest|chill|prove|proof|rise|marinate|soak|steam|grill|toast|blend|knead|whisk|stir|cool|freeze|refrigerate|poach|braise|stand|soften|brown|infuse|microwave|warm|heat|leave|set)(?:ing)?\b/gi;

const SIGNS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 };
function value(text: string): number {
  const word = WORDS[text.toLowerCase()];
  if (word !== undefined) return word;
  const sign = SIGNS[text.slice(-1)];
  return sign === undefined ? Number(text) : Number(text.slice(0, -1).trim() || 0) + sign;
}
function unitSeconds(unit: string): number {
  return /^h/i.test(unit) ? 3600 : /^m/i.test(unit) ? 60 : 1;
}
/** "1 hr 30 min", "8 min", "45 sec". */
export function formatSeconds(seconds: number): string {
  const total = Math.round(seconds);
  const parts = [
    [Math.floor(total / 3600), "hr"],
    [Math.floor((total % 3600) / 60), "min"],
    [total % 60, "sec"],
  ] as const;
  return (
    parts
      .filter(([count]) => count)
      .map(([count, unit]) => `${count} ${unit}`)
      .join(" ") || "0 sec"
  );
}

/** The waits a step describes, in order, each once. Longer than a day is not a kitchen timer. */
export function findTimers(text: string): StepTimer[] {
  const step = text
    .replace(/\b1\/2\b/g, "½")
    .replace(/(\d)\s½/g, "$1½")
    .replace(/½ an? /g, "½ ");
  const found: (StepTimer & { at: number })[] = [];
  const known = new Set<string>();
  const add = (at: number, low: number, high?: number) => {
    if (!(low >= 5) || low > 86_400) return;
    // Far enough back for any sentence, without reading a whole pasted page for every time in it.
    const before = step.slice(Math.max(0, at - 400), at);
    const sentence = before.slice(
      Math.max(...[".", "!", "?"].map((end) => before.lastIndexOf(`${end} `))) + 1,
    );
    const action = [...sentence.matchAll(ACTIONS)].at(-1)?.[1]?.toLowerCase();
    const same = high !== undefined && high > low ? high : undefined;
    // "20 to 25 min" shares its unit; "50 min to 1 hr" can't.
    const first = formatSeconds(low);
    const second = same === undefined ? "" : formatSeconds(same);
    const unit = first.replace(/^\d+ /, "");
    const duration = !second
      ? first
      : second.replace(/^\d+ /, "") === unit
        ? `${first.replace(/ .*/, "")} to ${second}`
        : `${first} to ${second}`;
    const wait = `${action} ${duration}`;
    if (known.has(wait)) return;
    known.add(wait);
    found.push({ at, seconds: Math.round(low), duration, action: verb(action) });
  };
  for (const match of step.matchAll(TIME)) {
    const [text, , low, high, unit, extra] = match;
    if (/^half/i.test(text)) add(match.index, 1800);
    else if (!low || !unit) add(match.index, 5400);
    else {
      const size = unitSeconds(unit);
      const minutes = Number(extra ?? 0) * 60;
      add(
        match.index,
        value(low) * size + minutes,
        high === undefined ? undefined : value(high) * size + minutes,
      );
    }
  }
  for (const match of step.matchAll(HALF))
    add(match.index, value(match[1] as string) * unitSeconds(match[2] as string));
  return found.sort((a, b) => a.at - b.at).map(({ at: _, ...timer }) => timer);
}
const verb = (action: string | undefined) =>
  action && action.charAt(0).toUpperCase() + action.slice(1);
