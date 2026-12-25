// AUTHORED-BY Claude Opus 5.6
import { chipQuery, textChips } from "@jeswr/suite-sdk/chips";

/**
 * A draft is stored as it will be sent, with each mention as a link the suite can follow
 * (`@[Bob Meadow](https://… "chip:person")`). In the message field a mention reads "@Bob Meadow".
 */
interface Piece {
  /** What is stored. */
  stored: string;
  /** What the field shows for it. */
  shown: string;
  mention: boolean;
}
function pieces(draft: string): Piece[] {
  const found: Piece[] = [];
  const words = (text: string) => {
    if (text) found.push({ stored: text, shown: text, mention: false });
  };
  let at = 0;
  for (const { ref, from, to } of textChips(draft)) {
    words(draft.slice(at, from));
    found.push({
      stored: draft.slice(from, to),
      shown: `@${ref.label.replace(/\s+/g, " ")}`,
      mention: true,
    });
    at = to;
  }
  words(draft.slice(at));
  return found;
}
const join = (list: readonly Piece[], part: "stored" | "shown") =>
  list.map((piece) => piece[part]).join("");
/** A stored draft as the message field shows it. */
export const shownDraft = (draft: string): string => join(pieces(draft), "shown");

/** What is stored for `[from, to)` of the shown text. A mention cut in two is only words. */
function storedPart(list: readonly Piece[], from: number, to: number): string {
  let at = 0;
  return list
    .map(({ stored, shown, mention }) => {
      const start = at;
      at += shown.length;
      return mention && start >= from && at <= to
        ? stored
        : shown.slice(Math.max(0, from - start), Math.max(0, to - start));
    })
    .join("");
}
/** A mention straight after a letter would be read as an address, not as a mention. */
function apart(draft: string): string {
  let before = "";
  return pieces(draft)
    .map((piece) => {
      const text = piece.mention && /[\w@]$/.test(before) ? piece.shown : piece.stored;
      before = piece.shown;
      return text;
    })
    .join("");
}

/**
 * The stored draft once the field reads `next`, with `caret` where typing left it. Mentions the
 * change did not touch are kept; one that was edited becomes the words that are left of it.
 */
export function editDraft(
  draft: string,
  next: string,
  caret: number,
): { draft: string; caret: number } {
  const list = pieces(draft);
  const shown = join(list, "shown");
  const shorter = Math.min(shown.length, next.length);
  // What follows the caret was not typed: that settles which of two equal stretches changed.
  const known = caret < next.length && shown.endsWith(next.slice(caret));
  let end = known ? next.length - caret : 0;
  let start = 0;
  while (start < shorter - end && shown[start] === next[start]) start++;
  if (!known) while (end < shorter - start && shown.at(-end - 1) === next.at(-end - 1)) end++;
  const before = storedPart(list, 0, start) + next.slice(start, next.length - end);
  const after = storedPart(list, shown.length - end, shown.length);
  // The caret keeps its distance from what follows the change, whose length may differ as shown.
  const back = next.length - end - caret;
  return {
    draft: apart(before + after),
    caret: Math.max(0, shownDraft(before).length - back),
  };
}

/** What is being looked for after an @ at the caret, unless that @ is a mention already made. */
export function draftQuery(draft: string, caret: number): ReturnType<typeof chipQuery> {
  const list = pieces(draft);
  const query = chipQuery(join(list, "shown"), caret);
  if (!query) return null;
  let at = 0;
  for (const { shown, mention } of list) {
    if (mention && at === query.from) return null;
    at += shown.length;
  }
  return query;
}
