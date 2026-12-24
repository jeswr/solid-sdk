// AUTHORED-BY Claude Opus 5.6
/** An answer as it is laid out: running text, or a line with a list under it. */
export type AnswerBlock =
  | { readonly text: string }
  | { readonly lead: string; readonly items: readonly string[] };

/** Fewer than this read better in a sentence. */
const LISTED = 3;

/**
 * Cuts where `cut` matches, but never inside quotation marks or brackets: those hold what the pod
 * says, and a title can have a comma or a full stop in it.
 */
function split(text: string, cut: RegExp): string[] {
  const parts: string[] = [];
  let [depth, from] = [0, 0];
  for (let at = 0; at < text.length; at++) {
    const letter = text[at] as string;
    if (letter === "“" || letter === "(") depth++;
    else if (letter === "”" || letter === ")") depth = Math.max(0, depth - 1);
    if (depth || !/[\s,]/u.test(letter)) continue;
    cut.lastIndex = at;
    const found = cut.exec(text);
    if (!found) continue;
    parts.push(text.slice(from, at));
    at += found[0].length - 1;
    from = at + 1;
  }
  return [...parts, text.slice(from)];
}

function listIn(sentence: string): AnswerBlock | undefined {
  const colon = /^([^“”:]{2,120}): (?=“)/u.exec(sentence);
  if (!colon) return undefined;
  const items = split(
    sentence.slice(colon[0].length).replace(/\.$/u, ""),
    /, (?=“)| and (?=“|\d+ more$)/uy,
  );
  return items.length < LISTED ? undefined : { lead: colon[1] as string, items };
}

/** The same words in the same order as `text`, with each long enumeration as a list. */
export function answerBlocks(text: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let running: string[] = [];
  const flush = () => {
    if (running.length) blocks.push({ text: running.join(" ") });
    running = [];
  };
  // A sentence ends in front of the space, so look back from it.
  for (const sentence of split(text, /(?<=[.!?”]) (?=[\p{Lu}“])/uy)) {
    const list = listIn(sentence);
    if (list) {
      flush();
      blocks.push(list);
    } else running.push(sentence);
  }
  flush();
  return blocks;
}
